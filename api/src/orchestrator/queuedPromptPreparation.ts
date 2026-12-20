import type { Database } from 'bun:sqlite';
import type { IdeogramScene, MossOptions, MossPreview, Ratio } from '@atelier/shared';
import type { Config } from '../config';
import { reportOrLogError } from '../db/integrity';
import type { AppLogger } from '../observability/logger';
import type { TextServices } from '../routing/textServices';
import { isStorageSealed } from '../storage/crypto';
import { AiFillItemSchema } from '../validation/aiFillItem';
import { enhancePool } from './llmAdmission';
import { recoverableDatabaseError } from './dequeue';
import { resolveAiFillModel, runSingleFill, singleFillTimeout } from './singleAiFill';
import { WriterRefusedError } from './rewriteBatchPrompt';
import { findModel } from '../providers/registry';
import { expandBatchPrompt, prepareIdeogram, prepareMoss, promptExpansionEnabled, promptNeedsQueuedExpansion } from './expandBatchPrompt';
import * as queue from './queue';
import { loadRefImages, refImageIdsForBatch } from './refImages';
import { getBatchForUser, preRegisterBatch, setBatchDonePromise, unregisterBatch, type BatchEntry } from './registry';

const MAX_PREPARERS = 2;

interface PreparationRuntime {
  readonly db: Database;
  readonly config: Config;
  readonly logger: AppLogger;
  readonly text: TextServices;
  readonly kickLocalQueue: () => void;
}

interface PreparationJob {
  readonly runtime: PreparationRuntime;
  readonly entry: queue.QueueEntry;
  readonly original: string;
  readonly registered: BatchEntry;
  readonly done: Promise<void>;
  readonly finish: () => void;
}

let runtime: PreparationRuntime | null = null;
let unsubscribe: (() => void) | undefined;
const jobs = new Set<PreparationJob>();
const turns = new Set<string>();
const deferred = new Set<string>();
let retryTimer: ReturnType<typeof setTimeout> | undefined;

function resetScheduling(): void {
  clearTimeout(retryTimer);
  retryTimer = undefined;
  turns.clear();
  deferred.clear();
}

// Capacity and temporary database failures never occupy a preparer while
// waiting. One wakeup covers all deferred rows, even on an otherwise idle queue.
function defer(configured: PreparationRuntime, batchId: string): void {
  deferred.add(batchId);
  if (retryTimer !== undefined) return;
  retryTimer = setTimeout(() => {
    retryTimer = undefined;
    deferred.clear();
    if (runtime === configured && prepareQueuedPrompts(configured.db)) configured.kickLocalQueue();
  }, 500);
}


// The batch's reference pictures in order. Missing or unreadable pictures
// throw, so preparation fails open and dispatch reports them as it always has.
async function referenceBytes(configured: PreparationRuntime, entry: queue.QueueEntry, ids: readonly string[]): Promise<Uint8Array[]> {
  if (ids.length === 0) return [];
  const loaded = await loadRefImages(configured.db, configured.config.DATA_DIR, entry.userId, ids);
  if (loaded === null) throw new Error('queued prompt preparation: reference picture missing');
  return loaded.map((ref) => ref.bytes);
}

function current(job: PreparationJob): boolean {
  return runtime === job.runtime && job.entry.epoch === queue.currentEpoch();
}

function liveBatch(configured: PreparationRuntime, entry: queue.QueueEntry) {
  return configured.db.query<{ prompt: string; ratio: Ratio; ideogram_json: string | null; moss_json: string | null }, [string, string]>(
    `SELECT prompt, ratio, ideogram_json, moss_json FROM batches b WHERE id = ? AND user_id = ?
       AND status = 'queued' AND archived_at IS NULL
       AND EXISTS (SELECT 1 FROM tiles t WHERE t.batch_id = b.id
         AND t.user_id = b.user_id AND t.status = 'loading' AND t.archived_at IS NULL)`,
  ).get(entry.batchId, entry.userId);
}

function livePrompt(configured: PreparationRuntime, entry: queue.QueueEntry): string | undefined {
  return liveBatch(configured, entry)?.prompt;
}

function logFailure(configured: PreparationRuntime, error: unknown): void {
  reportOrLogError(error, configured.logger, { phase: 'queued_prompt_preparation' }, 'queued prompt preparation failed');
}

