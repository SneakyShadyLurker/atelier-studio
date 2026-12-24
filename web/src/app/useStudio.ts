import { isVideoMime } from '@atelier/shared';
import type { ArchivedTile, Batch, Collection, DoneTile, GenerateRequest, Ratio, Tile, VideoDurationFrames } from '@atelier/shared';
import { resolveDuration } from '../lib/durations';
import { useCallback, useDeferredValue, useEffect, useMemo, useRef, useState } from 'react';
import { flushSync } from 'react-dom';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { useShallow } from 'zustand/react/shallow';
import { HISTORY_WRITE_MUTATION_KEY } from '../hooks/historyWrites';
import { invalidateLibrary } from '../hooks/invalidateLibrary';
import { resolveActiveBatchId } from '../lib/burstFollow';
import { describeError } from '../lib/errorCopy';
import { composerPrefsFromDraft, saveComposerPrefs } from '../lib/composerPrefs';
import { resolveEffectiveModel } from '../lib/effectiveModel';
import { buildHistoricalRequest, isRetiredHistoricalModel, RETIRED_MODEL_TOAST, type HistoricalReplay } from '../lib/historicalGeneration';
import { findI2VModel } from '../lib/i2v';
import { openLibrary, returnFromLibrary } from '../zoetrope/library/navigation';
import { modelSelectionPatch, promptPickerAvailable, VIDEO_DRAFT_RESET } from '../lib/modelSelection';
import { nextSeed } from '../lib/seed';
import { isFeedView, shouldShowComposer } from '../lib/viewChrome';
import { viewNavDirection, type ViewNavDirection } from '../lib/viewNav';
import type { CanvasHandle } from '../components/Canvas';
import type { StoryDialogSource } from '../components/StoryDialog';
import { usePromptLibrary } from '../hooks/usePromptLibrary';
import { useTextModelsEntry } from '../hooks/useTextModelsAccess';
import { useArchiveQuery } from '../hooks/useArchiveQuery';
import { useClearAll, type ClearTarget } from '../hooks/useClearAll';
import { useCollections } from '../hooks/useCollections';
import { useDeleteBatch } from '../hooks/useDeleteBatch';
import { useDeleteTile } from '../hooks/useDeleteTile';
import { useDownload } from '../hooks/useDownload';
import { useDownloadSequenceMaster } from '../hooks/useDownloadSequenceMaster';
import { useDiscardSequenceTail } from '../hooks/useDiscardSequenceTail';
import { useGenerate } from '../hooks/useGenerate';
import { useHistory } from '../hooks/useHistory';
import { useIsPhone } from '../hooks/useIsPhone';
import { useKeyboard } from '../hooks/useKeyboard';
import { useInputModality } from '../hooks/useInputModality';
import { useTooltipDismiss } from '../hooks/useTooltipDismiss';
import { useModels } from '../hooks/useModels';
import { useAnimateFromTile, useUploadTileSource } from '../hooks/useAnimateFromTile';
import { useCancel } from '../hooks/useCancel';
import { useExtendFromTile } from '../hooks/useExtendFromTile';
import { useEditFromTile } from '../hooks/useEditFromTile';
import { useCharacterCardFromTile } from '../hooks/useCharacterCardFromTile';
import { useEphemera } from '../hooks/useEphemera';
import { usePermanentDelete } from '../hooks/usePermanentDelete';
import { usePurgeArchive } from '../hooks/usePurgeArchive';
import { useRollQueueSubmit } from '../hooks/useRollQueueSubmit';
import { useRestore } from '../hooks/useRestore';
import { useSidebarFocusChoreography } from '../hooks/useSidebarFocusChoreography';
import { useFocusTrap } from '../hooks/useFocusTrap';
import { useSidebarCollapsed } from '../hooks/useSidebarCollapsed';
import { ReaderHandoff } from '../lib/readerPosition';
import { readUi, saveUi } from '../lib/uiChoice';
import { useTheme } from '../hooks/useTheme';
import { replaceUrlState, useUrlState } from '../store/urlState';
import { historyKeys } from '../api/history';
import { collectionKeys } from '../api/collections';
import { createHandoffFrame, sequenceMasterUrl } from '../api/sequences';
import { cancelStory as cancelStoryRequest } from '../api/stories';
import { formatSequenceDuration } from '../lib/videoSequences';
import { APP_VIEW_UNSORTED, useAtelierStore, type AppView, type Count } from '../store/atelier';

// Stable empty fallback so Canvas's `collections` prop keeps a constant
// reference while the query has no data — a fresh `[]` each render would
// defeat memo(Canvas).
export const EMPTY_COLLECTIONS: readonly Collection[] = [];

function buildArchiveLightboxBatch(
  tile: ArchivedTile,
  archiveItems: readonly ArchivedTile[],
  strip: boolean,
): Batch {
  const siblings = archiveItems.filter((item) => item.batchId === tile.batchId);
  // Match the strip's direction between events, preserving tile order within each.
  if (strip) siblings.sort((a, b) => a.archivedAt - b.archivedAt);
  const tiles = siblings
    .map((item) => ({
      id: item.id,
      seed: item.seed,
      status: 'done' as const,
      url: item.url,
      ...(item.thumbUrl ? { thumbUrl: item.thumbUrl } : {}),
      ext: item.ext,
      mime: item.mime,
      completedAt: item.completedAt,
      ...(item.refImageIds && item.refImageIds.length > 0 ? { refImageIds: item.refImageIds } : {}),
    }));
  return {
    id: tile.batchId,
    prompt: tile.prompt,
    ratio: tile.ratio,
    modelId: 'archive',
    modelLabel: tile.modelLabel,
    createdAt: tile.archivedAt,
    collectionId: null,
    pinned: false,
    status: 'done',
    tiles,
  };
}

