import { MAX_PROMPT_CHARS } from '@atelier/shared';
import type { AiFillBatchResolved } from '../../api/aiFill';
import { QueueFullError } from '../../api/queueFullRetry';
import { QuotaExhaustedError, TextTerminalError } from '../../api/sse';
import { ModerationError } from '../moderationNotice';
import { quotaToastMessage, useAtelierStore } from '../../store/atelier';
import { isAbortError } from '../abort';
import type { AiFillRequestBuild } from '../resolveAiFillItem';
import { admitPrepared, turnOrAbort, type AdmissionContext } from './orderedSubmission';
import {
  buildAiFillWithWarnings,
  withFilledText,
  executeAiFillBatch,
  failedBatchItem,
  finishItem,
  groupAiFillEntriesByModel,
  itemModelId,
  prepareItem,
} from './prepare';
import type { BufferedFireItem, PrepareContext, SingleFillOutcome } from './types';

export interface CoalescedFlushContext {
  readonly library: PrepareContext['library'];
  readonly addToast: PrepareContext['addToast'];
  /** Preparation bound to the flush's own abort signal; each item's own settings override its model fields. */
  readonly prepareContext: (signal: AbortSignal) => PrepareContext;
  /** POSTs an item at its turn, or queues it behind a drain that owns the queue. */
  readonly admission: AdmissionContext;
  /** Stop and unmount abort every registered flush. */
  readonly registerFlushController: (controller: AbortController) => void;
  readonly unregisterFlushController: (controller: AbortController) => void;
  /**
   * Starts a queue-only drain for the items this flush queued, unless one
   * runs. It pins the feed only as the queued press would, never by the view
   * current at restart. `boundOnly`: the queued press was an Enhance press,
   * so the restart takes only rolls that carry their own settings.
   */
  readonly ensureDrain: (pinFeedScope: () => void, boundOnly: boolean) => void;
}

interface FastBatchReadyItem {
  readonly build: AiFillRequestBuild;
  readonly buffered: BufferedFireItem;
}

const CAPACITY_TOAST = 'At capacity — queued, will generate automatically.';
const PREPARE_FAILED_TOAST = "Couldn't prepare the prompt — nothing to generate.";

/**
 * Prepares and submits coalesced composer presses without entering the drain.
 * Batchable fills go out grouped per model, the rest singly, and preparation
 * may finish in any order; each item then waits for its own turn, so POSTs
 * follow press order with one unanswered at a time. Capacity at any stage
 * queues the item behind earlier work (paid fills kept) and starts a
 * queue-only drain; quota stops the remaining preparation. Every item settles
 * and releases its turn exactly once.
 */
