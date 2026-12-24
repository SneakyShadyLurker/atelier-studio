import { ideogramSettings, MAX_PROMPT_CHARS, type AiFillBatchItem, type GptModerationNotice } from '@atelier/shared';
import {
  AI_FILL_BATCH_MAX,
  AI_FILL_MAX_INPUT_CHARS,
  hasAiFillTokens,
  staticSegmentsLength,
  stripCardNotesToken,
} from '@atelier/shared/ai-fill';
import { resolveAiFill, resolveAiFillBatch, type AiFillBatchResolved } from '../../api/aiFill';
import { previewIdeogram } from '../../api/ideogram';
import { formatPromptForModel } from '../../api/formatPrompt';
import { QueueFullError } from '../../api/queueFullRetry';
import { parseTerminalSseErrorFromData, QuotaExhaustedError, TextTerminalError } from '../../api/sse';
import { ModerationError, useModerationNotice } from '../moderationNotice';
import { quotaToastMessage, useAtelierStore, type QueuedRoll, type RollSubmissionRequest } from '../../store/atelier';
import { isAbortError } from '../abort';
import { describeError } from '../errorCopy';
import { buildAiFillRequest, type AiFillRequestBuild } from '../resolveAiFillItem';
import { nextSeed } from '../seed';
import { generateBackpressure } from './request';
import type {
  AiFillGroupEntry,
  BatchReadyItem,
  EnhanceFields,
  FillOutcome,
  FireItem,
  PassItem,
  PrepareContext,
  PreparationUnit,
  SingleFillOutcome,
} from './types';

/** Splits batchable entries by the server's per-batch item and input caps, in order. */
export function groupAiFillEntries<T extends AiFillGroupEntry>(entries: readonly T[]): T[][] {
  const groups: T[][] = [];
  let group: T[] = [];
  let inputChars = 0;
  const flushGroup = () => {
    if (group.length === 0) return;
    groups.push(group);
    group = [];
    inputChars = 0;
  };
  for (const entry of entries) {
    const entryInputChars = staticSegmentsLength(entry.build.request.staticSegments) + entry.build.request.instructions.reduce(
      (total, instruction) => total + instruction.length,
      0,
    );
    if (
      group.length > 0
      && (
        group.length >= AI_FILL_BATCH_MAX
        || inputChars + entryInputChars >= AI_FILL_MAX_INPUT_CHARS
      )
    ) {
      flushGroup();
    }
    group.push(entry);
    inputChars += entryInputChars;
  }
  flushGroup();
  return groups;
}

/**
 * Groups batchable entries per target model, in order of first appearance,
 * then by the server caps: one batch fill request names a single model.
 */
export function groupAiFillEntriesByModel<T extends AiFillGroupEntry>(
  entries: readonly T[],
  modelIdOf: (entry: T) => string,
): T[][] {
  const byModel = new Map<string, T[]>();
  for (const entry of entries) {
    const modelId = modelIdOf(entry);
    const group = byModel.get(modelId);
    if (group) group.push(entry);
    else byModel.set(modelId, [entry]);
  }
  return [...byModel.values()].flatMap((group) => groupAiFillEntries(group));
}

/** The model an item is prepared and submitted for: its press's, else the context's. */
export function itemModelId(ctx: Pick<PrepareContext, 'effectiveModelId'>, item: FireItem): string {
  return item.submission?.request.modelId ?? ctx.effectiveModelId;
}

/** The Enhance rewrite context a press's request carries: its references and ratio. */
export function enhanceFieldsOf(request: Pick<RollSubmissionRequest, 'refImageIds' | 'ratio'>): EnhanceFields {
  return {
    ...(request.refImageIds !== undefined && request.refImageIds.length > 0 ? { refImageIds: request.refImageIds } : {}),
    ratio: request.ratio,
  };
}

/** Preparation settings for one item: its own press's model, motion and enhance settings when it carries them. */
export function itemContext(ctx: PrepareContext, item: FireItem): PrepareContext {
  const { submission } = item;
  if (!submission) return ctx;
  return {
    ...ctx,
    effectiveModelId: submission.request.modelId,
    wantsMotion: submission.wantsMotion,
    motionFields: submission.motionFields,
    wantsEnhance: submission.wantsEnhance === true,
    enhanceFields: enhanceFieldsOf(submission.request),
  };
}