export function configureQueuedPromptPreparation(next: PreparationRuntime): void {
  resetScheduling();
  unsubscribe?.();
  for (const job of jobs) job.registered.batchController.abort();
  runtime = next;
  unsubscribe = queue.subscribeQueueChanges(() => { prepareQueuedPrompts(next.db); });
}

export function stopQueuedPromptPreparation(): Promise<unknown[]> {
  resetScheduling();
  runtime = null;
  unsubscribe?.();
  unsubscribe = undefined;
  for (const job of jobs) job.registered.batchController.abort();
  return Promise.allSettled([...jobs].map((job) => job.done));
}

// Called synchronously before local admission: mark EVERY prompt that needs a rewrite pending
// before starting any asynchronous work, including reconstructed queue rows.
export function prepareQueuedPrompts(db: Database): boolean {
  const configured = runtime;
  if (configured?.db !== db) return false;
  for (const job of jobs) {
    if (!current(job) || !queue.entries('local').some((entry) =>
      entry.batchId === job.entry.batchId && entry.epoch === job.entry.epoch)) {
      job.registered.batchController.abort();
    }
  }
  try {
    for (const entry of [...queue.entries('local')]) {
      if (entry.promptPreparation !== undefined) continue;
      // An old epoch/runtime can still own this batch's registry controller
      // while its canceled provider unwinds. Keep even a newly short prompt
      // pending until that owner retires, then use a fresh controller.
      const previousOwner = [...jobs].some((job) => job.entry.batchId === entry.batchId);
      if (previousOwner) {
        queue.setPromptPreparation(entry.batchId, entry.epoch, 'pending');
        continue;
      }
      const batch = liveBatch(configured, entry);
      if (!batch) { queue.removeById('local', entry.batchId); continue; }
      const { prompt, moss_json: moss } = batch;
      const registered = findModel(entry.modelId, configured.config);
      const eligible = registered?.model.pool === 'local'
        && configured.config.LOCAL_MODELS_USERS.has(entry.userId);
      const needsPreparation = prompt === '' || (eligible && (batch.ideogram_json
        ? !(JSON.parse(batch.ideogram_json) as IdeogramScene).conditioning
        : moss ? !(JSON.parse(moss) as Partial<MossPreview>).conditioning : promptNeedsQueuedExpansion(
        configured.config, entry.modelId, prompt, refImageIdsForBatch(configured.db, entry.batchId).length,
      )));
      queue.setPromptPreparation(entry.batchId, entry.epoch, needsPreparation ? 'pending' : 'ready');
    }
    // The unseal listener kicks local dequeue, including prompt preparation.
    if (!isStorageSealed()) startPending(configured);
  } catch (error) {
    logFailure(configured, error);
    // A transient preparation read must not consume the last dispatch wakeup.
    // Fail open once for unowned entries; normal dequeue revalidates them.
    // Owners from every runtime/epoch keep their controller until retirement.
    const owned = new Set([...jobs].map((job) => job.entry.batchId));
    for (const entry of queue.entries('local')) {
      if (entry.promptPreparation === 'refused') continue;
      if (owned.has(entry.batchId)) queue.setPromptPreparation(entry.batchId, entry.epoch, 'pending');
      else if (entry.requiresFill) {
        if (entry.promptPreparation === 'ready' || entry.promptPreparation === 'failed') continue;
        queue.setPromptPreparation(entry.batchId, entry.epoch, 'pending');
        defer(configured, entry.batchId);
      } else queue.setPromptPreparation(entry.batchId, entry.epoch, 'ready');
    }
  }
  return true;
}