export async function runCoalescedFlush(
  ctx: CoalescedFlushContext,
  items: readonly BufferedFireItem[],
): Promise<void> {
  let resolvingEnded = false;
  let firstFired = false;
  let capacityToastShown = false;
  const fast = { quotaStopped: false };
  const flushController = new AbortController();
  const flushSignal = flushController.signal;
  const flushCtx = ctx.prepareContext(flushSignal);
  ctx.registerFlushController(flushController);
  const quotaWasStopped = () => fast.quotaStopped;
  // Enhance presses in the flush give it the Enhance button's working state.
  const enhancing = items.some(({ item }) => item.submission?.wantsEnhance === true);
  const endResolvingOnce = () => {
    if (resolvingEnded) return;
    resolvingEnded = true;
    useAtelierStore.getState().endResolving();
    if (enhancing) useAtelierStore.getState().endResolvingEnhance();
  };
  // Each press pins the feed scope it was made in, never the flush's, and
  // queues only while it is still owned: a POST refused after Clear, a
  // template switch or unmount puts nothing back.
  const admissionFor = (buffered: BufferedFireItem): AdmissionContext => ({
    ...ctx.admission,
    enqueue: (item, paid) => buffered.owned() && ctx.admission.enqueue(item, paid),
    onFire: () => {
      buffered.pinFeedScope();
      if (firstFired) return;
      firstFired = true;
      ctx.admission.onFire();
      endResolvingOnce();
    },
  });
  const onQueued = (buffered: BufferedFireItem, capacity: boolean) => {
    if (capacity && !capacityToastShown) {
      capacityToastShown = true;
      ctx.addToast(CAPACITY_TOAST, 'soft');
    }
    // After Stop the item stays queued for the next press, as a stopped drain leaves it.
    if (!flushSignal.aborted) ctx.ensureDrain(buffered.pinFeedScope, buffered.item.submission?.wantsEnhance === true);
  };

  // undefined: never prepared (Stop, quota, unmount), so nothing is submitted.
  const prepared = new Map(items.map((buffered) => [buffered, Promise.withResolvers<SingleFillOutcome | undefined>()] as const));
  const complete = (buffered: BufferedFireItem, outcome: SingleFillOutcome | undefined) => {
    prepared.get(buffered)?.resolve(outcome);
  };

  // Each press owns its failure until its turn to show exactly one message.
  const failureMessages = new Map<BufferedFireItem, string>();
  const contextFor = (buffered: BufferedFireItem): PrepareContext => ({
    ...flushCtx,
    onFilled: item => { buffered.rememberUnsent?.(item); },
    recordHeadError: (message, untyped) => {
      if (!untyped || items.length === 1) failureMessages.set(buffered, message);
    },
  });
  const prepareSingle = async (buffered: BufferedFireItem) => {
    try {
      const outcome = await prepareItem(contextFor(buffered), buffered.item, null);
      if (outcome !== null && 'preserve' in outcome) fast.quotaStopped = true;
      complete(buffered, outcome);
    } catch (error) {
      complete(buffered, isAbortError(error) ? undefined : null);
    }
  };
  const resolveFastBatch = (entries: readonly FastBatchReadyItem[]): Promise<AiFillBatchResolved> => {
    const [first] = entries;
    return executeAiFillBatch(
      entries,
      first ? itemModelId(flushCtx, first.buffered.item) : flushCtx.effectiveModelId,
      flushCtx,
    );
  };

  const prepareAll = async () => {
    try {
      // A lone press fills singly, as an unbatched press always has.
      const [only] = items;
      if (items.length === 1 && only) {
        await prepareSingle(only);
        return;
      }
      const batchReady: FastBatchReadyItem[] = [];
      const singles: BufferedFireItem[] = [];
      for (const buffered of items) {
        const build = buildAiFillWithWarnings(
          buffered.item,
          ctx.library,
          itemModelId(flushCtx, buffered.item),
          ctx.addToast,
        );
        if (build) {
          batchReady.push({ buffered, build });
        } else {
          singles.push(buffered);
        }
      }

      for (const entries of groupAiFillEntriesByModel(batchReady, ({ buffered }) => itemModelId(flushCtx, buffered.item))) {
        if (flushSignal.aborted) break;
        let resolved: AiFillBatchResolved;
        try {
          resolved = await resolveFastBatch(entries);
        } catch (error) {
          if (isAbortError(error)) throw error;
          if (error instanceof QueueFullError) {
            for (const entry of entries) {
              complete(entry.buffered, { backpressure: true, roll: null, retryAfterMs: error.retryAfterMs });
            }
            continue;
          }
          if (error instanceof QuotaExhaustedError) {
            ctx.addToast(quotaToastMessage(error.retryAfterSeconds), 'soft');
            fast.quotaStopped = true;
            break;
          }
          if (error instanceof TextTerminalError || error instanceof ModerationError) {
            for (const { buffered } of entries) {
              failureMessages.set(buffered, error.message);
              complete(buffered, null);
            }
            continue;
          }
          for (const entry of entries) {
            await prepareSingle(entry.buffered);
            if (quotaWasStopped()) break;
          }
          if (quotaWasStopped()) break;
          continue;
        }

        for (const [index, outcome] of resolved.items.entries()) {
          const entry = entries[index];
          if (!entry) continue;
          const itemCtx = contextFor(entry.buffered);
          if (!outcome.ok) {
            const failure = failedBatchItem(itemCtx, outcome, null);
            if (failure === undefined) {
              if (!quotaWasStopped()) await prepareSingle(entry.buffered);
            } else {
              if (failure) fast.quotaStopped = true;
              complete(entry.buffered, failure);
            }
          } else {
            const filled = withFilledText(entry.buffered.item, outcome.prompt);
            itemCtx.onFilled?.(filled);
            const finished = await finishItem(itemCtx, filled, null);
            // Quota from the rewrite stops the flush, as quota from a fill does.
            if (finished !== null && 'preserve' in finished) fast.quotaStopped = true;
            complete(entry.buffered, finished);
          }
        }
        if (quotaWasStopped()) break;
      }

      if (!quotaWasStopped()) {
        for (const buffered of singles) {
          if (flushSignal.aborted) break;
          await prepareSingle(buffered);
          if (quotaWasStopped()) break;
        }
      }
    } catch (error) {
      // Stop or unmount leaves the rest unprepared; anything else is a failure.
      if (!isAbortError(error)) {
        for (const buffered of items) complete(buffered, null);
      }
    } finally {
      for (const buffered of items) complete(buffered, undefined);
    }
  };

  const admit = async (buffered: BufferedFireItem): Promise<void> => {
    try {
      const outcome = await prepared.get(buffered)?.promise;
      // Stop retires a press still waiting for its turn at once.
      await turnOrAbort(buffered.turn, flushSignal);
      // Stop already recovered any owned desk sentence. Never replay a sent POST.
      if (flushSignal.aborted || !buffered.live()) return;
      if (!outcome || 'preserve' in outcome) buffered.holdRefused?.();
      if (outcome === undefined) return;
      buffered.rememberUnsent?.(null);
      if (outcome === null) {
        ctx.addToast(failureMessages.get(buffered) ?? PREPARE_FAILED_TOAST, 'error');
        return;
      }
      if ('preserve' in outcome) return;
      if (buffered.turn.paused() && !ctx.admission.queueOwned()) {
        admissionFor(buffered).enqueue('backpressure' in outcome ? outcome.advancedItem ?? buffered.item : outcome, true);
        return;
      }
      if ('backpressure' in outcome) {
        // Capacity at fill: the drain retries it, keeping any fill already paid.
        if (admissionFor(buffered).enqueue(outcome.advancedItem ?? buffered.item, true)) onQueued(buffered, true);
        return;
      }
      if (outcome.text.length > MAX_PROMPT_CHARS) {
        ctx.addToast(`Prompt is too long — ${outcome.text.length} / ${MAX_PROMPT_CHARS} chars.`, 'error');
        return;
      }
      // Preparation is over; waiting for the server's answer is not.
      buffered.settle();
      // A coalesced press carries ai-fill: a queued copy keeps the fill paid for.
      const admitted = await admitPrepared(admissionFor(buffered), { item: outcome, paid: true, holdRefused: buffered.holdRefused });
      if (admitted === 'capacity') onQueued(buffered, true);
      else if (admitted === 'queued') {
        ctx.addToast('Added to the queue.', 'soft');
        onQueued(buffered, false);
      }
    } finally {
      buffered.settle();
      buffered.turn.release();
    }
  };

  try {
    useAtelierStore.getState().beginResolving();
    if (enhancing) useAtelierStore.getState().beginResolvingEnhance();
    await Promise.all([prepareAll(), ...items.map(admit)]);
  } finally {
    ctx.unregisterFlushController(flushController);
    endResolvingOnce();
    for (const buffered of items) {
      buffered.settle();
      buffered.turn.release();
    }
  }
}