/** The text an outcome already paid a fill for, if any. */
export function filledItem(outcome: FillOutcome): FireItem | undefined {
  if (outcome === null || 'preserve' in outcome || 'deferSingle' in outcome) return undefined;
  return 'backpressure' in outcome ? outcome.advancedItem : outcome;
}

export const UNRESOLVED_TOKENS_WARNING = 'Some prompt tokens could not be resolved';

export function hasFill(item: FireItem): boolean {
  return item.resolved === undefined ? hasAiFillTokens(stripCardNotesToken(item.text)) : item.resolved !== true;
}

// The completed writer response may itself contain token syntax. Retiring
// the blanks also prevents billing for them again after Stop or a reload.
export function withFilledText(item: FireItem, text: string): FireItem {
  return item.resolved ? { ...item, text, resolved: true } : { ...item, text };
}

export function buildAiFillWithWarnings(
  item: FireItem,
  library: PrepareContext['library'],
  modelId: string,
  addToast: PrepareContext['addToast'],
): AiFillRequestBuild | null {
  if (!item.resolved && library === undefined) return null;
  const build = buildAiFillRequest(item.text, library, item.resolved ? 0 : nextSeed(), modelId, false, item.resolved);
  if (build && build.warnings.length > 0) {
    addToast(build.warnings[0] ?? UNRESOLVED_TOKENS_WARNING, 'soft');
  }
  return build;
}

/** Runs one batched ai-fill request while tracking announced backend models in the store. */
export async function executeAiFillBatch(
  entries: readonly AiFillGroupEntry[],
  modelId: string,
  { signal, addToast }: Pick<PrepareContext, 'signal' | 'addToast'>,
): Promise<AiFillBatchResolved> {
  const announced = new Set<string>();
  try {
    const requestItems: AiFillBatchItem[] = entries.map(({ build }) => ({
      staticSegments: build.request.staticSegments,
      instructions: build.request.instructions,
    }));
    const resolved = await resolveAiFillBatch(
      { items: requestItems, modelId },
      signal,
      ({ modelId: announcedId, label }) => {
        if (announced.has(announcedId)) return;
        announced.add(announcedId);
        useAtelierStore.getState().beginAiFill(announcedId, label);
      },
    );
    // A group failure may repeat on several rows. Notify once per batch,
    // keeping the longest supplied wait and preferring an actual decision.
    let quota: number | null | undefined;
    let notice: GptModerationNotice | undefined;
    for (const outcome of resolved.items) {
      if (outcome.ok || !outcome.error) continue;
      const { moderation, code, retryAfterSeconds } = outcome.error;
      if (moderation && (!notice || notice.reason === 'unavailable')) notice = moderation;
      if (code === 'quota-exhausted') {
        quota = retryAfterSeconds === undefined ? quota ?? null : Math.max(quota ?? 0, retryAfterSeconds);
      }
    }
    if (notice) useModerationNotice.getState().show(notice);
    if (quota !== undefined) addToast(quotaToastMessage(quota), 'soft');
    return resolved;
  } finally {
    for (const announcedId of announced) useAtelierStore.getState().endAiFill(announcedId);
  }
}