// Rotate users after each admission, preferring users without a preparer.
// A single user may still use both slots when nobody else can progress.
function startPending(configured: PreparationRuntime): void {
  const pending = new Map<string, queue.QueueEntry[]>();
  const active = new Set([...jobs].map((job) => job.entry.userId));
  for (const entry of queue.entries('local')) {
    if (entry.promptPreparation !== 'pending' || [...jobs].some((job) => job.entry.batchId === entry.batchId)) continue;
    const rows = pending.get(entry.userId);
    if (rows) rows.push(entry);
    else pending.set(entry.userId, [entry]);
    turns.add(entry.userId);
  }
  for (const user of turns) if (!pending.has(user)) turns.delete(user);
  for (let pass = 0; pass < MAX_PREPARERS; pass++) {
    for (const user of [...turns]) {
      if (jobs.size >= MAX_PREPARERS) return;
      if (pass === 0 && active.has(user)) continue;
      const rows = pending.get(user);
      const entry = rows?.[0];
      if (!rows || !entry || deferred.has(entry.batchId)) continue;
      const original = livePrompt(configured, entry);
      if (original === undefined) { queue.removeById('local', entry.batchId); continue; }
      const slot = original === '' ? enhancePool.acquire(user) : null;
      if (slot && !slot.ok) {
        defer(configured, entry.batchId);
        continue;
      }
      try {
        const registered = preRegisterBatch(entry.batchId, entry.userId);
        const { promise: done, resolve } = Promise.withResolvers<undefined>();
        const job: PreparationJob = { runtime: configured, entry, original, registered, done, finish: () => { resolve(undefined); } };
        jobs.add(job);
        setBatchDonePromise(entry.batchId, done);
        rows.shift();
        turns.delete(user);
        turns.add(user);
        void runPreparation(job, () => { slot?.release(); });
      } catch (error) {
        slot?.release();
        throw error;
      }
    }
  }
}

// The instruction payload never enters a history projection. Commit the
// splice before optional rewrites, so a restart never repeats a saved fill.
async function fillQueuedPrompt(job: PreparationJob): Promise<string | null> {
  const { entry, runtime: configured, registered } = job;
  const { userId, modelId, batchId } = entry;
  const model = findModel(modelId, configured.config)?.model;
  if (model?.pool !== 'local' || model.outputsVideo || model.supportsI2V
    || !configured.config.LOCAL_MODELS_USERS.has(userId) || !configured.config.PROMPT_LIBRARY_USERS.has(userId)) return null;
  const payload = configured.db.query<{ queued_ai_fill: string | null }, [string, string]>(
    'SELECT queued_ai_fill FROM batches WHERE id = ? AND user_id = ?',
  ).get(batchId, userId)?.queued_ai_fill;
  if (!payload) return null;
  const item = AiFillItemSchema.safeParse(JSON.parse(payload) as unknown);
  if (!item.success) return null;
  const deps = { ...configured, userId };
  const resolved = resolveAiFillModel(deps, modelId);
  if (!resolved.ok) return null;
  const timeoutMs = singleFillTimeout(configured.config, resolved);
  const batchSignal = registered.batchController.signal;
  const signal = AbortSignal.any([batchSignal, AbortSignal.timeout(timeoutMs)]);
  const result = await runSingleFill(deps, { ...item.data, modelId }, resolved, signal);
  if (!current(job) || signal.aborted) return null;
  if (result.event === 'error') {
    if (result.data.code === 'refusal' || result.data.code === 'content-filter') throw new WriterRefusedError();
    return null;
  }
  const prompt = result.data.prompt.trim();
  if (!prompt) return null;
  const saved = configured.db.query(
    `UPDATE batches SET prompt = ?, queued_ai_fill = NULL
     WHERE id = ? AND user_id = ? AND prompt = '' AND queued_ai_fill = ?
       AND status = 'queued' AND archived_at IS NULL
       AND EXISTS (SELECT 1 FROM tiles t WHERE t.batch_id = batches.id
         AND t.user_id = batches.user_id AND t.status = 'loading' AND t.archived_at IS NULL)`,
  ).run(prompt, batchId, userId, payload);
  return saved.changes === 1 ? prompt : null;
}

