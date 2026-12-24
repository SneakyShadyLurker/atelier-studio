import type { Batch, DoneTile, Model } from '@atelier/shared';
import { isVideoMime } from '@atelier/shared';
import { useCallback, useRef, useState } from 'react';
import type { BatchAction } from '../components/Batch';
import { hasBatchOverflowItems, type BatchOverflowAction } from '../components/BatchOverflowMenu';
import { findI2VModel } from '../lib/i2v';
import { runWhenReachable } from '../lib/focus';
import { canExtendVideoTile } from '../lib/videoSequences';
import type { AppView } from '../store/atelier';
import { useExtendFromTile, type ExtendFromTileResult } from './useExtendFromTile';
import { useIsPhone } from './useIsPhone';
import { useTogglePin } from './useTogglePin';

interface Options {
  batch: Batch;
  activeView: AppView;
  q: string;
  modelById: ReadonlyMap<string, Model>;
  promptsEnabled: boolean;
  onBatchAction: (action: BatchAction, batch: Batch) => void;
  directActions?: boolean;
}

// Both the feed tile and the viewer use the same video-tail rule. The
// caller supplies the corresponding handoff only when the feature is on.
export function tileHandoffs(batch: Batch, tile: DoneTile, i2vAvailable: boolean) {
  const still = !isVideoMime(tile.mime);
  return {
    story: (still && i2vAvailable) || canExtendVideoTile(batch, tile, i2vAvailable),
    card: still,
  };
}

export function useBatchActions(options: Options) {
  const extension = useExtendFromTile();
  return useBatchControls(options, extension);
}

export function usePromptCard() {
  const [promptTruncated, setPromptTruncated] = useState(false);
  const [promptOpen, setPromptOpen] = useState(false);
  const returnFocusRef = useRef<HTMLButtonElement | null>(null);
  function rememberTrigger(button: HTMLButtonElement) {
    returnFocusRef.current = button;
  }
  return { promptTruncated, setPromptTruncated, promptOpen, setPromptOpen, returnFocusRef, rememberTrigger };
}

export function useBatchControls({
  batch, activeView, q, modelById, promptsEnabled, onBatchAction, directActions = false,
}: Options, extension: ExtendFromTileResult, sharedCard?: ReturnType<typeof usePromptCard>) {
  const [moveOpen, setMoveOpen] = useState(false);
  const [reviewOpen, setReviewOpen] = useState(false);
  const [moreOpen, setMoreOpen] = useState(false);
  // The header prompt is cut off (BatchPrompt measures it), so the More menu
  // offers its full text; the card itself opens only from that item.
  const localCard = usePromptCard();
  const { promptOpen, setPromptOpen, promptTruncated, setPromptTruncated } = sharedCard ?? localCard;
  const moreBtnRef = useRef<HTMLButtonElement | null>(null);
  const moveBtnRef = useRef<HTMLButtonElement | null>(null);
  const moreFocusRef = useRef<HTMLElement | null>(null);
  const pinFocusHandoffRef = useRef(false);
  const bindMoreButton = useCallback((element: HTMLButtonElement | null) => {
    moreBtnRef.current = element;
    if (!element) return;
    return () => {
      moreBtnRef.current = null;
      const owner = moreFocusRef.current;
      const active = document.activeElement;
      if (!owner || (active !== owner && active !== document.body && active !== null)) return;
      // Selection closes the menu before its optimistic patch removes More.
      // Ref cleanup sees that later removal as well as availability changes.
      const target = moveBtnRef.current;
      runWhenReachable(() => {
        const current = document.activeElement;
        if (owner.isConnected || (current !== document.body && current?.isConnected)) return;
        if (target && !target.disabled) target.focus({ preventScroll: true });
      }, target);
    };
  }, []);
  // MovePopover anchors (and returns focus) to whichever trigger opened it —
  // the collection token in the meta row or the persistent Move icon.
  const moveAnchorRef = useRef<HTMLButtonElement | null>(null);
  const isPhone = useIsPhone();
  const togglePin = useTogglePin({ activeView, q });
  const { pendingTileId: extendingTileId, extendFromTile } = extension;
  const batchModel = modelById.get(batch.modelId);
  // Any registered image→video model makes the Animate action eligible (it is
  // hidden on tiles that are already video). Derived from the same model map
  // the header reads, so it costs nothing extra and stays memo-stable.
  const i2vModel = findI2VModel(modelById.values());
  const i2vAvailable = i2vModel !== undefined;
  const ideogramReview = batch.ideogram !== undefined || batchModel?.ideogramLayout === true;
  const mossReview = (ideogramReview || batch.moss !== undefined || batchModel?.mossLayout !== undefined || batchModel?.requiresReferenceImages === true)
    && batch.status === 'done' && batch.tiles.some((tile) => tile.status === 'done');
  const hasMoreItems = hasBatchOverflowItems({ batch, mossReview, promptsEnabled, i2vAvailable, promptTruncated, isPhone, directActions });
  // Losing the last canonical item dismisses the existing menu through its
  // ordinary exit lifecycle, and cannot leave a latent open state behind.
  if (moreOpen && !hasMoreItems) setMoreOpen(false);
  const handleExtendTile = (sourceBatch: Batch, tile: DoneTile) => (
    i2vModel
      ? extendFromTile(sourceBatch, tile, i2vModel, { focusMotion: true })
      : Promise.resolve(false)
  );
  const openMove = (anchor: HTMLButtonElement | null) => {
    moveAnchorRef.current = anchor ?? moveBtnRef.current;
    // Touch activation can leave focus on the page. Give both canonical
    // overlay owners the actual invoker before they capture restore focus.
    moveAnchorRef.current?.focus();
    setMoreOpen(false);
    setMoveOpen(true);
  };
  const onOverflowSelect = (action: BatchOverflowAction) => {
    if (action === 'move') { openMove(moveBtnRef.current); return; }
    if (action === 'reviewMoss') {
      setMoreOpen(false);
      setReviewOpen(true);
      return;
    }
    if (action === 'showPrompt') {
      setMoreOpen(false);
      setPromptOpen(true);
      return;
    }
    if (action === 'pin') {
      // The canonical chrome's deferred restore was queued when the menu
      // closed. A focus move made before it runs must keep its destination.
      pinFocusHandoffRef.current = true;
      runWhenReachable(() => { pinFocusHandoffRef.current = false; });
      togglePin.mutate({ batchId: batch.id, pinned: true });
      setMoreOpen(false);
      return;
    }
    if (action === 'extendSequence') {
      const tailVideo = batch.tiles.find((tile): tile is DoneTile =>
        canExtendVideoTile(batch, tile, i2vModel !== undefined));
      setMoreOpen(false);
      if (tailVideo) void handleExtendTile(batch, tailVideo);
      return;
    }
    onBatchAction(action, batch);
    setMoreOpen(false);
  };

  return {
    batch, activeView, q, promptsEnabled, directActions, onBatchAction, batchModel,
    moveOpen, setMoveOpen, moveBtnRef, moveAnchorRef, openMove,
    reviewOpen, setReviewOpen, mossReview, ideogramReview,
    moreOpen, setMoreOpen, hasMoreItems, moreBtnRef, bindMoreButton, moreFocusRef, onOverflowSelect,
    promptOpen, setPromptOpen, promptTruncated, setPromptTruncated,
    isPhone, togglePin, pinFocusHandoffRef, i2vAvailable, extendingTileId, handleExtendTile,
  };
}
