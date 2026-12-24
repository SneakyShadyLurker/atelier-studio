import { MAX_TILE_COUNT, VAR_TOKEN_PATTERN } from '@atelier/shared';
import type { Model, Ratio } from '@atelier/shared';
import { AI_FILL_MAX_SLOTS, hasAiFillTokens, parseAiFillTokens } from '@atelier/shared/ai-fill';
import { createElement, useEffect, useId, useLayoutEffect, useMemo, useRef, useState, type RefObject } from 'react';
import { useQuery } from '@tanstack/react-query';
import { textModelsOpts } from '../api/textModels';
import { warmTextModel } from '../api/warmTextModel';
import { uploadRefImage } from '../api/uploads';
import { useHistoryWorkRunning } from './useHistoryWorkRunning';
import { beginSourceUpload, sourceUploadPending, supersedeSourceHandoffs } from '../lib/composerSourceHandoff';
import { isModelAvailable } from '../lib/effectiveModel';
import { I2V_ESTIMATED_LABEL } from '../lib/i2v';
import { isImeComposing } from '../lib/ime';
import { describeError } from '../lib/errorCopy';
import { useDeleteUpload } from './useDeleteUpload';
import { useAttachRefImages } from './useAttachRefImages';
import { useProbeModel } from './useProbeModel';
import { useTextModelGate } from './useTextModelGate';
import type { Count, RefImageDraft, ComposerDraft } from '../store/atelier';
import { canSubmitDraft, holdUploadsForUndo, MAX_REF_IMAGES_FALLBACK, useAtelierStore } from '../store/atelier';
import { I } from '../components/icons/I';
import type { ChipSelectOption } from '../components/Composer/ChipSelect';
import { hostLabel } from '../components/Composer/modelToken';
import type { VideoDurationFrames } from '@atelier/shared';

const BYOK_SENTINEL = '__BYOK__';

function countLiveTokens(value: string): number {
  if (!value.includes('{{')) return 0;
  const variablePattern = new RegExp(VAR_TOKEN_PATTERN, 'g');
  const variables = value.match(variablePattern)?.length ?? 0;
  let remaining = value.replace(variablePattern, '');
  let macros = 0;
  const leafMacroPattern = /\{\{[^{}]+\}\}/g;
  let matches = remaining.match(leafMacroPattern);
  while (matches !== null) {
    macros += matches.length;
    remaining = remaining.replace(leafMacroPattern, '');
    matches = remaining.match(leafMacroPattern);
  }
  return variables + macros;
}

function formatCheckedAgo(checkedAt: number): string {
  const seconds = Math.max(0, Math.round((Date.now() - checkedAt) / 1000));
  if (seconds < 60) return `checked ${seconds}s ago`;
  const minutes = Math.round(seconds / 60);
  return `checked ${minutes}m ago`;
}

const counts: readonly ChipSelectOption<Count>[] = Array.from(
  { length: MAX_TILE_COUNT },
  (_, index): ChipSelectOption<Count> => {
    // index+1 is bounded 1..MAX_TILE_COUNT; the _countMaxLock in the store
    // guarantees that range is a subset of Count.
    const value = (index + 1) as Count;
    return { value, label: `${value} image${value === 1 ? '' : 's'}` };
  },
);

export interface ComposerProps {
  models: readonly Model[];
  modelById: ReadonlyMap<string, Model>;
  prompt: string;
  modelId: string;
  ratio: Ratio;
  count: Count;
  disabled?: boolean;
  /** Concurrency cap; the indicator turns danger-toned at the cap. */
  inFlightCap?: number;
  promptsEnabled?: boolean;
  error?: string | null;
  modelsPending?: boolean;
  onPromptChange: (prompt: string) => void;
  onModelChange: (modelId: string) => void;
  onRatioChange: (ratio: Ratio) => void;
  /** Present only when the selected model is a video row; drives the chip's visibility. */
  durationFrames?: VideoDurationFrames | undefined;
  onDurationChange: (frames: VideoDurationFrames) => void;
  onCountChange: (count: Count) => void;
  onSubmit: () => void;
  /** Enhance and generate: rewrite the prompt as it stands and generate from the rewrite. */
  onSubmitEnhanced?: () => void;
  onTellStory?: (() => void) | undefined;
  onStopDraining?: () => void;
  onRetryRoll?: (id: string) => void;
  retryingPrepared?: boolean;
  onRetryModels?: () => void;
}