async function runPreparation(job: PreparationJob, releaseFill: () => void): Promise<void> {
  const { entry, registered, runtime: configured } = job;
  let original = job.original;
  let ready = false;
  let refused = false;
  let retry = false;
  try {
    if (original === '') {
      const filled = await fillQueuedPrompt(job).finally(releaseFill);
      if (!current(job) || registered.batchController.signal.aborted || filled === null) return;
      original = filled;
    }
    const deps = { ...configured, userId: entry.userId, signal: registered.batchController.signal };
    let prompt = original;
    const batch = liveBatch(configured, entry);
    if (batch?.prompt !== original) { retry = Boolean(batch); return; }
    let ideogram = batch.ideogram_json;
    let scene = batch.moss_json;
    if (findModel(entry.modelId, configured.config)?.localFamily === 'moss'
      && refImageIdsForBatch(configured.db, entry.batchId).length === 0) {
      const options: MossOptions = scene ? JSON.parse(scene) as MossOptions : { mode: 'auto' };
      const result = await prepareMoss(original, entry.modelId, batch.ratio, deps, options);
      scene = JSON.stringify({ mode: options.mode, ...result });
    } else if (findModel(entry.modelId, configured.config)?.localFamily === 'ideogram') {
      const ids = refImageIdsForBatch(configured.db, entry.batchId);
      const options: IdeogramScene = ideogram ? JSON.parse(ideogram) as IdeogramScene : { mode: 'auto' };
      if (!options.conditioning) {
        if (isStorageSealed()) { retry = true; return; }
        ideogram = JSON.stringify(await prepareIdeogram(original, entry.modelId, batch.ratio, deps, options, await referenceBytes(configured, entry, ids)));
      }
    } else if (promptExpansionEnabled(configured.config, entry.modelId)) {
      const ids = refImageIdsForBatch(configured.db, entry.batchId);
      if (promptNeedsQueuedExpansion(configured.config, entry.modelId, original, ids.length)) {
        if (isStorageSealed()) { retry = true; return; }
        prompt = await expandBatchPrompt(original, entry.modelId, deps, await referenceBytes(configured, entry, ids));
      }
    }
    if (!current(job) || registered.batchController.signal.aborted) return;
    if (prompt === original && scene === batch.moss_json && ideogram === batch.ideogram_json) ready = livePrompt(configured, entry) === original;
    else {
      const result = configured.db.query(
        `UPDATE batches SET prompt = ?, moss_json = ?, ideogram_json = ? WHERE id = ? AND user_id = ? AND prompt = ? AND moss_json IS ? AND ideogram_json IS ?
           AND status = 'queued' AND archived_at IS NULL
           AND EXISTS (SELECT 1 FROM tiles t WHERE t.batch_id = batches.id
             AND t.user_id = batches.user_id AND t.status = 'loading' AND t.archived_at IS NULL)`,
      ).run(prompt, scene, ideogram, entry.batchId, entry.userId, original, batch.moss_json, batch.ideogram_json);
      ready = result.changes > 0;
    }
    if (!ready) {
      retry = livePrompt(configured, entry) !== undefined;
      if (!retry) queue.removeById('local', entry.batchId);
    }
  } catch (error) {
    if (current(job) && !registered.batchController.signal.aborted) {
      // A mandatory fill failure must never fall back to unprepared text.
      // Avoid serializing errors from parsing a potentially corrupt payload.
      if (error instanceof WriterRefusedError) refused = true;
      else if (original === '' && recoverableDatabaseError(error)) {
        defer(configured, entry.batchId);
        retry = true;
      } else if (original !== '') {
        logFailure(configured, error);
        ready = true;
      }
    }
  } finally {
    jobs.delete(job);
    if (getBatchForUser(entry.batchId, entry.userId) === registered) unregisterBatch(entry.batchId);
    job.finish();
    // Retire the preparer's registry entry BEFORE readiness can dispatch a
    // pipeline under the same batch id. Late cleanup cannot unregister it.
    if (current(job) && !registered.batchController.signal.aborted) {
      if (refused) queue.setPromptPreparation(entry.batchId, entry.epoch, 'refused');
      else if (retry) queue.setPromptPreparation(entry.batchId, entry.epoch, 'pending');
      else if (original === '') {
        configured.logger.warn({ batchId: entry.batchId, event: 'queued_ai_fill_failed' }, 'queued prompt fill failed');
        queue.setPromptPreparation(entry.batchId, entry.epoch, 'failed');
      } else if (ready) queue.setPromptPreparation(entry.batchId, entry.epoch, 'ready');
    }
    queueMicrotask(() => {
      const active = runtime;
      if (!active) return;
      try {
        if (prepareQueuedPrompts(active.db)) active.kickLocalQueue();
      } catch (error) { logFailure(active, error); }
    });
  }
}