async function prepareStorySource(
  batch: Batch,
  tile: DoneTile,
  signal: AbortSignal,
  uploadTileSource: (tile: DoneTile) => Promise<string>,
): Promise<StoryDialogSource> {
  if (isVideoMime(tile.mime)) {
    const handoff = await createHandoffFrame(tile.id, signal);
    return { mode: 'extend', sourceUploadId: handoff.uploadId, extendsTileId: tile.id, ratio: batch.ratio };
  }
  const sourceUploadId = await uploadTileSource(tile);
  return { mode: 'i2v', sourceUploadId, sourcePrompt: batch.prompt, ratio: batch.ratio };
}

// Debounces live store.q through an external subscription so typing in Sidebar
// search never re-renders AppContent on every keystroke.
function useDebouncedStoreQ(delayMs: number) {
  const [debounced, setDebounced] = useState(() => useAtelierStore.getState().q);
  useEffect(() => {
    let cancelled = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const sync = (next: string) => {
      if (timer !== undefined) clearTimeout(timer);
      timer = setTimeout(() => {
        timer = undefined;
        setDebounced(next);
      }, delayMs);
    };
    let last = useAtelierStore.getState().q;
    // Reconcile any store.q hydrated between initial render and this effect
    // (e.g. a direct `/?q=...` link applied by useUrlState's layout effect)
    // without waiting for a subsequent keystroke.
    queueMicrotask(() => {
      if (!cancelled) setDebounced((current) => (current === last ? current : last));
    });
    const unsubscribe = useAtelierStore.subscribe((state) => {
      if (state.q === last) return;
      last = state.q;
      sync(last);
    });
    return () => {
      cancelled = true;
      unsubscribe();
      if (timer !== undefined) clearTimeout(timer);
    };
  }, [delayMs]);
  const searchNow = useCallback(() => { setDebounced(useAtelierStore.getState().q); }, []);
  return [debounced, searchNow] as const;
}