interface DeskInput {
  readonly frontId: string | undefined;
  readonly draft: ComposerDraft;
  readonly blanks: number;
  readonly unlocked: number;
}

export function useComposerController({
  models,
  modelById,
  prompt,
  modelId,
  count,
  disabled = false,
  onModelChange,
  onCountChange,
  onSubmit,
  onSubmitEnhanced = () => undefined,
  retryingPrepared = false,
}: ComposerProps, desk?: DeskInput) {
  const [composerFocused, setComposerFocused] = useState(false);
  // Unsent edits, per field (R24 idle yield): the reader typed in it since
  // the last submit, and it no longer holds what that submit sent.
  const typedRef = useRef({ image: false, motion: false });
  const submittedRef = useRef<{ image: string | null; motion: string | null }>({ image: null, motion: null });
  const [sourceUploading, setSourceUploading] = useState(false);
  const [sourceFailure, setSourceFailure] = useState<{ current: () => boolean } | null>(null);
  const [probingModelId, setProbingModelId] = useState<string | null>(null);
  const modelIntentRef = useRef(0);
  const activeModelIdRef = useRef(modelId);
  const activeFrontIdRef = useRef(desk?.frontId);
  const probePromisesRef = useRef(new Map<string, Promise<readonly Model[]>>());
  const promptPickerOpen = useAtelierStore((state) => state.pickerOpen);
  const openPicker = useAtelierStore((state) => state.openPicker);
  const closePicker = useAtelierStore((state) => state.closePicker);
  const [queueExpanded, setQueueExpanded] = useState(false);
  const queuePanelId = useId();
  const statusId = useId();
  const rollQueue = useAtelierStore((state) => state.draft.rollQueue);
  const resolving = useAtelierStore((state) => state.resolving);
  const resolvingEnhance = useAtelierStore((state) => state.resolvingEnhance);
  const preparing = useAtelierStore((state) => state.preparing);
  const aiFillActive = useAtelierStore((state) => state.aiFillActive);
  const aiFillLabels = useAtelierStore((state) => state.aiFillLabels);
  // Fallback names for the in-flight pill when a frame carried no label; only
  // fetched while a fill is running.
  const { data: textModels } = useQuery({
    ...textModelsOpts(),
    enabled: Object.keys(aiFillActive).length > 0,
    select: (data) => data.models,
  });
  const aiFillLabelById = useMemo(() => {
    const labels = new Map(textModels?.map((model) => [model.id, model.displayName]));
    for (const [modelId, label] of Object.entries(aiFillLabels)) labels.set(modelId, label);
    return labels;
  }, [textModels, aiFillLabels]);
  const draining = useAtelierStore((state) => state.draining);
  // Work is running while tiles load in history (a boolean read of the cache,
  // so a stream's tile events do not re-render the Composer), the roll queue
  // drains or prompts are still being prepared.
  const historyWorkRunning = useHistoryWorkRunning();
  const workRunning = historyWorkRunning || draining || preparing > 0;
  const canStop = draining || retryingPrepared;
  const removeQueuedRoll = useAtelierStore((state) => state.removeQueuedRoll);
  const reorderQueuedRolls = useAtelierStore((state) => state.reorderQueuedRolls);
  const clearRollQueue = useAtelierStore((state) => state.clearRollQueue);
  const refImages = useAtelierStore((state) => (desk?.draft ?? state.draft).refImages);
  const i2vSourceUploadId = useAtelierStore((state) => (desk?.draft ?? state.draft).i2vSourceUploadId);
  const i2vSourcePrompt = useAtelierStore((state) => (desk?.draft ?? state.draft).i2vSourcePrompt);
  const motionPrompt = useAtelierStore((state) => (desk?.draft ?? state.draft).motionPrompt);
  const extendsTileId = useAtelierStore((state) => (desk?.draft ?? state.draft).extendsTileId);
  const extendPrevPrompt = useAtelierStore((state) => (desk?.draft ?? state.draft).extendPrevPrompt);
  const lastImageModelId = useAtelierStore((state) => state.draft.lastImageModelId);
  const removeRefImage = useAtelierStore((state) => state.removeRefImage);
  const setDraft = useAtelierStore((state) => state.setDraft);
  const addToast = useAtelierStore((state) => state.addToast);
  const attachRefImages = useAttachRefImages();
  const deleteUpload = useDeleteUpload();
  const probeMutation = useProbeModel();
  // AI actions stay enabled without a text model; with none configured at
  // all, pressing one opens the note under it instead (decision 3).
  const textModelGate = useTextModelGate();
  const enhanceButtonRef = useRef<HTMLButtonElement | null>(null);
  const tellStoryButtonRef = useRef<HTMLButtonElement | null>(null);
  const [textNote, setTextNote] = useState<{ action: string; anchorRef: RefObject<HTMLButtonElement | null> } | null>(null);
  const gateTextAction = (action: string, anchorRef: RefObject<HTMLButtonElement | null>, run: () => void) => {
    if (textModelGate.availability === 'none') setTextNote({ action, anchorRef });
    else run();
  };
  useLayoutEffect(() => {
    if (activeModelIdRef.current === modelId && activeFrontIdRef.current === desk?.frontId) return;
    activeModelIdRef.current = modelId;
    activeFrontIdRef.current = desk?.frontId;
    // The same model can be displayed on a different picture or on the
    // draft. A probe started there cannot apply the previous picture here.
    modelIntentRef.current += 1;
    setProbingModelId(null);
  }, [modelId, desk?.frontId]);
  useEffect(() => () => {
    modelIntentRef.current += 1;
    probePromisesRef.current.clear();
  }, []);
  const selectedModel = modelById.get(modelId) ?? (desk ? undefined : models[0]);
  // Serving host's live health, driving the chip dot + hover title.
  // Undefined (no availability payload) renders no dot rather than a guess.
  const localHostStatus: 'online' | 'offline' | undefined = selectedModel?.backend === 'local' && selectedModel.availability
    ? (selectedModel.availability.ok ? 'online' : 'offline')
    : undefined;
  const isI2VMode = selectedModel?.supportsI2V === true;
  const isExtendMode = isI2VMode && extendsTileId !== undefined;
  // The model to drop back to when leaving animate mode: the last image model
  // the user was on, falling back to the first available image model. Switching
  // to it is what exits video mode (handleModelChange clears the I2V draft).
  const exitToImageModelId = useMemo(() => {
    // Exclude BOTH video flags: outputsVideo is the canonical marker, but a
    // stale cached model list from before the flag existed only carries
    // supportsI2V — never exit video mode into another video model.
    const isImageModel = (model: Model): boolean =>
      model.outputsVideo !== true && model.supportsI2V !== true;
    const remembered = lastImageModelId ? modelById.get(lastImageModelId) : undefined;
    // An offline row cannot be switched to, so it would strand the user in
    // video mode; prefer an available image model, then any image model.
    if (remembered && isImageModel(remembered) && isModelAvailable(remembered)) return remembered.id;
    let firstImageModelId: string | undefined;
    for (const model of modelById.values()) {
      if (!isImageModel(model)) continue;
      if (isModelAvailable(model)) return model.id;
      // eslint-disable-next-line @typescript-eslint/prefer-nullish-coalescing -- React Compiler 1.0 cannot lower `??=` and would skip memoizing the whole Composer.
      if (firstImageModelId === undefined) firstImageModelId = model.id;
    }
    return remembered && isImageModel(remembered) ? remembered.id : firstImageModelId;
  }, [lastImageModelId, modelById]);
  // Local-pool models share a server-wide cap of 1 tile (single GPU host).
  // Lock the count chip to 1 + visually communicate it so the user doesn't
  // submit a batch of 4 and hit a 429. The pool predicate (not `backend`)
  // is intentional: a mock model with `backend:'local'` is `pool:'shared'`.
  const isLocalPool = selectedModel?.pool === 'local';
  const maxCountPerBatch = isI2VMode
    ? 1
    : Math.min(selectedModel?.maxCountPerBatch ?? MAX_TILE_COUNT, MAX_TILE_COUNT);
  const countLocked = maxCountPerBatch <= 1;
  const visibleCount = Math.min(count, maxCountPerBatch) as Count;
  const maxRefImages = selectedModel?.maxRefImages ?? MAX_REF_IMAGES_FALLBACK;
  const maxRefBytesPerBatch = selectedModel?.maxRefBytesPerBatch;
  const hasRefs = refImages.length > 0;
  const hasUploadingRefs = refImages.some((ref) => ref.status === 'uploading');
  const hasErrorRefs = refImages.some((ref) => ref.status === 'error');
  const requiredReference = !selectedModel?.requiresReferenceImages ? undefined
    : selectedModel.id === 'moss-depth' ? 'Attach a depth map'
      : selectedModel.id === 'moss-color' ? 'Attach a color map first, then an optional depth map'
        : 'Attach a source image for editing';
  const refsUnsupported = hasRefs && selectedModel?.supportsReferenceImages !== true;
  const draftSubmittable = canSubmitDraft({ refImages, i2vSourceUploadId, motionPrompt }, selectedModel);
  const refsOverCap = hasRefs && refImages.length > maxRefImages;
  const missingI2VSource = isI2VMode && !i2vSourceUploadId;
  // The motion prompt is the H3 workflow's only text conditioning, so it is
  // required to animate (and becomes the wire prompt; see toGenerateRequest).
  const missingMotion = isI2VMode && !(motionPrompt?.trim());
  const selectedModelOffline = selectedModel?.availability?.ok === false;
  const promptHasContent = prompt.trim().length > 0;
  // In I2V mode the generic prompt is hidden and ignored by the video workflow —
  // a present source still is what makes the batch submittable (motion prompt is
  // optional). Otherwise the usual prompt-or-queued rule applies.
  const readyRolls = rollQueue.reduce((count, roll) => roll.heldForRetry ? count : count + 1, 0);
  const hasSubmittableInput = isI2VMode ? Boolean(i2vSourceUploadId) : (promptHasContent || readyRolls > 0);
  // "Nothing in the composer" for desktop auto-minimize — mode-aware, since the
  // video draft lives in motionPrompt + the source still, not prompt/refs.
  const composerHasContent = isI2VMode
    ? (motionPrompt ?? '').trim().length > 0 || Boolean(i2vSourceUploadId) || sourceUploading
    : promptHasContent || refImages.length > 0;
  // {{ai-fill}} blanks are capped per prompt (the server hard-rejects more than
  // AI_FILL_MAX_SLOTS with a 400, which would silently drop the prompt at submit).
  // Count them live so we can block + explain before the user fires it. The
  // hidden-prompt I2V mode never fires ai-fill, so leftover tokens can't block it.
  const aiFillCount = desk?.blanks ?? (hasAiFillTokens(prompt) ? parseAiFillTokens(prompt).slots.length : 0);
  const aiFillExceeded = !isI2VMode && aiFillCount > AI_FILL_MAX_SLOTS;
  const warmModelId = requiredReference || selectedModelOffline || (!isI2VMode && (refsUnsupported || refsOverCap))
    ? undefined
    : selectedModel?.id;
  const visionRequired = isI2VMode
    ? Boolean(extendsTileId && extendPrevPrompt && i2vSourceUploadId)
    : hasRefs;
  const warmComposer = (text: string) => {
    if (!warmModelId) return;
    if (!isI2VMode && hasAiFillTokens(text)) warmTextModel(warmModelId, 'ai-fill');
    else warmTextModel(warmModelId, visionRequired ? 'vision' : undefined);
  };
  // An attachment or model change can switch writers without another keystroke.
  useEffect(() => {
    if (composerFocused && visionRequired && warmModelId) warmTextModel(warmModelId, 'vision');
  }, [composerFocused, visionRequired, warmModelId]);
  const targetDisabled = disabled || hasUploadingRefs
    || hasErrorRefs || refsUnsupported || !draftSubmittable || refsOverCap || selectedModelOffline
    || sourceUploading || missingI2VSource || missingMotion;
  const generateDisabled = targetDisabled || !hasSubmittableInput || aiFillExceeded;
  const canSubmitNow = !generateDisabled;
  const totalToFire = readyRolls + (promptHasContent ? 1 : 0);
  const generateBaseLabel = isExtendMode ? 'Extend' : isI2VMode ? 'Animate' : 'Generate';
  const showRollCount = !isI2VMode && readyRolls > 0;
  const modelOptions = useMemo<readonly ChipSelectOption<string>[]>(() => {
    const local = models.filter((model) => model.backend === 'local');
    const cloud = models.filter((model) => model.backend === 'cloud');
    const toOption = (model: Model): ChipSelectOption<string> => {
      const offline = model.availability && !model.availability.ok;
      // Two disabled states, two different hint labels. `Needs your API key`
      // (behind a lock) is BYOK without a configured key — clicking opens the
      // key manager. `Offline` means the server's health probe says the
      // upstream host is unreachable; clicking starts an on-demand probe in
      // handleModelChange below.
      // Local models advertise their host tag (`comfyui`); cloud models
      // keep their free-form locator tag (e.g. `google`). A locator that only
      // repeats the group header word (`cloud` under Cloud) is dropped.
      const group = model.backend === 'local' ? 'Local' : 'Cloud';
      const locator = model.backend === 'local' ? hostLabel(model.tag) : model.tag;
      let hint: string | undefined;
      if (model.requiresKey) hint = 'Needs your API key';
      else if (probingModelId === model.id) hint = 'Checking…';
      else if (offline) hint = 'Offline';
      else if (locator.toLowerCase() !== group.toLowerCase()) hint = locator;
      const baseTitle = `${model.backend}, ${locator}, ${model.latency}`;
      const title = offline && model.availability
        ? `${baseTitle}, host offline (${formatCheckedAgo(model.availability.checkedAt)})`
        : baseTitle;
      return {
        ...((model.mossLayout || model.ideogramLayout) && !model.requiresReferenceImages ? { mossLayout: true } : {}),
        value: model.id,
        label: model.name,
        ...(hint === undefined ? {} : { hint }),
        ...(offline && !model.requiresKey && probingModelId !== model.id ? { hintAction: 'Check again' } : {}),
        ...(model.requiresKey ? { hintIcon: createElement(I.lock) } : {}),
        group,
        title,
        disabled: model.requiresKey !== undefined,
        actionable: model.requiresKey === undefined && offline === true,
        keepOpenOnSelect: model.requiresKey === undefined && offline === true,
      };
    };
    return [
      ...local.map(toOption),
      ...cloud.map(toOption),
      {
        value: BYOK_SENTINEL,
        label: 'Manage API keys…',
        group: '__byok__',
        groupLabel: '',
      },
    ];
  }, [models, probingModelId]);

  // One guard for both fire actions, so Generate and Enhance cannot drift.
  const fire = (run: () => void) => {
    if (retryingPrepared || !selectedModel) return;
    if (selectedModel.requiresKey) {
      useAtelierStore.getState().openByok();
      return;
    }
    if (selectedModel.availability && !selectedModel.availability.ok) {
      addToast(`${selectedModel.name} is offline`, 'error');
      return;
    }
    if (generateDisabled) return;
    typedRef.current = { image: false, motion: false };
    submittedRef.current = { image: prompt, motion: motionPrompt ?? '' };
    run();
  };
  const submit = () => { fire(onSubmit); };
  // Enhance and generate, image mode only. A missing text model opens the
  // note anchored to the pressed button (the dock's or the collapsed bar's).
  // It rewrites the prompt in the Composer and nothing else, so it needs one:
  // rolls waiting in the queue are Generate's to fire.
  const enhanceAvailable = !isI2VMode && !requiredReference;
  const canEnhanceNow = enhanceAvailable && promptHasContent && canSubmitNow && !retryingPrepared;
  const enhanceFrom = (anchorRef: RefObject<HTMLButtonElement | null>) => {
    if (!enhanceAvailable || !promptHasContent) return;
    fire(() => { gateTextAction('Enhance', anchorRef, onSubmitEnhanced); });
  };
  const enhanceWorking = resolvingEnhance > 0 && !canStop;
  const generateWorking = resolving - resolvingEnhance > 0 && !canStop;

  const handleModelChangeAsync = async (next: string) => {
    const intent = modelIntentRef.current + 1;
    modelIntentRef.current = intent;
    const modelIdAtStart = activeModelIdRef.current;
    setProbingModelId(null);
    if (next === BYOK_SENTINEL) {
      useAtelierStore.getState().openByok();
      return;
    }
    const candidate = modelById.get(next);
    if (candidate?.requiresKey) {
      useAtelierStore.getState().openByok();
      return;
    }
    // A pictured model change is a fork. Keep the parked draft's
    // pending upload alive, including while probing an offline choice.
    if (desk?.frontId !== undefined && sourceUploadPending()) {
      addToast('Wait for your source still to finish uploading.', 'soft');
      return;
    }
    // A deliberate model pick is the newest source intent: a tile handoff
    // still in flight must not switch the model or video draft back. That
    // includes picking the displayed fallback over a remembered selection
    // (draft.modelId), which App commits as an explicit choice.
    if (next !== modelIdAtStart || useAtelierStore.getState().draft.modelId !== next) supersedeSourceHandoffs();
    if (candidate?.availability && !candidate.availability.ok) {
      // ChipSelect renders the option with `aria-disabled` + a styles hook,
      // but its click / keyboard-Enter handlers do NOT gate on `disabled`
      // (mirrors the BYOK gate: clicking "Needs your API key" opens the BYOK pane
      // by design). The actual gate lives here and turns the click into an
      // immediate health re-check before deciding whether to select.
      setProbingModelId(candidate.id);
      let probePromise = probePromisesRef.current.get(candidate.id);
      if (probePromise === undefined) {
        addToast(`Re-checking ${candidate.name}…`, 'soft');
        probePromise = probeMutation.mutateAsync(candidate.id);
        probePromisesRef.current.set(candidate.id, probePromise);
        const ownedPromise = probePromise;
        void ownedPromise.then(
          () => {
            if (probePromisesRef.current.get(candidate.id) === ownedPromise) {
              probePromisesRef.current.delete(candidate.id);
            }
          },
          () => {
            if (probePromisesRef.current.get(candidate.id) === ownedPromise) {
              probePromisesRef.current.delete(candidate.id);
            }
          },
        );
      }
      // Settled as a value rather than try/catch/finally: React Compiler
      // cannot yet lower a `finally` clause and would skip memoizing the
      // whole Composer.
      const settled = await probePromise.then(
        (refreshedModels) => ({ ok: true as const, refreshedModels }),
        (error: unknown) => ({ ok: false as const, error }),
      );
      if (modelIntentRef.current !== intent || activeModelIdRef.current !== modelIdAtStart) return;
      setProbingModelId(null);
      if (!settled.ok) {
        const reason = describeError(settled.error, 'request failed');
        addToast(`Couldn't re-check ${candidate.name} — ${reason}`, 'error');
        return;
      }
      const refreshed = settled.refreshedModels.find((model) => model.id === candidate.id);
      if (!refreshed || refreshed.availability?.ok === false) {
        addToast(`${candidate.name} is offline`, 'error');
        return;
      }
      onModelChange(next);
      return;
    }
    // onModelChange owns the draft patch, including video-state cleanup.
    onModelChange(next);
  };

  const handleModelChange = (next: string): void => {
    void handleModelChangeAsync(next);
  };

  const handleKeyDown = (event: React.KeyboardEvent<HTMLTextAreaElement>) => {
    if ((event.metaKey || event.ctrlKey) && event.key === 'Enter' && !isImeComposing(event)) {
      event.preventDefault();
      // Shift adds Enhance: rewrite and generate. Without it, plain Generate.
      if (event.shiftKey) enhanceFrom(enhanceButtonRef);
      else submit();
    }
  };

  const enqueueFiles = (files: readonly File[]) => {
    attachRefImages(files, { mode: 'append', capacity: maxRefImages, maxRefBytesPerBatch }).catch(() => undefined);
  };

  const uploadSourceStill = async (files: readonly File[]) => {
    const file = files[0];
    if (!file || sourceUploading) return;
    // Keep any existing source visible while the replacement uploads (a spinner
    // overlays the thumb); only swap the id once the new upload resolves, so a
    // failed replace leaves the prior still intact.
    setSourceFailure(null);
    setSourceUploading(true);
    // A manual source supersedes any tile handoff still in flight, and a tile
    // handoff started during this upload supersedes it in turn.
    const { isCurrent, finish } = beginSourceUpload();
    const upload = await uploadRefImage(file).catch(() => null);
    finish();
    setSourceUploading(false);
    if (!isCurrent()) return;
    if (upload === null) {
      if (desk) setSourceFailure({ current: isCurrent });
      addToast('Source still upload failed', 'error');
      return;
    }
    // A manually-uploaded still has no known generation prompt — clear any
    // i2vSourcePrompt carried over from a prior Animate so the motion enhancer
    // never anchors this still to a different subject's prompt.
    setDraft({
      i2vSourceUploadId: upload.id,
      i2vSourcePrompt: undefined,
      extendsTileId: undefined,
      extendPrevPrompt: undefined,
    });
  };

  const clearSourceStill = () => {
    if (sourceUploading) return;
    supersedeSourceHandoffs();
    setDraft({
      i2vSourceUploadId: undefined,
      i2vSourcePrompt: undefined,
      extendsTileId: undefined,
      extendPrevPrompt: undefined,
    });
  };

  const countOptions = counts.map((option) => (
    option.value > maxCountPerBatch
      ? { ...option, disabled: true, hint: `Max ${String(maxCountPerBatch)}` }
      : option
  ));

  const handleCountChange = (next: Count) => {
    if (next > maxCountPerBatch) {
      addToast(`This model can start at most ${String(maxCountPerBatch)} image${maxCountPerBatch === 1 ? '' : 's'} per batch`, 'soft');
      return;
    }
    onCountChange(next);
  };

  const removeRef = (ref: RefImageDraft) => {
    if (ref.status === 'uploading') return;
    if (!ref.serverId || ref.fromBatch) {
      removeRefImage(ref.clientId);
      return;
    }
    deleteUpload.mutate(ref.serverId, {
      onSuccess: (result) => {
        if (!result.referenced) removeRefImage(ref.clientId);
      },
    });
  };

  // Clear is gated while an upload is in flight (matching removeRef's guard):
  // an uploading ref has no serverId yet, so the deferred teardown could not
  // delete the server artifact, and an Undo would restore a chip stuck in
  // 'uploading' forever (its success event fired against the cleared draft).
  const canClear = (prompt.length > 0 || hasRefs || Boolean(i2vSourceUploadId) || Boolean(motionPrompt)) && !hasUploadingRefs && !sourceUploading;
  const clearAll = () => {
    if (!canClear) return;
    // Mirror the roll-queue clear: snapshot + Undo toast. Destructive teardown
    // (server upload deletes, blob-preview revocation) rides the toast's
    // onDismiss — NOT a parallel wall-clock timer — so pause-on-hover/focus
    // (WCAG) defers teardown along with the Undo affordance and a restore
    // always gets live previews and valid serverIds.
    const snapshot = { prompt, roll: useAtelierStore.getState().draft.roll, refImages, i2vSourceUploadId, i2vSourcePrompt, motionPrompt, extendsTileId, extendPrevPrompt };
    const releaseUndoHold = holdUploadsForUndo([
      ...refImages.flatMap((ref) => (ref.serverId ? [ref.serverId] : [])),
      ...(i2vSourceUploadId ? [i2vSourceUploadId] : []),
    ]);
    let undone = false;
    supersedeSourceHandoffs();
    setDraft({
      prompt: '', roll: undefined,
      refImages: [],
      i2vSourceUploadId: undefined,
      i2vSourcePrompt: undefined,
      motionPrompt: undefined,
      extendsTileId: undefined,
      extendPrevPrompt: undefined,
    });
    addToast('Composer cleared', 'soft', 5000, {
      label: 'Undo',
      onClick: () => {
        undone = true;
        releaseUndoHold();
        supersedeSourceHandoffs();
        setDraft({
          prompt: snapshot.prompt,
          roll: snapshot.roll,
          refImages: snapshot.refImages,
          i2vSourceUploadId: snapshot.i2vSourceUploadId,
          i2vSourcePrompt: snapshot.i2vSourcePrompt,
          motionPrompt: snapshot.motionPrompt,
          extendsTileId: snapshot.extendsTileId,
          extendPrevPrompt: snapshot.extendPrevPrompt,
        });
      },
    }, () => {
      releaseUndoHold();
      if (undone) return;
      for (const ref of snapshot.refImages) {
        if (ref.previewUrl.startsWith('blob:')) URL.revokeObjectURL(ref.previewUrl);
        if (ref.serverId && !ref.fromBatch) deleteUpload.mutate(ref.serverId);
      }
    });
  };

  let statusMessage = '';
  let statusTone: 'danger' | 'info' = 'info';
  if (disabled) {
    statusMessage = 'Generation unavailable';
    statusTone = 'danger';
  } else if (resolvingEnhance > 0) {
    statusMessage = resolvingEnhance === 1 ? 'Enhancing prompt' : `Enhancing ${String(resolvingEnhance)} prompts`;
  } else if (selectedModelOffline) {
    statusMessage = `${selectedModel.name} is offline`;
    statusTone = 'danger';
  } else if (requiredReference && !hasRefs) {
    statusMessage = requiredReference;
    statusTone = 'info';
  } else if (!hasSubmittableInput) {
    statusMessage = isI2VMode ? 'Add source still' : 'Write a prompt or queue a roll';
    statusTone = 'info';
  } else if (hasUploadingRefs) {
    statusMessage = 'Uploading references';
  } else if (refsUnsupported) {
    statusMessage = 'Model does not accept refs';
    statusTone = 'danger';
  } else if (refsOverCap) {
    statusMessage = `This model accepts at most ${maxRefImages} ${maxRefImages === 1 ? 'ref' : 'refs'}`;
    statusTone = 'danger';
  } else if (hasErrorRefs) {
    statusMessage = 'Remove failed refs';
    statusTone = 'danger';
  } else if (aiFillExceeded) {
    statusMessage = `${aiFillCount} AI fills, up to ${AI_FILL_MAX_SLOTS} allowed`;
    statusTone = 'danger';
  } else if (!isI2VMode && aiFillCount > 0 && textModelGate.availability === 'none') {
    statusMessage = 'AI fills need a text model';
  } else if (missingI2VSource) {
    statusMessage = 'Add source still';
    statusTone = 'info';
  } else if (sourceUploading) {
    statusMessage = 'Uploading source still';
    statusTone = 'info';
  } else if (missingMotion) {
    statusMessage = 'Describe the motion to animate';
    statusTone = 'info';
  } else if (isExtendMode) {
    statusMessage = `Sequence handoff ready, ${I2V_ESTIMATED_LABEL} render`;
    statusTone = 'info';
  } else if (countLocked) {
    statusMessage = isI2VMode ? `One clip, ${I2V_ESTIMATED_LABEL} render` : (isLocalPool ? 'One tile at a time' : 'One image per batch');
    statusTone = 'info';
  } else if (maxCountPerBatch < MAX_TILE_COUNT) {
    statusMessage = `Up to ${String(maxCountPerBatch)} images per batch`;
    statusTone = 'info';
  }
  const liveTokenCount = isI2VMode ? 0 : desk?.unlocked ?? countLiveTokens(prompt);
  if (liveTokenCount > 0) {
    const liveTokenHint = desk
      ? liveTokenCount === 1 ? 'One word can vary after Generate' : String(liveTokenCount) + ' words can vary after Generate'
      : `${String(liveTokenCount)} live token${liveTokenCount === 1 ? '' : 's'}, re-rolled at Generate`;
    statusMessage = statusMessage ? `${statusMessage}, ${liveTokenHint}` : liveTokenHint;
  }
  const dangerTint = statusMessage !== '' && statusTone === 'danger';

  return {
    composerFocused, setComposerFocused, typedRef, submittedRef, sourceUploading, promptPickerOpen,
    openPicker, closePicker, queueExpanded, setQueueExpanded, queuePanelId, statusId, rollQueue, resolving,
    preparing, aiFillActive, aiFillLabelById, draining, workRunning, canStop, removeQueuedRoll,
    reorderQueuedRolls, clearRollQueue, refImages, i2vSourceUploadId, motionPrompt, setDraft,
    addToast, textModelGate, enhanceButtonRef, tellStoryButtonRef, textNote, setTextNote,
    gateTextAction, selectedModel, localHostStatus, isI2VMode, isExtendMode, exitToImageModelId,
    isLocalPool, countLocked, visibleCount, maxRefImages, hasUploadingRefs, hasErrorRefs,
    requiredReference, refsUnsupported, refsOverCap, selectedModelOffline, promptHasContent,
    composerHasContent, warmComposer, targetDisabled, generateDisabled, canSubmitNow, totalToFire,
    generateBaseLabel, showRollCount, modelOptions, submit, enhanceAvailable, canEnhanceNow,
    enhanceFrom, enhanceWorking, generateWorking, handleModelChange, handleKeyDown, enqueueFiles,
    uploadSourceStill, clearSourceStill, sourceFailed: sourceFailure?.current() === true, countOptions, handleCountChange, removeRef, canClear,
    clearAll, statusMessage, statusTone, dangerTint, probingModelId, aiFillCount, maxCountPerBatch,
    historyWorkRunning,
  };
}

export type ComposerController = ReturnType<typeof useComposerController>;