// Fill an item's ai-fill blanks (if any) via the server. No tokens → no call.
// Gated (no library) → keep the literal token (matches {{var}}-when-gated).
export async function fillItem(
  pressCtx: PrepareContext,
  item: FireItem,
  sourceRoll: QueuedRoll | null = null,
): Promise<SingleFillOutcome> {
  const ctx = itemContext(pressCtx, item);
  const stripped = item.resolved ? item.text : stripCardNotesToken(item.text);
  const strippedItem: FireItem = stripped === item.text ? item : { ...item, text: stripped };
  if (!hasFill(item)) return strippedItem;
  if (!item.resolved && ctx.library === undefined) return item.submission?.queueAiFill ? null : strippedItem;
  const build = buildAiFillWithWarnings(item, ctx.library, ctx.effectiveModelId, ctx.addToast);
  if (!build) return strippedItem;
  if (item.submission?.queueAiFill) {
    // Resolve local variables exactly once. The durable batch owns the slow
    // fill, even if the browser goes away immediately after acceptance.
    const { staticSegments, instructions } = build.request;
    return {
      ...strippedItem,
      submission: {
        ...item.submission,
        lockedSeed: item.submission.lockedSeed ?? nextSeed(),
        prepared: true,
        request: { ...item.submission.request, aiFill: { staticSegments, instructions } },
      },
    };
  }
  let announced: string | null = null;
  const announcedModelId = (): string | null => announced;
  try {
    const filled = await resolveAiFill(build.request, ctx.signal, ({ modelId, label }) => {
      if (announced !== null) return;
      announced = modelId;
      useAtelierStore.getState().beginAiFill(modelId, label);
    });
    return withFilledText(item, filled.prompt);
  } catch (err) {
    // Stop pressed mid-fill: propagate the abort so the drain treats it as
    // cancelled (leave the roll consumed → restored), NOT a genuine failure.
    if (isAbortError(err)) throw err;
    // QUEUE_FULL: pool busy, no slot acquired, no LLM call — keep the roll and
    // retry on the next drain pass. NEVER a drop. (No advancedItem: ai-fill
    // never ran, so the retry re-fills from the original token.)
    if (err instanceof QueueFullError) {
      return { backpressure: true, roll: sourceRoll, retryAfterMs: err.retryAfterMs };
    }
    if (err instanceof QuotaExhaustedError) {
      ctx.addToast(quotaToastMessage(err.retryAfterSeconds), 'soft');
      return { preserve: true, roll: sourceRoll };
    }
    // Only the head (sourceRoll === null) records its message; see recordHeadError.
    if (sourceRoll === null && err instanceof Error && err.message) {
      ctx.recordHeadError(err.message, !(err instanceof TextTerminalError || err instanceof ModerationError));
    }
    else if (err instanceof TextTerminalError && err.refused) ctx.addToast(err.message, 'error');
    return null;
  } finally {
    const modelId = announcedModelId();
    if (modelId !== null) useAtelierStore.getState().endAiFill(modelId);
  }
}

// MiniMax H3 I2V motion enhancement falls back to the raw text on technical
// failures. Writer refusals and moderation decisions stop the prompt. When animating a
// generated tile, the draft's i2vSourcePrompt anchors subject identity.
export async function formatItem(pressCtx: PrepareContext, item: FireItem, sourceRoll: QueuedRoll | null = null): Promise<FireItem | null> {
  const ctx = itemContext(pressCtx, item);
  if (ctx.wantsMotion) {
    try {
      const enhanced = await formatPromptForModel(
        {
          prompt: item.text,
          modelId: ctx.effectiveModelId,
          // The enhancer paces beats and dialogue to the clip the user
          // picked — a 5 s script on a 15 s clip stalls half the shot.
          ...ctx.motionFields,
        },
        'h3-motion',
        ctx.signal,
      );
      if (enhanced.length > MAX_PROMPT_CHARS) return item;
      return { ...item, text: enhanced };
    } catch (err) {
      // A user Stop must NOT silently fire the raw motion prompt — propagate
      // the abort so the drain treats it as cancelled, not a best-effort fall.
      if (isAbortError(err)) throw err;
      if ((err instanceof TextTerminalError && err.refused) || err instanceof ModerationError) {
        if (sourceRoll === null) ctx.recordHeadError(err.message);
        else ctx.addToast(err.message, 'error');
        return null;
      }
      console.warn('motion_enhance_fallback_raw');
      return item;
    }
  }
  return item;
}

const ENHANCE_FAILED = "Couldn't enhance the prompt. Nothing was generated.";

