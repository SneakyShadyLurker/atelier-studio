import {
  ideogramSettings,
  MAX_PROMPT_CHARS,
  type GenerateRequest,
  type Model,
  type PromptLibraryResponse,
  type Ratio,
  type VideoDurationFrames,
} from '@atelier/shared';
import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import {
  appViewEquals,
  canSubmitDraft,
  holdSubmissionUploads,
  toGenerateRequest,
  type ComposerDraft,
  type QueuedRoll,
  type RollSubmission,
  type ToastMessage,
  useAtelierStore,
} from '../store/atelier';
import { isAbortError } from '../lib/abort';
import { quoteBraces } from '../lib/literalText';
import { commitRoll, draftForSentence, type ShownSentence } from '../lib/commitRoll';
import { resolveComposerPrompt, type ComposerLibrary } from '../lib/resolveComposerPrompt';
import {
  AI_FILL_BATCH_MAX,
  aiFillMeasuredLength,
  hasAiFillTokens,
  stripCardNotesToken,
} from '@atelier/shared/ai-fill';
import { nextSeed } from '../lib/seed';
import { UNCERTAIN_SUBMISSION_NOTICE } from '../lib/errorCopy';
import { beginInFlight, inFlightRollIds, insertWaitingRoll, settleInFlight } from '../lib/rollQueuePersist';
import { destinationView } from './useDestination';
import { composerRoll, makeSubmissionRequest } from '../lib/rollQueueSubmit/request';
import { enhanceFieldsOf, hasFill, prepareItem } from '../lib/rollQueueSubmit/prepare';
import { runCoalescedFlush } from '../lib/rollQueueSubmit/coalesced';
import {
  admitPrepared,
  admitStandalonePrepared,
  createAdmissionSequencer,
  turnOrAbort,
  type AdmissionContext,
  type AdmissionTurn,
} from '../lib/rollQueueSubmit/orderedSubmission';
import { runDrainPump } from '../lib/rollQueueSubmit/pump';
import type {
  BufferedFireItem,
  FireItem,
  MotionFields,
  PrepareContext,
  SingleFillOutcome,
} from '../lib/rollQueueSubmit/types';

const SUBMIT_COALESCE_MS = 300;
// Hard cap on how long the first buffered press may wait. With the 300 ms
// debounce and AI_FILL_BATCH_MAX = 4, it is currently unreachable for
// coalescable presses: a third press lands before 600 ms, so its debounce fires
// before 900 ms, and a fourth flushes at the batch cap. Kept as the guard that
// still bounds the wait if either constant changes.
const SUBMIT_COALESCE_MAX_MS = 900;
const CAPACITY_TOAST = 'At capacity — queued, will generate automatically.';

interface UseRollQueueSubmitArgs {
  /** Optional override for standalone tests; App omits it and reads live store draft at submit time. */
  draft?: ComposerDraft | undefined;
  /** Omitted by Classic. Null selects Unsorted explicitly in the desk. */
  collectionId?: string | null | undefined;
  openDestination?: (id: string | null) => void;
  effectiveModel: Model | undefined;
  effectiveRatio: Ratio;
  /** Resolved clip length; undefined on image models. */
  effectiveDuration: VideoDurationFrames | undefined;
  // `onAccepted` fires once the server accepted (and may bill) the batch, before
  // the stream settles, so a consumed roll can settle durably right away.
  generate: (request: GenerateRequest, options?: { onAccepted?: (batchId: string, collectionId?: string | null) => void }) => Promise<unknown>;
  fireGenerate: (request: GenerateRequest) => void;
  addToast: (text: string, tone?: ToastMessage['tone'], durationMs?: number, action?: ToastMessage['action']) => string;
  setComposerExpanded: (expanded: boolean) => void;
  // Prompt-library data for resolving {{var::}} in hand-typed prompts; undefined
  // when the library is gated (macros still resolve, var lists stay verbatim).
  library: (ComposerLibrary & Partial<Pick<PromptLibraryResponse, 'templates'>>) | undefined;
  // True while an ENTITLED user's library is still loading (data not yet
  // fetched, not gated). Resolving {{var::}} in this window would draw from
  // empty lists and leak the raw token to the model, so we block instead.
  libraryPending: boolean;
}

// A press on a past batch creates the draft and submits it in the same
// event. React has not had a turn to refresh the old draft's settings.
export interface SentenceTarget {
  readonly model: Model;
  readonly ratio: Ratio;
  readonly duration: VideoDurationFrames | undefined;
}

interface UseRollQueueSubmitResult {
  submitSentence: (shown: ShownSentence, enhance?: boolean, target?: SentenceTarget) => void;
  submitDraft: () => void;
  resumeQueue: (target?: SentenceTarget, retryId?: string) => void;
  /**
   * An Enhance press: the composer prompt resolved with a fresh roll, filled,
   * rewritten through /enhance-prompt, then submitted. The draft is untouched.
   */
  submitEnhanced: () => void;
  /** A standalone replay is retrying capacity; does not own the paused queue. */
  retryingPrepared: boolean;
  /** Already-resolved historical inputs, admitted in the same press order. */
  submitPrepared: (request: GenerateRequest) => void;
  // Abort the in-progress drain: cancels in-flight ai-fill/format resolves and the
  // inter-pass wait, leaving every un-fired roll back in the queue. Already-started
  // generation batches keep running (the server owns them). Presses not yet
  // sent are retired; a POST already sent keeps its answer.
  stopDraining: () => void;
}

interface SubmitDraftOptions {
  readonly shown?: ShownSentence;
  readonly target?: SentenceTarget | undefined;
  readonly preparedRequest?: GenerateRequest;
  /**
   * Works only the queue: an internal restart of work already submitted, or
   * the Retry/Resume toast. Each roll runs under its own captured settings,
   * whatever the composer now shows.
   */
  readonly queueOnly?: boolean;
  /** A press on Resume in the queue, distinct from automatic restarts and retry toasts. */
  readonly explicitResume?: boolean;
  /** Specific refused rows on Try again or Retry, never the open draft. */
  readonly retryIds?: ReadonlySet<string>;
  /** Buffered presses to flush, each with its own settings and turn. */
  readonly coalescedItems?: readonly BufferedFireItem[];
  /** The feed pin of the press an internal restart continues. */
  readonly pinFeedScope?: () => void;
  /**
   * An Enhance press: the Composer prompt is rewritten before it fires. It
   * admits that one item only and never binds library rolls waiting in the
   * queue, which stay there for a Generate press.
   */
  readonly enhance?: boolean;
  /**
   * A queue-only restart that continues an Enhance press: it takes only rolls
   * that carry their own press's settings, as that press did.
   */
  readonly boundOnly?: boolean;
}