export function useStudio() {
  const queryClient = useQueryClient();
  const sidebarRef = useRef<HTMLElement | null>(null);
  const hamburgerRef = useRef<HTMLButtonElement | null>(null);
  const promptLibrary = usePromptLibrary();
  const promptsEnabled = promptLibrary.enabled;
  const textModelsEnabled = useTextModelsEntry();
  const [ui, setUi] = useState(() => readUi());
  const [reader] = useState(() => new ReaderHandoff());
  useUrlState(promptLibrary.gated, ui === 'zoetrope', reader);
  // Only subscribe to the low-churn Composer settings AppContent actually
  // derives from. Typing prompt / motionPrompt / storyOutline / brainstormBrief
  // or editing refImages / rollQueue never re-renders AppContent.
  const draftSettings = useAtelierStore(useShallow((state) => ({
    modelId: state.draft.modelId,
    ratio: state.draft.ratio,
    count: state.draft.count,
    durationFrames: state.draft.durationFrames,
    lastImageModelId: state.draft.lastImageModelId,
    i2vSourceUploadId: state.draft.i2vSourceUploadId,
    i2vSourcePrompt: state.draft.i2vSourcePrompt,
    extendsTileId: state.draft.extendsTileId,
  })));
  const activeBatchId = useAtelierStore((state) => state.activeBatchId);
  const lightbox = useAtelierStore((state) => state.lightbox);
  const requestedView = useAtelierStore((state) => state.view);
  // The store and URL own navigation. React defers only its rendering snapshot;
  // startTransition cannot make an external-store mutation nonblocking.
  const view = useDeferredValue(requestedView);
  const isViewPending = view !== requestedView;
  // The deferred swap is a Transition, so ClassicShell's keyed stage
  // animates it. addTransitionType cannot reach a deferred value,
  // so the direction comes from the previous rendered stage, adjusted during
  // render (refs are off-limits there).
  const stageKey = view.kind === 'collection' ? `collection:${view.id}` : view.kind;
  const [stageNav, setStageNav] = useState<{ key: string; kind: AppView['kind']; direction: ViewNavDirection }>(
    () => ({ key: stageKey, kind: view.kind, direction: 'lateral' }),
  );
  if (stageNav.key !== stageKey) {
    setStageNav({ key: stageKey, kind: view.kind, direction: viewNavDirection(stageNav.kind, view.kind) });
  }
  const sidebarOpen = useAtelierStore((state) => state.sidebarOpen);
  const composerExpanded = useAtelierStore((state) => state.composerExpanded);
  const setDraft = useAtelierStore((state) => state.setDraft);
  const setActiveBatchId = useAtelierStore((state) => state.setActiveBatchId);
  const setView = useAtelierStore((state) => state.setView);
  const setSidebarOpen = useAtelierStore((state) => state.setSidebarOpen);
  const setComposerExpanded = useAtelierStore((state) => state.setComposerExpanded);
  const toggleSidebar = useAtelierStore((state) => state.toggleSidebar);
  const openLightbox = useAtelierStore((state) => state.openLightbox);
  const openMasterLightbox = useAtelierStore((state) => state.openMasterLightbox);
  const closeLightbox = useAtelierStore((state) => state.closeLightbox);
  const addToast = useAtelierStore((state) => state.addToast);
  const openSaveTemplate = useAtelierStore((state) => state.openSaveTemplate);
  const reopenBatchInPicker = useAtelierStore((state) => state.reopenBatchInPicker);
  const byokOpen = useAtelierStore((state) => state.byokOpen);
  const followAnchorId = useAtelierStore((state) => state.followAnchorId);
  const clearFollowAnchor = useAtelierStore((state) => state.clearFollowAnchor);
  const [confirmOpen, setConfirmOpen] = useState(false);
  const [clearTarget, setClearTarget] = useState<ClearTarget | null>(null);
  const clearConfirmOpen = clearTarget !== null;
  const [lightboxPermanentDeleteTileId, setLightboxPermanentDeleteTileId] = useState<string | null>(null);
  const [discardTailBatch, setDiscardTailBatch] = useState<Batch | null>(null);
  const [storySource, setStorySource] = useState<StoryDialogSource | null>(null);
  const [cardTile, setCardTile] = useState<DoneTile | null>(null);
  const [composerResetKey, setComposerResetKey] = useState(0);
  const [canvasResetKey, setCanvasResetKey] = useState(0);

  const modelsQuery = useModels();
  const models = useMemo(() => modelsQuery.data ?? [], [modelsQuery.data]);
  const modelById = useMemo(() => new Map(models.map((model) => [model.id, model])), [models]);
  // Trailing-edge debounce of store `q` feeding the history infinite query +
  // Canvas reconcile without subscribing AppContent to every search keystroke.
  const [debouncedQ, searchNow] = useDebouncedStoreQ(250);
  const historyQuery = useHistory(view, debouncedQ, ui === 'zoetrope');
  const archiveScope = view.kind === 'archive' ? view.scope : undefined;
  const archiveQuery = useArchiveQuery(archiveScope, view.kind === 'archive');
  const collectionsQuery = useCollections();

  // Stable load-more handlers shared across InfiniteStatus mounts.
  // `fetchNextPage` is bound on the observer, so the callbacks keep their
  // identity across (SSE-driven) parent renders. `cancelRefetch: false` reuses
  // any running fetch instead of cancelling it, which covers both same-frame
  // double-fires from sibling observers (Sidebar+Canvas share the same
  // historyQuery on desktop) and background refetches after mutations.
  const fetchNextHistory = historyQuery.fetchNextPage;
  const fetchNextArchive = archiveQuery.fetchNextPage;
  const onHistoryLoadMore = useCallback(() => {
    void fetchNextHistory({ cancelRefetch: false });
  }, [fetchNextHistory]);
  const onArchiveLoadMore = useCallback(() => {
    void fetchNextArchive({ cancelRefetch: false });
  }, [fetchNextArchive]);
  const generate = useGenerate(modelById);
  const stripExtension = useExtendFromTile('strip');
  const editFromTile = useEditFromTile();
  const animateFromTile = useAnimateFromTile();
  const uploadTileSource = useUploadTileSource();
  const storyPrepRef = useRef<AbortController | null>(null);
  useEffect(() => () => {
    storyPrepRef.current?.abort(new DOMException('app unmounted', 'AbortError'));
  }, []);
  const handleEditTile = useCallback(
    (batch: Batch, tile: DoneTile) => {
      const model = modelById.get(batch.modelId);
      return model
        ? editFromTile(tile, model, { focusPrompt: true, ratio: batch.ratio })
        : Promise.resolve(false);
    },
    [editFromTile, modelById],
  );
  // Ephemera character cards: the action exists only while the probe says the
  // integration is on for this user; the store owns the per-tile pending set.
  // The action opens the optional steering dialog; its submit starts the card.
  const ephemera = useEphemera();
  const createCardFromTile = useCharacterCardFromTile();
  const handleCreateCardTile = useCallback(
    (_batch: Batch, tile: DoneTile) => {
      setCardTile(tile);
      return Promise.resolve(true);
    },
    [],
  );
  // The single image→video model (if any) backs the grid + lightbox Animate
  // action. Bound once here so the handler threaded through Canvas stays
  // referentially stable for BatchView's memoized row.
  const i2vModel = useMemo(() => findI2VModel(models), [models]);
  const handleAnimateTile = useCallback(
    (batch: Batch, tile: DoneTile) =>
      i2vModel
        ? animateFromTile(tile, i2vModel, { focusMotion: true, sourcePrompt: batch.prompt, ratio: batch.ratio })
        : Promise.resolve(false),
    [animateFromTile, i2vModel],
  );
  const handleTellStoryTile = useCallback(async (
    batch: Batch,
    tile: DoneTile,
    fromViewer = false,
  ): Promise<boolean> => {
    if (storyPrepRef.current !== null) return false;
    const opener = fromViewer ? useAtelierStore.getState().lightbox : null;
    if (fromViewer && (opener?.tileId !== tile.id || opener.batchId !== batch.id)) return false;
    const controller = new AbortController();
    storyPrepRef.current = controller;
    // Settled as a value rather than try/finally: React Compiler cannot yet
    // lower a `finally` clause and would skip memoizing the whole app root.
    const source = await prepareStorySource(batch, tile, controller.signal, uploadTileSource).then(
      (value) => ({ ok: true as const, value }),
      (error: unknown) => ({ ok: false as const, error }),
    );
    if (storyPrepRef.current === controller) storyPrepRef.current = null;
    // A copy can outlive the picture. Stepping, closing or reopening the
    // viewer replaces the selection object, even on a return to the same id.
    if (controller.signal.aborted || (opener && useAtelierStore.getState().lightbox !== opener)) return false;
    if (!source.ok) {
      addToast(describeError(source.error, "Couldn't prepare the story source."), 'error');
      return false;
    }
    // Give the viewer its own close commit. Its opener must be reachable
    // before the story dialog captures focus and makes the main view inert.
    if (opener) flushSync(() => { closeLightbox(); });
    setStorySource(source.value);
    return true;
  }, [addToast, closeLightbox, uploadTileSource]);
  const clearAll = useClearAll();
  const { cancelBatch: cancelBatchForStory } = useCancel({ activeView: view, q: debouncedQ });
  const cancelStoryMutate = useMutation({
    mutationKey: HISTORY_WRITE_MUTATION_KEY,
    mutationFn: async (storyId: string) => {
      const result = await cancelStoryRequest(storyId);
      if (result.inflightBatchId !== null) await cancelBatchForStory(result.inflightBatchId);
    },
    onSuccess: () => { addToast('Story canceled'); },
    onError: (error) => { addToast(describeError(error, "Couldn't cancel the story."), 'error'); },
    onSettled: () => invalidateLibrary(queryClient),
  }).mutate;
  const canvasHandleRef = useRef<CanvasHandle>(null);
  const focusRestored = useCallback((ids: readonly string[]) => canvasHandleRef.current?.focusRestored?.(ids) ?? false, []);
  const deleteBatch = useDeleteBatch({ activeView: view, q: debouncedQ }, focusRestored);
  const deleteTile = useDeleteTile({ activeView: view, q: debouncedQ }, focusRestored);
  const discardTailMutate = useDiscardSequenceTail().mutate;
  const restore = useRestore();
  const downloadMasterMutate = useDownloadSequenceMaster().mutate;
  const permanentDelete = usePermanentDelete();
  const purgeArchive = usePurgeArchive();
  const download = useDownload();
  const { theme, toggle: toggleTheme, room, setRoom, setPictureTone } = useTheme(ui);
  const { collapsed: sidebarCollapsed, toggle: toggleSidebarCollapsed } = useSidebarCollapsed();
  const isPhone = useIsPhone();
  const archiveViewActive = view.kind === 'archive';
  useEffect(() => {
    if (!archiveViewActive) return;
    void queryClient.invalidateQueries({ queryKey: collectionKeys.list() });
  }, [archiveViewActive, queryClient]);
  const batches = historyQuery.batches;
  // Sidebar badge shows GLOBAL archive count regardless of the current archive
  // scope (the user expects the chip to denote total archive size, not the
  // filtered slice). archiveQuery.total is scope-filtered and powers the
  // Archive view header.
  const archivedCount = collectionsQuery.data?.summary.archivedTotalCount ?? 0;
  // Empty-archive purge is server-side unscoped (DELETE /archive wipes every
  // row, not the current view's scope), so the confirmation count must be the
  // global total — never archiveQuery.total, which is scope-filtered.
  const emptyArchiveCount = archivedCount;
  const effectiveSidebarOpen = isPhone && sidebarOpen;
  useSidebarFocusChoreography({ effectiveSidebarOpen, sidebarCollapsed, isPhone });
  useFocusTrap(sidebarRef, {
    active: effectiveSidebarOpen,
    returnFocusTo: hamburgerRef,
    autoFocus: false,
  });

  const effectiveModel = useMemo(
    () => resolveEffectiveModel(models, draftSettings.modelId),
    [models, draftSettings.modelId],
  );
  const effectiveModelId = effectiveModel?.id ?? '';
  const draftModelId = draftSettings.modelId;
  // Remember the composer settings across reloads. The raw selection, not the
  // effective fallback, so an offline host's model is still restored once it
  // returns; the model's metadata keeps image-to-video rows out of storage.
  const selectedIsI2V = modelById.get(draftSettings.modelId)?.supportsI2V === true;
  useEffect(() => {
    saveComposerPrefs(composerPrefsFromDraft(
      { modelId: draftSettings.modelId, ratio: draftSettings.ratio, count: draftSettings.count, durationFrames: draftSettings.durationFrames, lastImageModelId: draftSettings.lastImageModelId },
      selectedIsI2V,
    ));
  }, [draftSettings.modelId, draftSettings.ratio, draftSettings.count, draftSettings.durationFrames, draftSettings.lastImageModelId, selectedIsI2V]);
  // A boolean, not the model object, so availability polls don't churn the
  // memoized batch-action handler.
  const pickerAvailable = promptPickerAvailable(promptsEnabled, effectiveModel);
  const effectiveRatio: Ratio = draftSettings.ratio !== null && effectiveModel?.supportedRatios.includes(draftSettings.ratio) ? draftSettings.ratio : effectiveModel?.defaultRatio ?? effectiveModel?.supportedRatios[0] ?? '1:1';
  const effectiveStoryRatio: Ratio = draftSettings.ratio !== null && effectiveModel?.supportedRatios.includes(draftSettings.ratio)
    ? draftSettings.ratio
    : effectiveModel?.supportedRatios[0] ?? '1:1';
  // Undefined on image models — the chip is hidden and no duration is sent.
  const supportedDurations = effectiveModel?.supportedDurations;
  const effectiveDuration = supportedDurations === undefined
    ? undefined
    : resolveDuration(supportedDurations, draftSettings.durationFrames ?? undefined, effectiveModel?.defaultDuration);
  // Single source of truth for the highlighted batch in the sidebar rail:
  // while a burst is being followed this resolves to the burst anchor (the
  // newest batch of the burst). A manual selection clears the follow anchor
  // (see selectBatch) and pins the highlight to the chosen batch.
  const effectiveActiveBatchId = useMemo(
    () => resolveActiveBatchId(batches, followAnchorId, activeBatchId),
    [batches, followAnchorId, activeBatchId],
  );
  const switching = useRef(false);
  const switchUi = useCallback(() => {
    const next = ui === 'classic' ? 'zoetrope' : 'classic';
    const saved = saveUi(next);
    if (!saved) {
      addToast('Couldn’t save your choice. Using the old look.', 'error');
      if (ui === 'classic') return;
    }
    // A shell that failed to load never mounted a reader. Keep the
    // unconsumed handoff for the trip back to the original shell.
    const handle = canvasHandleRef.current;
    useAtelierStore.getState().followSubmissions(false);
    if (handle) {
      const position = handle.readPosition();
      const state = useAtelierStore.getState();
      if (position) reader.save(position);
      else reader.saveEnd(state.view, state.q);
    }
    if (next === 'classic') {
      const state = useAtelierStore.getState();
      if (state.view.kind === 'collections') replaceUrlState(APP_VIEW_UNSORTED, '');
      else if (state.lineup) replaceUrlState(state.view, state.q);
    }
    switching.current = true;
    setSidebarOpen(false);
    setUi(next);
  }, [ui, reader, addToast, setSidebarOpen]);
  const focusSwitch = useCallback((button: HTMLButtonElement | null) => {
    if (!button || !switching.current) return;
    switching.current = false;
    queueMicrotask(() => {
      const target = button.closest('[inert]') ? hamburgerRef.current : button;
      target?.focus({ preventScroll: true });
    });
  }, []);

  const generateFn = generate.generate;
  // Put the feed on the scope the generation stream writes into (useGenerate
  // pins its cache writes to historyKeys.list(), the default Unsorted scope) so
  // the user lands where the new batch appears. Callers own the "is this still
  // what the user wants?" decision and must invoke it from the gesture itself —
  // never from an async fire callback. A queued burst fires over many seconds,
  // and re-pinning per fire yanked the user out of whatever view they had
  // navigated to since (the Prompt Library, a collection, a search).
  const pinGenerationScope = useCallback(() => {
    const state = useAtelierStore.getState();
    if (state.view.kind !== 'unsorted') state.setView(APP_VIEW_UNSORTED);
    if (state.q !== '') state.setQ('');
  }, []);
  // `mutateAsync` rejects when mutationFn throws (NeedsKeyError, server-side
  // 429/4xx wrapped in ApiError, etc.) and the rejection is "unhandled"
  // unless the caller catches. The hook's onError is the canonical failure
  // path — these catches just keep unhandledrejection events out of the
  // console.
  const fireGenerate = useCallback((request: GenerateRequest) => {
    generateFn(request).catch(() => { /* handled in onError */ });
  }, [generateFn]);

  const { submitDraft: sendDraft, submitEnhanced: sendEnhanced, submitSentence: sendSentence, resumeQueue: resume, submitPrepared, stopDraining, retryingPrepared } = useRollQueueSubmit({
    effectiveModel,
    effectiveRatio,
    effectiveDuration,
    generate: generateFn,
    fireGenerate,
    addToast,
    setComposerExpanded,
    library: promptLibrary.data,
    // Entitled user whose /api/prompts hasn't resolved yet: data undefined while
    // not gated. Lets the hook block raw {{var::}} instead of leaking the token.
    libraryPending: !promptLibrary.gated && promptLibrary.data === undefined,
  });

  // Only an explicit press starts following again. Subsequent acceptances
  // from an already running queue respect a manual move in the strip.
  const beginFollowing = useCallback(() => {
    if (ui === 'zoetrope') useAtelierStore.getState().followSubmissions(true);
  }, [ui]);
  const submitDraft = useCallback(() => {
    beginFollowing();
    sendDraft();
  }, [beginFollowing, sendDraft]);
  const submitSentence = useCallback((...args: Parameters<typeof sendSentence>) => {
    beginFollowing();
    sendSentence(...args);
  }, [beginFollowing, sendSentence]);
  const resumeQueue = useCallback((...args: Parameters<typeof resume>) => {
    beginFollowing();
    resume(...args);
  }, [beginFollowing, resume]);
  const submitEnhanced = useCallback(() => {
    beginFollowing();
    sendEnhanced();
  }, [beginFollowing, sendEnhanced]);

  const history = useMemo(() => ({ items: batches, nextCursor: historyQuery.hasNextPage ? 'more' : null }), [batches, historyQuery.hasNextPage]);

  // Stable mutate refs. TanStack guarantees `.mutate` is referentially
  // stable across renders; the hook-returned object is not — depending on
  // it would churn every useCallback below and defeat the BatchView memo.
  const deleteBatchMutate = deleteBatch.mutate;
  const deleteTileMutate = deleteTile.mutate;
  const downloadMutate = download.mutate;
  // Archive needs the observable outcome so a failed Restore/Delete can bring
  // its tile back; it owns catching the rejection (onError already toasts).
  const restoreMutateAsync = restore.mutateAsync;
  const permanentDeleteMutateAsync = permanentDelete.mutateAsync;
  const clearAllMutate = clearAll.mutate;
  const refetchHistory = historyQuery.refetch;
  const refetchModels = modelsQuery.refetch;
  const refetchArchive = archiveQuery.refetch;
  const onSidebarClear = useCallback(() => {
    const { view: scope, q } = useAtelierStore.getState();
    if (!q.trim() && (scope.kind === 'unsorted' || scope.kind === 'collection')) setClearTarget({ scope });
  }, []);
  const onSidebarRetry = useCallback(() => { void refetchHistory(); }, [refetchHistory]);
  const onHistoryRetry = useCallback(() => { void refetchHistory(); }, [refetchHistory]);
  const onArchiveRetry = useCallback(() => { void refetchArchive(); }, [refetchArchive]);
  const onPromptChange = useCallback((prompt: string) => { setDraft({ prompt }); }, [setDraft]);
  const onModelChange = useCallback((modelId: string) => {
    const model = modelById.get(modelId);
    if (modelId === effectiveModelId) {
      // Re-selecting the current model keeps count/ratio, but a non-I2V
      // selection still drops any leftover animate/extend state.
      if (model?.supportsI2V !== true) setDraft(VIDEO_DRAFT_RESET);
      // Picking the model shown as a fallback is an explicit choice: it
      // replaces a remembered selection that is offline or gone, so that one
      // no longer comes back when its host returns or after a reload.
      if (draftModelId !== modelId) {
        // Through the selection owner, but keeping the count and ratio the
        // composer already shows for this model.
        const patch = modelSelectionPatch(modelId, model);
        delete patch.count;
        delete patch.ratio;
        setDraft(patch);
      }
      return;
    }
    setDraft(modelSelectionPatch(modelId, model));
  }, [setDraft, modelById, effectiveModelId, draftModelId]);
  const onRatioChange = useCallback((ratio: Ratio) => { setDraft({ ratio }); }, [setDraft]);
  const onDurationChange = useCallback((durationFrames: VideoDurationFrames) => { setDraft({ durationFrames }); }, [setDraft]);
  const onCountChange = useCallback((count: Count) => { setDraft({ count }); }, [setDraft]);
  const onRetryModels = useCallback(() => { void refetchModels(); }, [refetchModels]);
  const handleComposerTellStory = useCallback((ratio: Ratio = effectiveStoryRatio) => {
    // The desk can fork a past clip immediately before this callback.
    const { extendsTileId, i2vSourcePrompt, i2vSourceUploadId } = useAtelierStore.getState().draft;
    if (extendsTileId !== undefined) {
      setStorySource({
        mode: 'extend',
        ...(i2vSourceUploadId ? { sourceUploadId: i2vSourceUploadId } : {}),
        extendsTileId,
        ratio,
      });
      return;
    }
    if (i2vSourceUploadId !== undefined) {
      setStorySource({
        mode: 'i2v',
        sourceUploadId: i2vSourceUploadId,
        ...(i2vSourcePrompt ? { sourcePrompt: i2vSourcePrompt } : {}),
        ratio,
      });
      return;
    }
    setStorySource({ mode: 't2v', ratio });
  }, [effectiveStoryRatio]);

  const selectBatch = useCallback((batchId: string) => {
    // Manual selection exits burst-follow: pin the highlight to the chosen
    // batch and scroll directly to it.
    clearFollowAnchor();
    setActiveBatchId(batchId);
    if (isPhone) setSidebarOpen(false);
    canvasHandleRef.current?.scrollToBatch(batchId);
  }, [clearFollowAnchor, setActiveBatchId, isPhone, setSidebarOpen]);

  const selectView = useCallback((nextView: AppView) => {
    setView(nextView);
    if (isPhone) setSidebarOpen(false);
  }, [setView, isPhone, setSidebarOpen]);
  const onManagedViewBack = useCallback(() => {
    if (ui === 'zoetrope' && useAtelierStore.getState().view.kind === 'prompts' && returnFromLibrary()) return;
    selectView(APP_VIEW_UNSORTED);
  }, [ui, selectView]);
  const onArchiveRestore = useCallback((tileId: string) => restoreMutateAsync(tileId), [restoreMutateAsync]);
  const onArchivePermanentDelete = useCallback((tileId: string) => permanentDeleteMutateAsync(tileId), [permanentDeleteMutateAsync]);
  const onArchivePurgeAll = useCallback(() => { setConfirmOpen(true); }, []);
  const onArchiveOpenTile = useCallback((tile: { batchId: string; id: string }) => {
    openLightbox(tile.batchId, tile.id);
  }, [openLightbox]);

  const copyPrompt = useCallback((batch: Batch) => {
    void navigator.clipboard.writeText(batch.prompt)
      .then(() => addToast('Prompt copied'))
      .catch(() => addToast('Could not copy prompt', 'soft'));
  }, [addToast]);

  // Re-roll and Retry replay a history batch as a standalone request. A model
  // absent from a successfully fetched inventory is retired: the server would
  // only answer "unknown model", so point the user at a recoverable path.
  const modelsInventoryLoaded = modelsQuery.isSuccess;
  const replayHistorical = useCallback((batch: Batch, replay: HistoricalReplay) => {
    if (isRetiredHistoricalModel(batch.modelId, modelById, modelsInventoryLoaded)) {
      if (!batch.prompt) {
        addToast('This model is no longer available.', 'error');
        return;
      }
      addToast(RETIRED_MODEL_TOAST, 'error', undefined, {
        label: 'Copy prompt',
        onClick: () => { copyPrompt(batch); },
      });
      return;
    }
    pinGenerationScope();
    beginFollowing();
    submitPrepared(buildHistoricalRequest(batch, replay));
  }, [modelById, modelsInventoryLoaded, addToast, copyPrompt, pinGenerationScope, beginFollowing, submitPrepared]);

  const handleBatchAction = useCallback((action: 'copy' | 'reroll' | 'delete' | 'saveTemplate' | 'reopen' | 'playMaster' | 'downloadMaster' | 'discardSequenceTail' | 'cancelStory', batch: Batch, canOpenPicker = pickerAvailable, fromFront = false) => {
    if (action === 'cancelStory') {
      const story = batch.story;
      if (!story) return;
      cancelStoryMutate(story.id);
      return;
    }
    if (action === 'playMaster') {
      const sequence = batch.sequence;
      const tile = batch.tiles.find((candidate): candidate is DoneTile =>
        candidate.status === 'done' && isVideoMime(candidate.mime));
      if (sequence && tile) openMasterLightbox(batch.id, tile.id, sequence.id);
      return;
    }
    if (action === 'downloadMaster') {
      if (batch.sequence) downloadMasterMutate({ batch, sequence: batch.sequence });
      return;
    }
    if (action === 'discardSequenceTail') {
      setDiscardTailBatch(batch);
      return;
    }
    if (action === 'saveTemplate') {
      openSaveTemplate(batch.prompt, fromFront ? batch : undefined);
      return;
    }
    if (action === 'reopen') {
      if (batch.provenance) {
        // The picker renders only behind the library gate and outside video
        // mode; opening it there would report success with nothing visible,
        // then pop the stale template open on the next image-model switch.
        // The video draft is kept: the user chooses when to leave it.
        if (!canOpenPicker) {
          addToast(promptsEnabled ? 'Switch to an image model to reopen templates' : 'Templates aren’t available right now', 'soft', 1800);
          return;
        }
        if (ui === 'zoetrope') {
          openLibrary({ ...batch.provenance, prompt: batch.prompt }, fromFront ? batch : undefined);
          return;
        }
        reopenBatchInPicker(batch.provenance);
        setComposerExpanded(true); // phone: surface the composer so the now-open picker is visible
        addToast('Reopened in picker', 'soft', 1800);
      }
      return;
    }
    if (action === 'copy') {
      copyPrompt(batch);
      return;
    }
    if (action === 'reroll') {
      // Multi-flight: re-rolls run concurrently with any in-flight stream
      // up to the cap. At-cap rejections surface as a toast via onError.
      replayHistorical(batch, { kind: 'reroll' });
      return;
    }
    deleteBatchMutate({ batchId: batch.id });
  }, [ui, openMasterLightbox, downloadMasterMutate, openSaveTemplate, copyPrompt, replayHistorical, deleteBatchMutate, reopenBatchInPicker, setComposerExpanded, addToast, cancelStoryMutate, promptsEnabled, pickerAvailable]);

  const handleTileAction = useCallback((action: 'download' | 'delete' | 'retry' | 'dismiss', batch: Batch, tile: Tile) => {
    if (action === 'retry') {
      // Multi-flight: retries run concurrently up to the cap; at-cap
      // rejections surface as a toast via onError.
      replayHistorical(batch, { kind: 'retry', tile, seed: nextSeed() });
      return;
    }
    if (action === 'download' && tile.status === 'done') {
      downloadMutate({ batch, tile });
      return;
    }
    const intent: 'archive' | 'dismiss' = action === 'dismiss' ? 'dismiss' : 'archive';
    if (batch.tiles.length <= 1) {
      deleteBatchMutate({ batchId: batch.id, intent });
      return;
    }
    deleteTileMutate({ batchId: batch.id, tileId: tile.id, intent });
  }, [replayHistorical, downloadMutate, deleteBatchMutate, deleteTileMutate]);

  // Hoisted out of the Canvas JSX so BatchView's memo isn't defeated by a
  // fresh inline closure every App render.
  const handleOpenTile = useCallback(
    (batch: Batch, tile: DoneTile) => { openLightbox(batch.id, tile.id); },
    [openLightbox],
  );

  // Memoized: `batches` reallocates on every SSE tile event (historyCache
  // .map's the items list), so a bare `find` returns a fresh Batch reference
  // per render and defeats Lightbox's batch-keyed memos. Parity with the
  // archiveLightboxBatch memo below.
  const lightboxBatch = useMemo(
    () => (lightbox ? batches.find((batch) => batch.id === lightbox.batchId) : undefined),
    [lightbox, batches],
  );
  // Memoized: this synthetic Batch is rebuilt only when the archive lightbox
  // target changes — not on every SSE-driven App render — so Lightbox's
  // `batch`-keyed memos aren't defeated mid-generation.
  const archiveLightboxBatch = useMemo<Batch | undefined>(() => {
    const tile = lightbox && view.kind === 'archive'
      ? archiveQuery.items.find((item) => item.id === lightbox.tileId)
      : undefined;
    if (!tile) return undefined;
    return buildArchiveLightboxBatch(tile, archiveQuery.items, ui === 'zoetrope');
  }, [lightbox, view.kind, archiveQuery.items, ui]);
  const resolveKeyboardLightboxBatch = useCallback((batchId: string) => {
    if (archiveLightboxBatch?.id === batchId) return archiveLightboxBatch;
    return batches.find((batch) => batch.id === batchId);
  }, [archiveLightboxBatch, batches]);
  useKeyboard(resolveKeyboardLightboxBatch);
  useTooltipDismiss();
  useInputModality();
  const visibleLightboxBatch = view.kind === 'archive' ? archiveLightboxBatch : lightboxBatch;
  const visibleMasterSequence = lightbox?.masterSequenceId !== undefined
    && visibleLightboxBatch?.sequence?.id === lightbox.masterSequenceId
    ? visibleLightboxBatch.sequence
    : undefined;
  const lightboxMaster = lightbox?.masterSequenceId !== undefined && visibleLightboxBatch && visibleMasterSequence
    ? {
        url: sequenceMasterUrl(lightbox.masterSequenceId),
        durationLabel: formatSequenceDuration(visibleMasterSequence.totalDurationFrames),
        onDownload: () => { downloadMasterMutate({ batch: visibleLightboxBatch, sequence: visibleMasterSequence }); },
      }
    : undefined;
  const pendingLightboxDeleteTileId = lightbox ? lightboxPermanentDeleteTileId : null;
  const modelError = models.length === 0 && modelsQuery.isError ? describeError(modelsQuery.error, 'Models unavailable') : null;
  const historyError = historyQuery.isError ? describeError(historyQuery.error, 'History unavailable') : null;
  const archiveError = archiveQuery.isError ? describeError(archiveQuery.error, 'Archive unavailable') : null;

  // Any open overlay above the main shell (sidebar drawer on mobile, lightbox,
  // app-level confirm) inerts the underlying content. The Sidebar is inerted
  // when an overlay above IT is open too — its collection-delete ConfirmDialog
  // inerts siblings self-portal-side, but for the lightbox + main confirm
  // path we still need to lock the Sidebar from this level.
  // keepPreviousData holds the prior search/scope results visible while the new
  // key fetches; dim them (same treatment as the view-kind transition) so the
  // stale state reads as "refreshing", not "current". Main history feed only —
  // Archive deliberately opts out (irreversible actions, see archiveOpts).
  const isFeedStale = isFeedView(view) && historyQuery.isPlaceholderData;
  // The viewer renders only while its batch is in the visible scope. A
  // selection whose batch left underneath it (archived or moved from another
  // tab) shows no dialog, so it must not keep the shell inert.
  const lightboxShown = lightbox !== null && visibleLightboxBatch !== undefined;
  const mainInert = effectiveSidebarOpen || lightboxShown || confirmOpen || clearConfirmOpen || discardTailBatch !== null || storySource !== null;
  const sidebarInert = (isPhone && !effectiveSidebarOpen) || lightboxShown || confirmOpen || clearConfirmOpen || discardTailBatch !== null || storySource !== null || (!isPhone && sidebarCollapsed);
  const feedInert = isPhone && composerExpanded && shouldShowComposer(view);

  const handleCanvasReset = useCallback(() => {
    void queryClient.resetQueries({ queryKey: historyKeys.scoped(view, debouncedQ) });
    setCanvasResetKey((key) => key + 1);
  }, [debouncedQ, queryClient, view]);

  return {
    ui, room, setRoom, setPictureTone, switchUi, focusSwitch, reader,
    sidebarRef, hamburgerRef, promptLibrary, promptsEnabled, textModelsEnabled, draftSettings,
    lightbox, view, isViewPending, stageKey, stageNav, setSidebarOpen, setComposerExpanded,
    toggleSidebar, closeLightbox, byokOpen, confirmOpen, setConfirmOpen, clearTarget,
    setClearTarget, setLightboxPermanentDeleteTileId, discardTailBatch, setDiscardTailBatch,
    storySource, setStorySource, cardTile, setCardTile, composerResetKey, setComposerResetKey,
    canvasResetKey, modelsQuery, models, modelById, debouncedQ, searchNow, historyQuery, archiveQuery,
    collectionsQuery, onHistoryLoadMore, onArchiveLoadMore, handleEditTile, stripExtension, ephemera,
    createCardFromTile, handleCreateCardTile, handleAnimateTile, handleTellStoryTile, deleteBatch,
    deleteTile, discardTailMutate, permanentDelete, purgeArchive, download, theme, toggleTheme,
    sidebarCollapsed, toggleSidebarCollapsed, isPhone, batches, archivedCount, emptyArchiveCount,
    effectiveSidebarOpen, effectiveModel, effectiveModelId, effectiveRatio, effectiveDuration,
    effectiveActiveBatchId, canvasHandleRef, submitDraft, submitEnhanced, submitSentence, resumeQueue, stopDraining,
    retryingPrepared, history, clearAllMutate, onSidebarClear, onSidebarRetry, onHistoryRetry,
    onArchiveRetry, onPromptChange, onModelChange, onRatioChange, onDurationChange, onCountChange,
    onRetryModels, handleComposerTellStory, selectBatch, selectView, onManagedViewBack,
    onArchiveRestore, onArchivePermanentDelete, onArchivePurgeAll, onArchiveOpenTile,
    handleBatchAction, handleTileAction, handleOpenTile, visibleLightboxBatch, lightboxMaster,
    pendingLightboxDeleteTileId, modelError, historyError, archiveError, isFeedStale, mainInert,
    sidebarInert, feedInert, handleCanvasReset,
  };
}

export type Studio = ReturnType<typeof useStudio>;