// An Enhance press: rewrite the resolved (post-ai-fill) text and fire the
// rewrite. Never falls back to the raw text: the user asked for a rewrite,
// and Generate is the raw path. The rewritten item no longer asks for
// enhancement, so a capacity requeue, a later pass or a reload re-POSTs the
// same rewrite instead of enhancing the roll again.
async function enhanceItem(
  pressCtx: PrepareContext,
  item: FireItem,
  sourceRoll: QueuedRoll | null,
): Promise<SingleFillOutcome> {
  const ctx = itemContext(pressCtx, item);
  const fail = (message: string): null => {
    // Only the head (sourceRoll === null) records its message; see recordHeadError.
    if (sourceRoll === null) ctx.recordHeadError(message);
    return null;
  };
  let enhanced: string;
  try {
    const request = item.submission?.request;
    if (item.submission && request?.ideogram) {
      // Enhance starts from the original brief, not the last accepted writer
      // output. A manually edited layout is itself part of the user's brief.
      const options = request.ideogram.plan ? request.ideogram : ideogramSettings(request.ideogram);
      if (options.mode === 'original') options.mode = 'auto';
      const preview = await previewIdeogram(item.text, request.modelId, request.ratio, options, request.refImageIds ?? [], ctx.signal, true);
      if (!preview.conditioning || (preview.fallback && preview.conditioning === item.text)) return fail(ENHANCE_FAILED);
      const settings = ideogramSettings(options);
      const ideogram = preview.plan ? { ...settings, mode: preview.mode, plan: preview.plan } : { ...settings, caption: preview.conditioning };
      const rewritten = { ...item, submission: { ...item.submission, wantsEnhance: false, request: { ...request, ideogram } } };
      ctx.onFilled?.(rewritten);
      return rewritten;
    }
    enhanced = await formatPromptForModel(
      { prompt: item.text, modelId: ctx.effectiveModelId, ...ctx.enhanceFields },
      'enhance',
      ctx.signal,
    );
  } catch (err) {
    // Stop or unmount: nothing is sent.
    if (isAbortError(err)) throw err;
    // QUEUE_FULL: no slot was taken. Keep the roll and retry the rewrite from
    // the filled text, so the fill is not rolled again.
    const retryAfterMs = err instanceof QueueFullError ? err.retryAfterMs : generateBackpressure(err);
    if (retryAfterMs !== null) {
      return { backpressure: true, roll: sourceRoll, retryAfterMs, advancedItem: item };
    }
    if (err instanceof QuotaExhaustedError) {
      ctx.addToast(quotaToastMessage(err.retryAfterSeconds), 'soft');
      return { preserve: true, roll: sourceRoll };
    }
    if (sourceRoll && err instanceof TextTerminalError && err.refused) ctx.addToast(err.message, 'error');
    return fail(describeError(err, ENHANCE_FAILED));
  }
  if (enhanced.length > MAX_PROMPT_CHARS) return fail(ENHANCE_FAILED);
  const rewritten: FireItem = {
    ...item,
    text: enhanced,
    ...(item.submission ? { submission: { ...item.submission, wantsEnhance: false } } : {}),
  };
  // Saved at once, like a paid fill: a Stop or reload while other items of the
  // pass are still preparing must not send this roll through a second rewrite.
  ctx.onFilled?.(rewritten);
  return rewritten;
}

// The stage after ai-fill: an Enhance press's rewrite, else the model's
// motion format. The two never co-occur (Enhance is image-only).
export async function finishItem(
  ctx: PrepareContext,
  item: FireItem,
  sourceRoll: QueuedRoll | null = null,
): Promise<SingleFillOutcome> {
  if (itemContext(ctx, item).wantsEnhance) return enhanceItem(ctx, item, sourceRoll);
  return formatItem(ctx, item, sourceRoll);
}

// The full per-item LLM pipeline: ai-fill blanks, then enhance or model-format.
export async function prepareItem(
  ctx: PrepareContext,
  item: FireItem,
  sourceRoll: QueuedRoll | null = null,
): Promise<SingleFillOutcome> {
  if (item.submission?.prepared) return item;
  const filled = await fillItem(ctx, item, sourceRoll);
  if (filled === null || 'preserve' in filled || 'backpressure' in filled) return filled;
  if (filled !== item) ctx.onFilled?.(filled);
  return finishItem(ctx, filled, sourceRoll);
}

// A queued roll whose batch fill missed retries through a single fill on the
// next pass; the head has no next pass to wait for, so it fills singly now.
function deferOrPrepareSingle(ctx: PrepareContext, passItem: PassItem): Promise<FillOutcome> {
  if (passItem.sourceRoll !== null) {
    ctx.onDeferSingle(passItem.sourceRoll.id);
    return Promise.resolve({ deferSingle: true, roll: passItem.sourceRoll });
  }
  return prepareItem(ctx, passItem.item, null);
}