export function useRollQueueSubmit({
  draft,
  collectionId,
  openDestination,
  effectiveModel: defaultModel,
  effectiveRatio: defaultRatio,
  effectiveDuration: defaultDuration,
  generate,
  fireGenerate,
  addToast,
  setComposerExpanded,
  library,
  libraryPending,
}: UseRollQueueSubmitArgs): UseRollQueueSubmitResult {
  const draftPropRef = useRef(draft);
  useLayoutEffect(() => { draftPropRef.current = draft; }, [draft]);
  // Controller for the in-progress drain, so the Stop button can abort it from
  // outside the submit closure. Ref (not state): aborting must not re-render.
  const drainAbortRef = useRef<AbortController | null>(null);
  // Settles when the latest drain has finished. A stopped drain may still await
  // one submission's answer; the next drain waits for it before taking the queue.
  const drainSettledRef = useRef<Promise<void> | null>(null);
  // The settings the running drain binds library rolls to, or null while it
  // takes only rolls carrying their own. A plain Generate press authorizes
  // library rolls: the drain it starts binds them to it. A drain that only
  // continues an Enhance press (`drainEnhanceOnlyRef`) takes none by itself,
  // and binds them to a Generate press it meets while that press is
  // unfinished. A drain whose composer cannot carry them (BYOK, video, an
  // invalid composer) leaves them queued whoever joins, as it always has.
  const drainLibraryRef = useRef<RollSubmission | null>(null);
  const drainEnhanceOnlyRef = useRef(false);
  const drainSelection = useRef<{
    paused: Set<string>;
    allowed: Set<string>;
    again: Set<string>;
  } | null>(null);
  // Plain Generate presses not yet finished, by press key, with their settings.
  const libraryPressesRef = useRef(new Map<string, { submission: RollSubmission; queued: string[] }>());
  // Explicit Resume may adopt a capacity-held replay, but only after its
  // current POST answers. Interrupt backoff and hand off this one owner.
  const standaloneAdmissionRef = useRef<{
    key: string;
    controller: AbortController;
    settled: Promise<void>;
  } | null>(null);
  // Press order for every POST made outside the drain pump, and for presses
  // that must wait behind one (see orderedSubmission).
  const [sequencer] = useState(createAdmissionSequencer);
  const [retryingPrepared, setRetryingPrepared] = useState(false);
  const submitDraftAsyncRef = useRef<(options?: SubmitDraftOptions) => Promise<void>>(() => Promise.resolve());
  const coalescedItemsRef = useRef<BufferedFireItem[]>([]);
  const coalescedSettlersRef = useRef(new Set<() => void>());
  const coalescedAbortControllersRef = useRef(new Set<AbortController>());
  const coalesceTimerRef = useRef<number | null>(null);
  const coalesceFirstAtRef = useRef<number | null>(null);
  // One controller per press not yet finished. Stop and unmount abort them all:
  // a press not yet sent is retired (its preparation cancelled, its turn
  // released); a POST already sent keeps running to its answer.
  const pressControllersRef = useRef(new Set<AbortController>());
  // Keys of presses with an item not yet finished. Until it finishes, a press
  // may still be requeued at capacity, so a later press's head stays behind it.
  const unfinishedPressKeysRef = useRef(new Set<string>());
  // False once the hook unmounts: a POST answered after that never queues
  // work into the store, which may already belong to another session.
  const mountedRef = useRef(true);

  const retirePresses = useCallback(() => {
    for (const controller of pressControllersRef.current) controller.abort();
    pressControllersRef.current.clear();
  }, []);

  const clearCoalesceTimer = useCallback(() => {
    if (coalesceTimerRef.current === null) return;
    window.clearTimeout(coalesceTimerRef.current);
    coalesceTimerRef.current = null;
  }, []);

  const takeCoalesced = useCallback((): BufferedFireItem[] => {
    clearCoalesceTimer();
    const items = coalescedItemsRef.current;
    coalescedItemsRef.current = [];
    coalesceFirstAtRef.current = null;
    return items;
  }, [clearCoalesceTimer]);

  // Stop and unmount: buffered presses end their feedback and hand on their turns.
  const discardCoalesced = useCallback(() => {
    for (const buffered of takeCoalesced()) {
      buffered.settle();
      buffered.turn.release();
    }
  }, [takeCoalesced]);

  const abortCoalescedFlushes = useCallback(() => {
    for (const controller of coalescedAbortControllersRef.current) controller.abort();
  }, []);

  const flushCoalesced = useCallback(() => {
    // A press Clear or a template switch discarded while it buffered ends here,
    // before any fill is paid for it.
    const items = takeCoalesced().filter((buffered) => {
      if (buffered.live()) return true;
      buffered.settle();
      buffered.turn.release();
      return false;
    });
    if (items.length === 0) return;
    void submitDraftAsyncRef.current({ coalescedItems: items })
      .finally(() => {
        for (const buffered of items) {
          buffered.settle();
          buffered.turn.release();
        }
      })
      .catch(() => { /* submit owns its error handling */ });
  }, [takeCoalesced]);

  const submitDraftAsync = useCallback(async (options: SubmitDraftOptions = {}) => {
    // One idempotency key per press, minted before any await. A coalesced item
    // already carries the key its own press minted.
    const effectiveModel = options.target?.model ?? defaultModel;
    const effectiveModelId = effectiveModel?.id ?? '';
    const effectiveRatio = options.target?.ratio ?? defaultRatio;
    const effectiveDuration = options.target ? options.target.duration : defaultDuration;
    const pressKey = crypto.randomUUID();
    const queueOnly = options.queueOnly === true;
    const preparedRequest = options.preparedRequest;
    const destination = preparedRequest ? preparedRequest.collectionId : collectionId;
    const { coalescedItems } = options;
    const store = useAtelierStore.getState;
    const viewAtPress = store().view;
    const qAtPress = store().q;
    const currentDraft = options.target || options.shown ? store().draft : draftPropRef.current ?? store().draft;
    // A replay can still own an unanswered POST. Never bind a sweep added
    // during that wait to settings from before the reader queued it.
    const deskSweeps = new Set((!queueOnly || options.explicitResume) && !coalescedItems
      ? store().draft.rollQueue.filter(roll => roll.awaitingPress).map(roll => roll.id) : []);
    // Clear or a template switch retires this press, including while Resume
    // waits to adopt a standalone replay's unanswered POST.
    const pressEpoch = store().queueEpoch;
    // A row retry grants no permission to send older paused work. New
    // presses can still join the owner while this one is running.
    const { retryIds } = options;
    const allowed = new Set(retryIds);
    const pausedRows = new Set<string>();
    if (retryIds) {
      for (const roll of store().draft.rollQueue) if (!allowed.has(roll.id)) pausedRows.add(roll.id);
      // Another Generate can already have committed a sweep, but still
      // be waiting for an earlier press to receive its answer.
      for (const press of libraryPressesRef.current.values()) {
        for (const id of press.queued) pausedRows.delete(id);
      }
    }
    const requested = (roll: QueuedRoll) => roll.heldForRetry ? allowed.has(roll.id) : !pausedRows.has(roll.id);
    // Resume and a press behind a stopped drain can wait without holding
    // an admission turn. A lost receipt pauses those waiters too.
    const { paused } = sequencer.snapshot();
    const standalone = queueOnly ? standaloneAdmissionRef.current : null;
    if (standalone) {
      // A stale Retry must not stop another press. When taking over
      // backoff, include that live replay but leave older work paused.
      if (retryIds && !store().draft.rollQueue.some(roll => retryIds.has(roll.id))) return;
      pausedRows.delete(standalone.key);
      const resumeController = new AbortController();
      pressControllersRef.current.add(resumeController);
      standalone.controller.abort();
      try {
        await turnOrAbort({ ready: standalone.settled }, resumeController.signal);
        if (resumeController.signal.aborted || !mountedRef.current || store().queueEpoch !== pressEpoch || paused()) return;
      } finally {
        pressControllersRef.current.delete(resumeController);
      }
    }
    // A flush submits presses checked when they were made, under their own
    // settings; a queue-only restart works rolls that carry theirs. Neither
    // depends on what the composer shows now.
    if (coalescedItems === undefined && !queueOnly && preparedRequest === undefined) {
      if (!effectiveModelId) return;
      if (!canSubmitDraft(currentDraft, effectiveModel)) return;
    }
    // Where the user was standing when they pressed Generate. A drain fires
    // batches over many seconds; pinning the feed to Unsorted at EVERY fire
    // used to throw the user out of the Prompt Library (or a collection, or a
    // search) each time a roll resolved. Pin only while the user is still where
    // the press happened — once they navigate, their choice wins. An internal
    // restart pins as the press it continues would, never by the view current
    // at restart; a flush pins per buffered press.
    const followDestination = (id: string | null) => {
      const state = store();
      if (!appViewEquals(state.view, viewAtPress)) return;
      if (collectionId !== undefined) {
        if (state.q !== qAtPress || !state.followingSubmissions) return;
        if (openDestination) {
          openDestination(id);
          return;
        }
      }
      const next = destinationView(id);
      if (!appViewEquals(state.view, next)) state.setView(next);
      if (state.q !== '' && state.q === qAtPress) state.setQ('');
    };
    const pinFeedScope = options.pinFeedScope ?? (() => {
      if (!queueOnly || collectionId === undefined) followDestination(destination ?? null);
    });
    const picker = store().promptPickerDraft;
    // Queue-only restarts lack a new press target. The desk still binds a
    // destination (including null for Unsorted). Only Classic omits both.
    const lockedSeed = options.target || collectionId !== undefined
      ? currentDraft.imageSeed?.locked && !effectiveModel?.outputsVideo && !effectiveModel?.supportsI2V
        ? currentDraft.imageSeed.value : null
      : picker.lockSeed ? picker.seed : null;
    const shown = options.shown;
    const committed = shown ? commitRoll(shown, currentDraft, library?.templates, lockedSeed) : null;
    if (shown && (!committed || effectiveModel?.supportsI2V)) {
      addToast('The prompt changed. Try again.', 'soft');
      return;
    }
    // A layout is reusable only for the sentence it was previewed against.
    // Resume has no active sentence. Bind the mode on the desk even if
    // the preview was made for resolved words and the draft holds tokens.
    const pressDraft = committed || options.target
      ? draftForSentence(currentDraft, committed?.text ?? currentDraft.prompt) : currentDraft;
    const { prompt: draftPrompt, provenance: _draftProvenance, seed: capturedSeed, idempotencyKey: _capturedKey, ...pressRequest } = preparedRequest ?? toGenerateRequest(
      pressDraft,
      effectiveModelId,
      effectiveRatio,
      effectiveModel,
      effectiveDuration,
    );
    const activePrompt = queueOnly ? '' : (shown?.body ?? draftPrompt).trim();
    const motionFields: MotionFields = {
      ...(currentDraft.i2vSourcePrompt ? { sourcePrompt: currentDraft.i2vSourcePrompt } : {}),
      ...(effectiveDuration !== undefined ? { durationFrames: effectiveDuration } : {}),
      ...(currentDraft.extendsTileId && currentDraft.extendPrevPrompt && currentDraft.i2vSourceUploadId ? {
        extendContext: {
          previousMotionPrompt: currentDraft.extendPrevPrompt,
          handoffUploadId: currentDraft.i2vSourceUploadId,
        },
      } : {}),
    };
    const effectiveCap = effectiveModel?.maxCountPerBatch;
    const wantsMotion = preparedRequest === undefined && effectiveModel?.promptFormat === 'h3-motion';
    // Enhance is an image action: a replay is never rewritten again, and a
    // motion model formats its own prompt instead.
    const wantsEnhance = options.enhance === true && preparedRequest === undefined && !wantsMotion;
    // This press's settings, bound to every item it submits, so a model or
    // setting change made afterwards never rewrites a press already made. A
    // seed locked in the picker reproduces; otherwise every fire draws a fresh
    // one (see makeGenerateRequest).
    // A queued roll shares the press settings, never the active prompt's edited plan.
    // Historical requests have their own settings and replay the recorded plan.
    const activeIdeogram = preparedRequest === undefined ? pressRequest.ideogram : undefined;
    if (activeIdeogram) pressRequest.ideogram = ideogramSettings(activeIdeogram);
    const activeMoss = preparedRequest === undefined ? pressRequest.moss : undefined;
    if (activeMoss) {
      if (wantsEnhance || (activeMoss.plan && !options.target && !committed)) delete pressRequest.moss;
      else pressRequest.moss = { mode: activeMoss.mode };
    }
    const submission: RollSubmission = {
      request: {
        ...pressRequest,
        ...(destination ? { collectionId: destination } : {}),
        count: preparedRequest === undefined && effectiveCap !== undefined && pressRequest.count > effectiveCap ? effectiveCap : pressRequest.count,
      },
      lockedSeed: preparedRequest === undefined ? (committed ? committed.lockedSeed : lockedSeed) : capturedSeed ?? null,
      wantsMotion,
      motionFields: preparedRequest === undefined ? motionFields : {},
      ...(preparedRequest === undefined ? {} : { prepared: true as const }),
      ...(wantsEnhance ? { wantsEnhance: true } : {}),
      ...(preparedRequest === undefined && !wantsEnhance && !wantsMotion && effectiveModel?.pool === 'local'
        && !effectiveModel.outputsVideo && !effectiveModel.supportsI2V && library !== undefined
        ? { queueAiFill: true as const } : {}),
    };
    // Library rolls queued without settings (stash, sweep, older saved rolls)
    // bind to the press whose drain first takes them (DrainPumpContext.defaultSubmission).
    const makeReq = (item: FireItem): GenerateRequest => makeSubmissionRequest(item.submission ?? submission, item);
    const requiresKey = Boolean(effectiveModel?.requiresKey);
    // Only a user press opens BYOK. A queue-only restart works rolls already
    // submitted under their own non-BYOK settings, so a composer switched to a
    // keyed model never diverts them into the BYOK dialog.
    const byok = requiresKey && !queueOnly && preparedRequest === undefined;
    // A library roll (stash, sweep, older saved rolls) has no settings of its
    // own and binds to the press that submits it, so only a valid image press
    // may take it. I2V is single-job (count 1, no sweep/stash UI in video
    // mode): a stale roll's text would fire as an unrelated motion prompt. Such
    // rolls stay queued (not consumed) and survive a round-trip back to an
    // image model. A roll carrying its own press's settings fires under those,
    // so any press, or a queue-only restart, takes it in its place.
    // An Enhance press, and a restart continuing one, leaves them queued too:
    // Enhance fires the Composer prompt alone, and binding a library roll to it
    // would rewrite and fire work the user never pressed Enhance for.
    const boundOnly = wantsEnhance || options.boundOnly === true;
    const libraryRollsBindable = !boundOnly && preparedRequest === undefined && effectiveModelId !== ''
      && effectiveModel?.supportsI2V !== true
      && !requiresKey
      && canSubmitDraft(currentDraft, effectiveModel);
    // Only a new user press may submit desk sweeps. Bind before waking a
    // running pump so an earlier press cannot supply its own references.
    if (libraryRollsBindable && deskSweeps.size) {
      const rollQueue = store().draft.rollQueue.map(roll => {
        if (!roll.awaitingPress || !deskSweeps.has(roll.id)) return roll;
        const { awaitingPress: _held, ...ready } = roll;
        return { ...ready, submission };
      });
      store().setDraft({ rollQueue });
    }
    // Historical replay never resumes paused work, even when old rolls carry
    // bound settings. It joins an active owner, or admits only its own click.
    const canTake = (roll: QueuedRoll): boolean => preparedRequest === undefined && requested(roll)
      && (roll.submission !== undefined || (!roll.awaitingPress && libraryRollsBindable));
    // Snapshot the queue from the LIVE store, not the closed-over draft prop, so
    // a rapid double-submit can't re-fire rolls the first invocation already
    // cleared (the prop closure would still show the stale, full queue). A
    // BYOK press takes only a library roll as its head: work saved under
    // non-BYOK settings never goes through the BYOK dialog.
    const liveQueue = store().draft.rollQueue;
    const queuedRolls = byok
      ? (effectiveModel?.supportsI2V === true ? [] : liveQueue.filter((roll) => roll.submission === undefined))
      : liveQueue.filter(canTake);
    if (retryIds && !queuedRolls.some(roll => retryIds.has(roll.id) || standalone?.key === roll.id)) return;
    // Each item is either a queued roll (with its own provenance) or the active
    // draft prompt (with the draft's provenance). Map over the structured rolls,
    // not bare strings, so per-roll provenance survives to the wire. Queued rolls
    // are already resolved (sweep/stash) with their own seed — re-resolving would
    // double-roll, so they pass through untouched.
    const queuedItems: FireItem[] = queuedRolls.map((r) => ({
      key: r.id,
      text: r.text,
      provenance: r.provenance,
      ...(r.resolved ? { resolved: r.resolved } : {}),
    }));

    // The actionable ai-fill failure message for the HEAD item (see
    // PrepareContext.recordHeadError). Held on an object so the property type
    // stays string|null at the read sites (a bare `let` mutated inside a closure
    // gets CFA-narrowed to null, tripping no-unnecessary-condition).
    const fillError: { message: string | null } = { message: null };
    // The active drain's controller and settlement, set once the drain starts.
    const drain: {
      controller: AbortController | null;
      settled: PromiseWithResolvers<undefined> | null;
    } = { controller: null, settled: null };
    // Preparation reads the press's settings through a context; each path
    // supplies the signal that cancels its fills (the drain's Stop, a coalesced
    // flush's abort, a direct press retired by Stop). The BYOK path has no
    // Stop: its signal never aborts. An item carrying its own press's settings
    // is prepared under those.
    const prepareContext = (signal: AbortSignal): PrepareContext => ({
      library,
      effectiveModelId,
      wantsMotion: submission.wantsMotion,
      motionFields,
      wantsEnhance,
      enhanceFields: enhanceFieldsOf(submission.request),
      signal,
      addToast,
      recordHeadError: (message) => { fillError.message = message; },
      // Only a drain batches queued rolls; the pump supplies its own.
      onDeferSingle: () => undefined,
    });
    const byokCtx = prepareContext(new AbortController().signal);
    // This press until it is sent: Stop or unmount aborts it (see retirePresses).
    const pressController = new AbortController();
    // The press may still put work in the queue: no Clear or template switch
    // since it was made, and the hook still mounted. Stop does not end it, so
    // a POST sent before Stop and refused later stays queued for the next press.
    const owned = (): boolean => mountedRef.current && store().queueEpoch === pressEpoch;
    // The press may still be sent.
    const live = (): boolean => !pressController.signal.aborted && owned();

    // Puts a composer item at the end of the queue. A paid item is a system
    // requeue: it bypasses the admission cap, because the item may carry a fill
    // already paid for and refusing it would lose that work. Anything else is
    // a user stash: it obeys the cap (the store toasts a refusal). A press no
    // longer owned (Clear, a template switch, unmount) queues nothing, even
    // when its POST is refused only now.
    let waitingAfter: ReadonlySet<string> | undefined;
    const enqueue = (item: FireItem, paid: boolean): boolean => {
      if (!owned()) return false;
      if (!paid && !waitingAfter) return store().stashRoll(composerRoll(item));
      const roll = composerRoll(item);
      if (store().draft.rollQueue.some((queued) => queued.id === roll.id)) {
        store().setDraft({ rollQueue: store().draft.rollQueue.map((queued) => queued.id === roll.id ? roll : queued) });
      } else if (waitingAfter) {
        store().setDraft({ rollQueue: insertWaitingRoll(store().draft.rollQueue, roll, waitingAfter) });
      } else store().requeueRoll(roll);
      return true;
    };
    // A press joining a running drain is acknowledged only when taken.
    const joinDrain = (item: FireItem) => {
      if (enqueue(item, false)) addToast('Added to the queue.', 'soft');
    };
    // Rolls queued outside a running drain need an owner: a queue-only press,
    // which waits for a stopped drain still settling before it takes the queue.
    // It starts synchronously otherwise, so a later press sees it at its turn.
    // It pins the feed as the press whose work it continues would.
    // A restart that continues an Enhance press keeps that press's limit: it
    // takes only rolls carrying their own settings (`restrict`). A flush names
    // the limit per buffered press. Toast actions carry their own selection.
    const ensureDrain = (pin: () => void = pinFeedScope, restrict: boolean = boundOnly) => {
      if (owned() && !store().draining) {
        void submitDraftAsyncRef.current({ queueOnly: true, pinFeedScope: pin, ...(restrict ? { boundOnly: true } : {}) });
      }
    };

    const admission: AdmissionContext = {
      generate,
      makeRequest: makeReq,
      queueOwned: () => store().draining || drainSettledRef.current !== null,
      enqueue,
      onFire: () => {
        setComposerExpanded(false);
        pinFeedScope();
      },
      onSaved: () => {
        // Only presses already waiting on this answer pause with it. A later
        // deliberate Generate or standalone replay retains its usual authority.
        sequencer.pauseWaiting();
        const noticeId = addToast(UNCERTAIN_SUBMISSION_NOTICE.text, 'error', 30_000, {
          label: UNCERTAIN_SUBMISSION_NOTICE.actionLabel,
          onClick: () => {
            store().dismissToast(noticeId);
            ensureDrain(pinFeedScope, false);
          },
        });
      },
    };

    if (coalescedItems !== undefined) {
      await runCoalescedFlush({
        library,
        addToast,
        prepareContext,
        // Each buffered press pins its own feed scope (BufferedFireItem).
        admission: { ...admission, onFire: () => { setComposerExpanded(false); } },
        registerFlushController: (controller) => { coalescedAbortControllersRef.current.add(controller); },
        unregisterFlushController: (controller) => { coalescedAbortControllersRef.current.delete(controller); },
        ensureDrain,
      }, coalescedItems);
      return;
    }

    // Resolve template grammar the user typed into the Composer ({{var::}},
    // {{random::}}, {{roll::}}, …) at Generate time with a fresh seed, so each
    // submit re-rolls and the model receives finished text. One resolution per
    // batch — all `count` tiles share it. Picker-sourced active prompts carry no
    // tokens, so resolution is a no-op there and provenance survives. Each guard
    // below blocks ONLY the active item (queued rolls still fire) and explains
    // why, so Generate is never a silent no-op behind an enabled button.
    let activeItem: FireItem | null = null;
    if (preparedRequest !== undefined) {
      activeItem = { key: pressKey, text: preparedRequest.prompt, provenance: preparedRequest.provenance, submission };
    } else if (activePrompt.length > 0) {
      const liveTokens = libraryPending && shown ? quoteBraces(shown.body, shown.roll.literal)?.body ?? activePrompt : activePrompt;
      if (libraryPending && (liveTokens.includes('{{var::') || hasAiFillTokens(liveTokens))) {
        addToast('Prompt Library still loading — try again in a moment.', 'soft');
      } else {
        // A pictured I2V script may contain literal template grammar.
        const literalMotion = options.target?.model.supportsI2V && effectiveModelId === currentDraft.forkModelId
          && currentDraft.forkMotionScript === activePrompt;
        const resolved = shown?.sentence ?? (literalMotion ? { text: activePrompt, warnings: [] }
          : resolveComposerPrompt(activePrompt, library, nextSeed()));
        if (resolved.warnings.length > 0) {
          addToast(resolved.warnings[0] ?? 'Some prompt tokens could not be resolved', 'soft');
        }
        const resolvedText = resolved.text.trim();
        // Static skeleton only (aiFillMeasuredLength); the FINAL filled text is
        // re-checked post-fill and server-side.
        const measuredLength = committed?.length ?? aiFillMeasuredLength(resolvedText);
        if (measuredLength > MAX_PROMPT_CHARS) {
          addToast(`Prompt is too long after expanding tokens — ${measuredLength} / ${MAX_PROMPT_CHARS} chars.`, 'error');
        } else if (resolvedText.length > 0) {
          const layoutMatches = committed ? committed.resolved === true
            : resolvedText === activePrompt && !hasAiFillTokens(activePrompt);
          const picturedScript = wantsMotion && options.target && currentDraft.forkModelId === effectiveModelId
            && currentDraft.forkMotionScript === resolvedText && (!committed || committed.resolved === true);
          const bound = picturedScript ? { ...submission, wantsMotion: false }
            : activeIdeogram && layoutMatches ? {
            ...submission, request: { ...submission.request, ideogram: activeIdeogram },
          } : activeMoss && !wantsEnhance ? {
            ...submission, request: {
              ...submission.request,
              moss: layoutMatches ? activeMoss : { mode: activeMoss.mode },
            },
          } : submission;
          // Bind a fresh image seed to this desk variation once. Stop and
          // resume must send the same request without locking later rolls.
          const settings = committed && bound.lockedSeed === null ? { ...bound, lockedSeed: nextSeed() } : bound;
          activeItem = {
            key: pressKey, text: resolvedText, submission: settings,
            provenance: committed ? committed.provenance : currentDraft.provenance,
            ...(committed ? { resolved: committed.resolved } : literalMotion ? { resolved: true } : {}),
          };
          if (committed) store().setDraft({ roll: committed.next });
        } else {
          // Non-empty raw prompt that resolved to nothing (comment / noop only).
          addToast('Prompt resolved to empty — nothing to generate.', 'soft');
        }
      }
    }

    // Nothing submittable → bail before showing any "resolving" feedback. An
    // Enhance press without a prompt has nothing to rewrite, whatever is queued.
    if (activeItem === null && (wantsEnhance || queuedItems.length === 0)) return;

    // The press's media stays held until it is accepted, queued (the queue
    // holds it from there), refused or retired, so a ref replaced or a thread
    // deleted meanwhile cannot delete it before its POST.
    const releaseUploads = activeItem !== null ? holdSubmissionUploads([activeItem.submission]) : () => undefined;
    const earlierPressKeys = [...unfinishedPressKeysRef.current];
    if (activeItem !== null) unfinishedPressKeysRef.current.add(activeItem.key);
    // A plain Generate press authorizes the library rolls in the queue until
    // it is finished. A drain continuing an Enhance press that is running
    // now, or starts meanwhile, binds them to this press's settings from then
    // on, so they never wait for a further press behind an Enhance retry.
    if (libraryRollsBindable && !queueOnly) {
      libraryPressesRef.current.set(pressKey, { submission, queued: queuedRolls.map(roll => roll.id) });
      if (store().draining && drainEnhanceOnlyRef.current && drainLibraryRef.current === null) {
        drainLibraryRef.current = submission;
        // The lift changes what the drain may take, not the queue it watches.
        // A pump idling on a running generation wakes on a new queue identity,
        // so the library rolls start now and not when that generation ends.
        const queue = store().draft.rollQueue;
        if (queue.some((roll) => roll.submission === undefined)) store().setDraft({ rollQueue: [...queue] });
      }
    }
    // What the head of a drain this press starts follows, fixed now, before
    // any wait: the rolls queued or still held by a stopped drain (its
    // in-flight copies), and earlier presses not yet finished, which a
    // capacity refusal may requeue later. Rolls stashed while this press waits
    // for its turn or for that drain to settle go after its head.
    const queuedBeforeHead: ReadonlySet<string> = new Set(byok || activeItem === null ? [] : [
      ...inFlightRollIds(),
      ...liveQueue.map((roll) => roll.id),
      ...earlierPressKeys,
    ]);
    let savedFill = false;
    // Keep the original seed, settings and identity if this page reloads
    // while waiting for an earlier POST or this submission's receipt.
    const savePendingFill = (item: FireItem, after: ReadonlySet<string>) => {
      const request = item.submission?.request;
      const localFill = item.submission?.queueAiFill && hasFill(item);
      if ((!request?.aiFill && !request?.retryAiFillBatchId && !localFill) || !live()) return false;
      waitingAfter = after;
      beginInFlight([composerRoll(item)], after);
      return true;
    };
    // The desk already shows the next variation. Until admission takes
    // ownership, Stop must return this one, including any paid fill, to
    // its original position. A sent POST owns its own recovery instead.
    let unsent: FireItem | null = null;
    // Keep a reload copy from the press until the POST takes ownership.
    // A server-side fill already has a longer-lived receipt copy.
    let savedUnsent = false;
    const rememberUnsent = (item: FireItem | null) => {
      unsent = item;
      if (item && committed && !savedFill && live()) {
        beginInFlight([composerRoll(item)], queuedBeforeHead);
        savedUnsent = true;
      } else if (!item && savedUnsent) {
        if (!savedFill) settleInFlight([pressKey]);
        savedUnsent = false;
      }
    };
    const holdRefused = (item: FireItem | null = unsent) => {
      if (!committed || !item || !owned()) return;
      const held = { ...composerRoll(item), heldForRetry: true as const };
      store().setDraft({ rollQueue: insertWaitingRoll(store().draft.rollQueue, held, queuedBeforeHead) });
    };
    const keepOnStop = (item: FireItem) => {
      if (!committed) return;
      rememberUnsent(item);
      pressController.signal.addEventListener('abort', () => {
        if (!unsent || !owned()) return;
        waitingAfter = queuedBeforeHead;
        enqueue(unsent, true);
      }, { once: true });
    };
    const finishPress = () => {
      unsent = null;
      if (savedFill || savedUnsent) settleInFlight([pressKey]);
      libraryPressesRef.current.delete(pressKey);
      pressControllersRef.current.delete(pressController);
      unfinishedPressKeysRef.current.delete(pressKey);
      releaseUploads();
    };

    if (
      !queueOnly
      && preparedRequest === undefined
      && !byok
      && !submission.queueAiFill
      && !store().draining
      // A stopped drain may still hold an unanswered roll; this press waits for it.
      && drainSettledRef.current === null
      && queuedRolls.length === 0
      && activeItem !== null
      && library !== undefined
      && hasFill(activeItem)
    ) {
      const now = Date.now();
      if (coalescedItemsRef.current.length === 0) coalesceFirstAtRef.current = now;
      let settled = false;
      const settle = () => {
        if (settled) return;
        settled = true;
        coalescedSettlersRef.current.delete(settle);
        store().settlePreparing(1);
      };
      coalescedSettlersRef.current.add(settle);
      // The turn is taken now, so the press keeps its place however long it
      // buffers. Its release, once the press is answered, refused or retired,
      // also ends the press's upload hold.
      const turn = sequencer.reserve();
      pressControllersRef.current.add(pressController);
      keepOnStop(activeItem);
      coalescedItemsRef.current.push({
        item: activeItem,
        rememberUnsent,
        holdRefused,
        settle,
        turn: {
          ready: turn.ready,
          paused: turn.paused,
          release: () => {
            turn.release();
            finishPress();
          },
        },
        live,
        owned,
        pinFeedScope,
      });
      store().addPreparing(1);
      const firstAt = coalesceFirstAtRef.current ?? now;
      const remainingToHardCap = Math.max(0, SUBMIT_COALESCE_MAX_MS - (now - firstAt));
      if (coalescedItemsRef.current.length >= AI_FILL_BATCH_MAX || remainingToHardCap === 0) {
        flushCoalesced();
      } else {
        clearCoalesceTimer();
        coalesceTimerRef.current = window.setTimeout(
          flushCoalesced,
          Math.min(SUBMIT_COALESCE_MS, remainingToHardCap),
        );
      }
      return;
    }
    // Buffered presses came first: flush them now rather than make this press
    // wait out their debounce behind them.
    if (!byok && coalescedItemsRef.current.length > 0) flushCoalesced();

    // Non-BYOK, NO QUEUE: prepared at once, then POSTed at this press's turn.
    const direct = !byok && !queueOnly && queuedRolls.length === 0
      && !store().draining && drainSettledRef.current === null;
    // Every direct press takes a turn, and so does any press made while turns
    // are still held: it must not pass an earlier press that is preparing or
    // waiting for its answer. A queue-only press takes ownership immediately
    // so the turns that queued its work can join the drain.
    const turn: AdmissionTurn | null = !byok && !queueOnly && (preparedRequest !== undefined || direct || sequencer.pending() > 0)
      ? sequencer.reserve()
      : null;

    // Single-owner drain: a Generate press while a drain is already working the
    // queue must NOT spawn a parallel pass — overlapping passes are exactly what
    // saturated the enhance pool in the silent-drop incident. The running drain
    // re-reads the LIVE queue every pass, so this press's resolved composer item
    // can join it without starting a parallel owner.
    // A later Generate or Resume grants the running retry permission
    // to take the rows on the button. A retry or a replay never does.
    const current = store().draining ? drainSelection.current : null;
    if (current && retryIds) {
      // Keep one pump. A new Try again can arrive while a different
      // accepted picture is streaming, including a retry of a prior refusal.
      for (const roll of store().draft.rollQueue) {
        if (!retryIds.has(roll.id)) continue;
        current.allowed.add(roll.id);
        current.paused.delete(roll.id);
        current.again.add(roll.id);
      }
      store().setDraft({ rollQueue: [...store().draft.rollQueue] });
      finishPress();
      return;
    }
    if (current?.paused.size && !byok && !boundOnly
      && !preparedRequest && (!queueOnly || options.explicitResume)) {
      current.paused.clear();
      if (libraryRollsBindable) drainLibraryRef.current = submission;
      // With no new head there would be no insertion to wake the pump.
      if (!activeItem) store().setDraft({ rollQueue: [...store().draft.rollQueue] });
    }
    if (!byok && turn === null && store().draining) {
      if (activeItem !== null) {
        joinDrain(activeItem);
      } else {
        addToast('Still working through your queue…', 'soft');
      }
      // Once queued, the queue holds the press's media.
      finishPress();
      return;
    }
    if (!queueOnly) pressControllersRef.current.add(pressController);

    // Announce that work is happening. The Generate button shows a working state
    // for the FILL window only — the seconds-long ai-fill round-trip. Once the
    // batches are fired, the tiles' own loading state takes over, so resolving
    // must end at fire time, NOT when the generation stream completes (`generate()`
    // only settles on stream `done`, which would pin the spinner and mask the
    // at-capacity badge for the whole generation). beginResolving lives INSIDE the
    // try so the finally always balances it — no permanent stuck-spinner leak.
    // Enhance presses are counted on the status line ("Enhancing N prompts")
    // and are made to be repeated, so they neither raise this toast nor count
    // toward a plain press's.
    const priorResolving = wantsEnhance ? 0 : store().resolving - store().resolvingEnhance;
    let resolvingEnded = false;
    const endResolvingOnce = () => {
      if (resolvingEnded) return;
      resolvingEnded = true;
      store().endResolving();
      if (wantsEnhance) store().endResolvingEnhance();
    };

    try {
      store().beginResolving();
      // The Enhance button's own working state (a share of `resolving`).
      if (wantsEnhance) store().beginResolvingEnhance();
      if (priorResolving > 0) {
        addToast(`Resolving ${priorResolving + 1} prompts…`, 'soft');
      }

      if (byok) {
        // headCandidate is defined: the bail above guarantees an active item or a
        // queued roll exists.
        const headCandidate = activeItem ?? queuedItems[0];
        if (headCandidate === undefined) return;
        const filledHead = await prepareItem(byokCtx, headCandidate);
        if (filledHead === null || 'preserve' in filledHead || 'backpressure' in filledHead) {
          if (filledHead === null) addToast(fillError.message ?? "Couldn't prepare the prompt — nothing to generate.", 'error');
          else if ('backpressure' in filledHead) addToast('At capacity — try again in a moment.', 'soft');
          // quota preserve / backpressure: toast shown; leave composer as-is. BYOK
          // is a single head fire, not a drain, so there is no retry loop here.
          return;
        }
        if (filledHead.text.length > MAX_PROMPT_CHARS) {
          addToast(`Prompt is too long — ${filledHead.text.length} / ${MAX_PROMPT_CHARS} chars.`, 'error');
          return;
        }
        setComposerExpanded(false);
        void import('../components/ByokDialog');
        pinFeedScope();
        // The keyed press's own settings, never a queued roll's.
        const imageSeed = activeItem === null ? queuedRolls[0]?.imageSeed : undefined;
        fireGenerate(makeSubmissionRequest(imageSeed === undefined ? submission : { ...submission, lockedSeed: imageSeed }, filledHead));
        return;
      }

      if (preparedRequest !== undefined) {
        if (activeItem === null || turn === null) return;
        const replayItem = activeItem;
        // A replay posts independently but recovery must retain older paused
        // rows ahead of it, both before and after a lost receipt.
        savedFill = savePendingFill(replayItem, queuedBeforeHead);
        endResolvingOnce();
        if (sequencer.pending() > 1) {
          addToast('Replay is waiting for an earlier request. Stop cancels waiting replays.', 'soft');
        }
        await turnOrAbort(turn, pressController.signal);
        if (!live()) return;
        const stoppedDrain = !store().draining ? drainSettledRef.current : null;
        if (stoppedDrain) {
          await turnOrAbort({ ready: stoppedDrain }, pressController.signal);
          if (!live()) return;
        }
        if (turn.paused() && !store().draining) {
          enqueue(replayItem, savedFill);
          return;
        }
        const epochController = new AbortController();
        const removalController = new AbortController();
        let savedRetry = false;
        const handoffController = new AbortController();
        const standaloneSettled = Promise.withResolvers<undefined>();
        const standaloneOwner = { key: replayItem.key, controller: handoffController, settled: standaloneSettled.promise };
        standaloneAdmissionRef.current = standaloneOwner;
        const unsubscribe = useAtelierStore.subscribe((state) => {
          if (state.queueEpoch !== pressEpoch) epochController.abort();
          if (savedRetry && !state.draft.rollQueue.some((roll) => roll.id === replayItem.key)) removalController.abort();
        });
        try {
          const admitted = await admitStandalonePrepared({
            ...admission,
            // A stopped owner has settled; only a live authorized drain may
            // take this click, never the mere presence of saved queue rows.
            queueOwned: () => store().draining,
            signal: AbortSignal.any([pressController.signal, epochController.signal, removalController.signal, handoffController.signal]),
            owned,
            savedItemExists: (key) => store().draft.rollQueue.some((roll) => roll.id === key),
            retire: (key) => { if (owned()) store().retireQueuedRolls([key]); },
            onBackpressure: () => {
              savedRetry = true;
              if (!live() || handoffController.signal.aborted || epochController.signal.aborted) return;
              setRetryingPrepared(true);
              addToast(CAPACITY_TOAST, 'soft');
            },
          }, replayItem);
          if (admitted === 'queued') addToast('Added to the queue.', 'soft');
          else if (admitted === 'capacity' && owned() && !handoffController.signal.aborted) {
            addToast(pressController.signal.aborted
              ? 'Replay stopped — saved in your queue. Generate or Resume will retry it.'
              : 'Still at capacity — your replay is saved.', 'soft', 30_000, {
              label: 'Resume',
              onClick: () => {
                if (owned()) void submitDraftAsyncRef.current({ queueOnly: true, pinFeedScope });
              },
            });
          }
        } finally {
          unsubscribe();
          if (standaloneAdmissionRef.current === standaloneOwner) {
            standaloneAdmissionRef.current = null;
            if (mountedRef.current) setRetryingPrepared(false);
          }
          standaloneSettled.resolve(undefined);
        }
        return;
      }

      // Non-BYOK, NO QUEUE: no drain lock, so pressing Generate repeatedly for
      // variations still works. Preparation runs at once, alongside earlier
      // presses; the POST waits for this press's turn and the turn is held only
      // until the server answers, never for the generation stream.
      if (direct) {
        if (activeItem === null || turn === null) return;
        // Reserve the reload position before a synchronous replay can join.
        // The prepared payload replaces this copy under the same press key.
        savedFill = savePendingFill(activeItem, queuedBeforeHead);
        let head: SingleFillOutcome;
        try {
          keepOnStop(activeItem);
          head = await prepareItem({ ...prepareContext(pressController.signal), onFilled: rememberUnsent }, activeItem);
        } catch (error) {
          // Retired by Stop or unmount mid-preparation: nothing is sent.
          if (isAbortError(error)) return;
          throw error;
        }
        if (head && 'text' in head) savedFill = savePendingFill(head, queuedBeforeHead) || savedFill;
        // The working state covers preparation, not the wait for earlier presses.
        endResolvingOnce();
        await turnOrAbort(turn, pressController.signal);
        // Stop has already saved the unsent variation. Clear or unmount discards it.
        if (!live()) return;
        if (head === null || 'preserve' in head) holdRefused();
        rememberUnsent(null);
        if (head === null) { addToast(fillError.message ?? "Couldn't prepare the prompt — nothing to generate.", 'error'); return; }
        if ('preserve' in head) return;                                    // quota: toast already shown
        if (turn.paused() && !store().draining) {
          if ('backpressure' in head) enqueue(head.advancedItem ?? activeItem, true);
          else enqueue(head, savedFill || head.text !== stripCardNotesToken(activeItem.text));
          return;
        }
        if ('backpressure' in head) {
          // Capacity at fill: the drain retries it in its place.
          if (enqueue(head.advancedItem ?? activeItem, true)) {
            addToast(CAPACITY_TOAST, 'soft');
            ensureDrain();
          }
          return;
        }
        if (!head.submission?.request.aiFill && head.text.length > MAX_PROMPT_CHARS) {
          addToast(`Prompt is too long — ${head.text.length} / ${MAX_PROMPT_CHARS} chars.`, 'error');
          return;
        }
        // A saved press joining a drain already counts toward the cap, even
        // when server preparation leaves the text unchanged.
        const paid = savedFill || head.text !== stripCardNotesToken(activeItem.text);
        const admitted = await admitPrepared(admission, { item: head, paid, holdRefused });
        // A press Stop retired after its POST was sent stays queued, as a
        // stopped drain leaves its rolls, for the next press.
        if (admitted === 'queued') {
          addToast('Added to the queue.', 'soft');
          if (!pressController.signal.aborted) ensureDrain();
        } else if (admitted === 'capacity') {
          addToast(CAPACITY_TOAST, 'soft');
          if (!pressController.signal.aborted) ensureDrain();
        }
        return;
      }

      // A frozen sentence is no longer in the field. Keep it in press
      // order even before the pump can take it. Leave preparation to the
      // pump so a stopped press never starts an extra writer request.
      const waiting = turn ?? drainSettledRef.current;
      const waitingSentence = waiting && activeItem?.resolved !== undefined ? activeItem : null;
      if (waitingSentence) {
        waitingAfter = queuedBeforeHead;
        beginInFlight([composerRoll(waitingSentence)], queuedBeforeHead);
        savedFill = true;
      } else if (activeItem && waiting) {
        savedFill = savePendingFill(activeItem, queuedBeforeHead);
      }
      if (savedFill && activeItem && !waitingSentence) {
        const prepared = await prepareItem(prepareContext(pressController.signal), activeItem);
        if (!live()) return;
        if (prepared && 'text' in prepared) {
          activeItem = prepared;
          savePendingFill(activeItem, queuedBeforeHead);
        }
      }
      if (turn !== null) {
        await turnOrAbort(turn, pressController.signal);
        if (!live()) {
          // Stop keeps the press. Clear and template switches revoke ownership.
          if (waitingSentence) enqueue(waitingSentence, true);
          return;
        }
      }

      // ── Non-BYOK with a QUEUE: the durable single-owner drain (pump.ts) ──
      const previousDrain = !store().draining && !paused() ? drainSettledRef.current : null;
      if (previousDrain) {
        await turnOrAbort({ ready: previousDrain }, pressController.signal);
        if (!live()) {
          if (waitingSentence) enqueue(waitingSentence, true);
          return;
        }
      }
      // Transfer the saved head exactly once. It already counts towards
      // admission and must not be refused for taking its own last slot.
      if (savedFill && activeItem) {
        enqueue(activeItem, true);
        settleInFlight([pressKey]);
        savedFill = false;
        activeItem = null;
      }
      if (store().draining) {
        if (activeItem !== null) joinDrain(activeItem);
        return;
      }
      if (paused()) {
        if (activeItem !== null) enqueue(activeItem, false);
        return;
      }
      const drainSettled = Promise.withResolvers<undefined>();
      drain.settled = drainSettled;
      drainSettledRef.current = drainSettled.promise;
      const drainController = new AbortController();
      drain.controller = drainController;
      drainAbortRef.current = drainController;
      const again = new Set<string>();
      drainSelection.current = { paused: pausedRows, allowed, again };
      drainEnhanceOnlyRef.current = boundOnly;
      drainLibraryRef.current = libraryRollsBindable
        ? submission
        : boundOnly ? [...libraryPressesRef.current.values()].at(-1)?.submission ?? null : null;
      store().setDraining(true);
      // Presses behind this one now see the drain and join its queue.
      turn?.release();
      // Take ownership synchronously, but let already reserved fills transfer
      // their rows before the pump consumes later stashes. A capacity retry
      // must also retire its press copy before the pump saves the same key.
      if (sequencer.pending() > 0 && inFlightRollIds().length > 0) {
        await turnOrAbort(sequencer.snapshot(), drainController.signal);
        if (drainController.signal.aborted || !owned() || paused()) return;
      }

      // The first fireable item collapses the composer, pins the view to Unsorted,
      // and ends the button working state — triggered by the first actual fire.
      let firstFired = false;
      // Only a deliberate Resume with one destination opens a strip. Wait
      // for a receipt so a refusal never moves the reader or clears search.
      const resumed = options.explicitResume && collectionId !== undefined
        ? new Set(queuedRolls.map(roll => roll.submission ? roll.submission.request.collectionId ?? null : collectionId))
        : null;
      let followResume = resumed?.size === 1;
      await runDrainPump({
        signal: drainController.signal,
        again,
        pendingHead: activeItem,
        queuedBeforeHead,
        prepareContext,
        makeRequest: makeReq,
        // Read every pass: a Generate press met while the drain runs lifts a
        // bound-only limit (drainLibraryRef).
        canTake: roll => requested(roll) && (roll.submission !== undefined || (!roll.awaitingPress && drainLibraryRef.current !== null)),
        get defaultSubmission() { return drainLibraryRef.current ?? undefined; },
        generate: followResume ? (request, callbacks) => generate(request, {
          onAccepted: (id, actual) => {
            callbacks?.onAccepted?.(id);
            if (!followResume) return;
            followResume = false;
            followDestination(actual === undefined ? request.collectionId ?? null : actual);
          },
        }) : generate,
        addToast,
        onUncertain: sequencer.pauseWaiting,
        onFirstFire: () => {
          if (firstFired) return;
          firstFired = true;
          setComposerExpanded(false);
          void import('../components/ByokDialog');
          pinFeedScope();
          endResolvingOnce();
        },
        submitQueueOnly: failed => {
          // Retry names the failed rows, not the press that opened the
          // pump. Resume also includes unfinished work that joined it.
          const selection = failed ?? (allowed.size
            ? new Set(store().draft.rollQueue.filter(requested).map(roll => roll.id))
            : undefined);
          void submitDraftAsyncRef.current(selection
            ? { queueOnly: true, boundOnly: true, retryIds: selection }
            : { queueOnly: true });
        },
      });
    } finally {
      endResolvingOnce();
      turn?.release();
      finishPress();
      // Release the single-owner drain so the next Generate can start one. Only the
      // owning run clears its own controller ref (a later run may already own it).
      if (drainAbortRef.current === drain.controller) {
        drainAbortRef.current = null;
        if (drain.controller) {
          drainSelection.current = null;
          drainLibraryRef.current = null;
          drainEnhanceOnlyRef.current = false;
        }
      }
      if (drain.controller) store().setDraining(false);
      if (drain.settled) {
        if (drainSettledRef.current === drain.settled.promise) drainSettledRef.current = null;
        drain.settled.resolve(undefined);
      }
    }
  }, [
    collectionId,
    openDestination,
    defaultModel,
    defaultDuration,
    defaultRatio,
    fireGenerate,
    generate,
    setComposerExpanded,
    addToast,
    library,
    libraryPending,
    sequencer,
    clearCoalesceTimer,
    flushCoalesced,
  ]);

  useEffect(() => {
    submitDraftAsyncRef.current = submitDraftAsync;
  }, [submitDraftAsync]);

  useEffect(() => {
    mountedRef.current = true;
    const settlers = coalescedSettlersRef.current;
    return () => {
      mountedRef.current = false;
      drainAbortRef.current?.abort();
      retirePresses();
      abortCoalescedFlushes();
      discardCoalesced();
      for (const settle of [...settlers]) settle();
    };
  }, [retirePresses, abortCoalescedFlushes, discardCoalesced]);

  // A Generate press starts a single-owner drain that works the whole queue. A
  // press while it is running adds the active composer item to that owner's live
  // queue instead of spawning an overlapping pass.
  const submitSentence = useCallback((shown: ShownSentence, enhance = false, target?: SentenceTarget) => {
    void submitDraftAsync(target?.model.supportsI2V ? { target } : { shown, enhance, target });
  }, [submitDraftAsync]);
  const resumeQueue = useCallback((target?: SentenceTarget, retryId?: string) => {
    void submitDraftAsyncRef.current(retryId ? { queueOnly: true, boundOnly: true, retryIds: new Set([retryId]) }
      : { queueOnly: true, explicitResume: true, target });
  }, []);
  const submitDraft = useCallback(() => { void submitDraftAsync(); }, [submitDraftAsync]);
  const submitEnhanced = useCallback(() => { void submitDraftAsync({ enhance: true }); }, [submitDraftAsync]);
  // Feed actions must stay stable while the composer draft changes. Read the
  // latest admission closure through the same ref used by queue-only Resume.
  const submitPrepared = useCallback((request: GenerateRequest) => {
    void submitDraftAsyncRef.current({ preparedRequest: request });
  }, []);
  const stopDraining = useCallback(() => {
    // Presses not yet sent are retired; POSTs already sent keep their answer.
    retirePresses();
    setRetryingPrepared(false);
    abortCoalescedFlushes();
    discardCoalesced();
    for (const settle of [...coalescedSettlersRef.current]) settle();
    const controller = drainAbortRef.current;
    if (!controller) return;
    controller.abort();
    // Generate is available again at once; a new drain waits for this one to settle.
    useAtelierStore.getState().setDraining(false);
  }, [retirePresses, abortCoalescedFlushes, discardCoalesced]);

  return { submitDraft, submitSentence, resumeQueue, submitEnhanced, submitPrepared, stopDraining, retryingPrepared };
}