export function failedBatchItem(
  ctx: PrepareContext,
  outcome: Extract<AiFillBatchResolved['items'][number], { ok: false }>,
  sourceRoll: QueuedRoll | null,
): { preserve: true; roll: QueuedRoll | null } | null | undefined {
  if (!outcome.error && !outcome.terminal) return undefined;
  const error = outcome.error && parseTerminalSseErrorFromData(outcome.error);
  if (error instanceof QuotaExhaustedError) return { preserve: true, roll: sourceRoll };
  const message = error?.message ?? (outcome.terminal === 'refusal'
    ? 'The writer refused this prompt. Nothing was sent to the image model.'
    : 'The writer could not complete this prompt. Please try again.');
  if (sourceRoll === null) ctx.recordHeadError(message);
  else ctx.addToast(message, 'error');
  return null;
}

/** Fills one batch unit, whose entries share one model; outcomes keep the order of `entries`. */
export async function prepareBatch(ctx: PrepareContext, entries: readonly BatchReadyItem[]): Promise<FillOutcome[]> {
  const [first] = entries;
  try {
    const resolved = await executeAiFillBatch(
      entries,
      first ? itemModelId(ctx, first.passItem.item) : ctx.effectiveModelId,
      ctx,
    );
    return await Promise.all(resolved.items.map((outcome, index) => {
      const entry = entries[index];
      if (!entry) return Promise.resolve(null);
      if (!outcome.ok) {
        const failure = failedBatchItem(ctx, outcome, entry.passItem.sourceRoll);
        return failure === undefined ? deferOrPrepareSingle(ctx, entry.passItem) : Promise.resolve(failure);
      }
      const filled = withFilledText(entry.passItem.item, outcome.prompt);
      ctx.onFilled?.(filled);
      return finishItem(ctx, filled, entry.passItem.sourceRoll);
    }));
  } catch (error) {
    if (isAbortError(error)) throw error;
    if (error instanceof QueueFullError) {
      return entries.map(({ passItem }) => ({
        backpressure: true,
        roll: passItem.sourceRoll,
        retryAfterMs: error.retryAfterMs,
      }));
    }
    if (error instanceof QuotaExhaustedError) {
      ctx.addToast(quotaToastMessage(error.retryAfterSeconds), 'soft');
      return entries.map(({ passItem }) => ({ preserve: true, roll: passItem.sourceRoll }));
    }
    if (error instanceof TextTerminalError || error instanceof ModerationError) {
      if (entries.some(({ passItem }) => passItem.sourceRoll === null)) ctx.recordHeadError(error.message);
      else ctx.addToast(error.message, 'error');
      return entries.map(() => null);
    }
    return await Promise.all(entries.map(({ passItem }) => deferOrPrepareSingle(ctx, passItem)));
  }
}

/**
 * Splits a pass into preparation units: batchable ai-fill items grouped per
 * model and by the server caps first, then single units in pass order. Rolls
 * that missed a batch earlier this drain (`singleFillOnly`) stay single.
 * Preparation order never decides submission order: the pump submits in pass order.
 */
export function buildPreparationUnits(
  ctx: Pick<PrepareContext, 'library' | 'effectiveModelId' | 'addToast'>,
  passItems: readonly PassItem[],
  singleFillOnly: (rollId: string) => boolean,
): PreparationUnit[] {
  const batchReady: BatchReadyItem[] = [];
  const singles: PassItem[] = [];
  for (const passItem of passItems) {
    if (
      passItem.item.submission?.prepared !== true
      && passItem.item.submission?.queueAiFill !== true
      && hasFill(passItem.item)
      && (passItem.sourceRoll === null || !singleFillOnly(passItem.sourceRoll.id))
    ) {
      const build = buildAiFillWithWarnings(
        passItem.item,
        ctx.library,
        itemModelId(ctx, passItem.item),
        ctx.addToast,
      );
      if (build) {
        batchReady.push({ passItem, build });
        continue;
      }
    }
    singles.push(passItem);
  }
  return [
    ...groupAiFillEntriesByModel(batchReady, ({ passItem }) => itemModelId(ctx, passItem.item))
      .map((entries) => ({ kind: 'batch' as const, entries })),
    ...singles.map((entry) => ({ kind: 'single' as const, entry })),
  ];
}
