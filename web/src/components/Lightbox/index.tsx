import { captionText } from '../../lib/captionText';
import { isVideoMime } from '@atelier/shared';
import type { ComponentType, CSSProperties } from 'react';
import { createElement, useCallback, useEffect, useId, useLayoutEffect, useRef, useState } from 'react';
import { createPortal, preload } from 'react-dom';
import { refImageUrl } from '../../api/uploads';
import { getDoneTiles } from '../../hooks/lightboxNav';
import { useCachedMedia } from '../../hooks/useCachedMedia';
import { useExitTransition } from '../../hooks/useExitTransition';
import { runWhenReachable } from '../../lib/focus';
import { batchSuccessor, tileSuccessor } from '../../lib/focusSuccessor';
import { getRatioDefinition } from '../../lib/ratios';
import { useAtelierStore } from '../../store/atelier';
import { DialogShell, focusReachable } from '../DialogShell';
import { ErrorBoundary } from '../ErrorBoundary';
import { I } from '../icons/I';
import { TEXT_MODEL_NOTE_ATTR } from '../TextModelNote';
import { useViewerMotion } from './useViewerMotion';
import type { LightboxCancelHandle, LightboxContentProps, LightboxProps, ViewerDescriptor } from './types';
import styles from './index.module.css';

export type { LightboxDeleteVariant } from './types';

type LightboxContentComponent = ComponentType<LightboxContentProps>;
let loadedContent: LightboxContentComponent | null = null;
let loadingContent: Promise<LightboxContentComponent> | null = null;

function loadLightboxContent(): Promise<LightboxContentComponent> {
  if (loadedContent) return Promise.resolve(loadedContent);
  loadingContent ??= import('./Content').then(
    (mod) => {
      loadedContent = mod.default;
      return mod.default;
    },
    (error: unknown) => {
      loadingContent = null;
      throw error;
    },
  );
  return loadingContent;
}

// Loads `./Content` on demand only when Lightbox is mounted, committing as
// soon as the chunk resolves instead of waiting through React 19's 300ms
// Suspense reveal throttle after an empty fallback. Errors rethrow during
// render so the surrounding ErrorBoundary handles them identically.
function LightboxContentSlot(props: LightboxContentProps) {
  const [contentComponent, setContentComponent] = useState<LightboxContentComponent | null>(() => loadedContent);
  const [loadError, setLoadError] = useState<Error | null>(null);

  useEffect(() => {
    if (contentComponent !== null) return undefined;
    let active = true;
    void loadLightboxContent().then(
      (component) => {
        if (active) setContentComponent(() => component);
      },
      (error: unknown) => {
        if (active) setLoadError(error instanceof Error ? error : new Error(String(error)));
      },
    );
    return () => { active = false; };
  }, [contentComponent]);

  if (loadError !== null) throw loadError;
  if (contentComponent === null) return null;
  return createElement(contentComponent, props);
}

function BodyError({ frameHost, onReady, requestClose, returnLabel }: {
  frameHost: HTMLDivElement | null;
  onReady: () => void;
  requestClose: () => void;
  returnLabel: string;
}) {
  // An initial video has no frame until the body (or this fallback) commits.
  useLayoutEffect(() => { onReady(); }, [onReady]);
  return frameHost ? createPortal(
    <div className={styles.imageError} role="status">
      <span>Image view unavailable</span>
      <span>The viewer hit an error — the rest of Atelier is unaffected.</span>
      <button className={styles.btn} type="button" onClick={requestClose}>{returnLabel}</button>
    </div>, frameHost,
  ) : null;
}

/**
 * Close returns focus to the opening tile. The feed's removal chain is
 * recorded at open: when the opening tile left while the viewer was open
 * (archived from here, removed by another tab), focus goes to its neighbour.
 * When the viewer unmounted with no close (neither its own dismissal ran nor
 * the store dropped the selection: its whole batch left underneath it), the
 * opening row is on its way out with the feed's next snapshot, so focus skips
 * it for the neighbouring row.
 */
function feedRestore(
  opener: HTMLElement,
  closedByViewer: { readonly current: boolean },
  archiving: { readonly current: string | null },
): () => HTMLElement | null {
  const openedId = opener.closest<HTMLElement>('[data-feed-tile]')?.dataset.feedTile;
  const nextTile = tileSuccessor(opener);
  const nextRow = batchSuccessor(opener);
  return () => {
    if (!closedByViewer.current && useAtelierStore.getState().lightbox !== null) return nextRow;
    // Archive success can close the viewer while the grid's transition
    // still shows its old snapshot. Do not focus the outgoing tile, even
    // though its button is connected. A manual close keeps the normal chain.
    if (!closedByViewer.current && openedId && archiving.current === openedId) {
      return [nextTile, nextRow].find(focusReachable) ?? null;
    }
    return [opener, nextTile, nextRow].find(focusReachable) ?? null;
  };
}

/** The noun a Prev/Next control names: the tile it moves to. */
function navNoun(target: { mime: string } | undefined): 'image' | 'video' {
  return target !== undefined && isVideoMime(target.mime) ? 'video' : 'image';
}

export default function Lightbox({ batch, modelById, triggerKey, deleteVariant, onClose, onDownload, onDelete, master, onTellStory, onCreateCard, zoetrope, returnLabel = 'Back to Unsorted' }: LightboxProps) {
  // Selection stays live even while the body chunk is pending or has failed.
  const storeTileId = useAtelierStore((state) => state.lightbox?.tileId);
  const setLightboxTile = useAtelierStore((state) => state.setLightboxTile);
  const activeTileId = storeTileId ?? triggerKey;
  const [activeRefImageId, setActiveRefImageId] = useState<string | null>(null);
  const [prevTileId, setPrevTileId] = useState(activeTileId);
  if (prevTileId !== activeTileId) {
    setPrevTileId(activeTileId);
    setActiveRefImageId(null);
  }
  const readyTiles = getDoneTiles(batch);
  const activeIndex = Math.max(0, readyTiles.findIndex((tile) => tile.id === activeTileId));
  const tile = readyTiles[activeIndex] ?? readyTiles[0];
  const showingMaster = master !== undefined;
  const fullSrc = master?.url ?? (activeRefImageId ? refImageUrl(activeRefImageId) : tile?.url);
  const showingReference = activeRefImageId !== null && !showingMaster;
  const showingVideo = showingMaster || (tile !== undefined && activeRefImageId === null && isVideoMime(tile.mime));
  const thumbSrc = showingMaster || activeRefImageId ? undefined : tile?.thumbUrl;
  const fittedRatio = getRatioDefinition(batch.ratio);
  const prompt = zoetrope ? captionText(batch.prompt) ?? batch.prompt : batch.prompt;
  const promptPreview = `${prompt.slice(0, 120)}${prompt.length > 120 ? '…' : ''}`;
  const imageContext = `prompt: ${promptPreview}`;
  const dialogLabel = showingMaster
    ? `Sequence master preview, ${master.durationLabel}`
    : showingReference
      ? `Reference image preview, ${imageContext}`
      : `${showingVideo ? 'Video' : 'Image'} preview, ${activeIndex + 1} of ${readyTiles.length}, ${imageContext}`;
  // The placeholder under the full image — and a video's poster — is the
  // feed's thumbnail, read from the session media cache: opening from the feed
  // paints it from memory without a second authenticated thumbnail request.
  const placeholder = useCachedMedia(thumbSrc, { priority: 'high' });
  const posterSrc = placeholder.status === 'ready' ? placeholder.src : undefined;
  const descriptor: ViewerDescriptor = { tile, activeIndex, tileCount: readyTiles.length, activeRefImageId, fullSrc, thumbSrc, posterSrc, showingMaster, showingReference, showingVideo, fittedRatio, imageContext };
  const dialogRef = useRef<HTMLDialogElement | null>(null);
  const closeRef = useRef<HTMLButtonElement | null>(null);
  const cancelRef = useRef<LightboxCancelHandle | null>(null);
  const titleId = useId();
  const closedByViewerRef = useRef(false);
  const archiving = useRef<string | null>(null);
  const remove: LightboxProps['onDelete'] = (selected) => {
    if (deleteVariant === 'archive' && batch.tiles.length > 1) archiving.current = selected.id;
    onDelete(selected);
  };
  const { closing, requestClose } = useExitTransition(() => {
    closedByViewerRef.current = true;
    onClose();
  });
  const [bodyReady, setBodyReady] = useState(false);
  const onReady = useCallback(() => { setBodyReady(true); }, []);
  const [frameMounted, setFrameMounted] = useState(!showingVideo);
  if (!frameMounted && (!showingVideo || bodyReady)) setFrameMounted(true);
  const [frameHost, setFrameHost] = useState<HTMLDivElement | null>(null);

  useViewerMotion(zoetrope ? frameHost : null, closing);

  // Only the shell's initial commit chooses focus. Body readiness never does.
  useEffect(() => {
    const target = closeRef.current;
    runWhenReachable(() => { target?.focus(); }, target);
  }, []);

  // The store knows a viewer is on screen while this one renders its dialog
  // (clip previews in the feed pause behind it). Neither the selection nor
  // this component being mounted says so: the batch can leave the scope,
  // which unmounts the viewer, or lose its last finished tile, which leaves
  // it mounted with nothing to show.
  const viewerRendered = tile !== undefined && Boolean(fullSrc);
  useEffect(() => {
    if (!viewerRendered) return undefined;
    const { setViewerOpen } = useAtelierStore.getState();
    setViewerOpen(true);
    return () => { setViewerOpen(false); };
  }, [viewerRendered]);

  if (!tile || !fullSrc) return null;
  // The full-size request starts with the shell, not after the lazy body
  // chunk lands; the neighbours warm at low priority so Prev/Next arrive
  // decoded. React dedupes repeated hints for one URL.
  if (!showingVideo) preload(fullSrc, { as: 'image', fetchPriority: 'high' });
  if (!showingMaster && activeRefImageId === null) {
    for (const neighbour of [readyTiles[activeIndex - 1], readyTiles[activeIndex + 1]]) {
      if (neighbour && !isVideoMime(neighbour.mime)) preload(neighbour.url, { as: 'image', fetchPriority: 'low' });
    }
  }
  const frameStyle = showingVideo
    ? bodyReady ? undefined : { backgroundColor: 'transparent' }
    : {
        '--frame-ratio': fittedRatio.w / fittedRatio.h,
        ...(placeholder.src ? { backgroundImage: `url(${JSON.stringify(placeholder.src)})` } : {}),
      } as CSSProperties;
  // At either end Previous/Next are aria-disabled, never `disabled`: a focused
  // control that becomes disabled drops keyboard focus to <body>. This guard
  // keeps them inert there.
  const atStart = activeIndex === 0;
  const atEnd = activeIndex === readyTiles.length - 1;
  const showTileAt = (index: number) => {
    const next = readyTiles[index];
    if (next) setLightboxTile(next.id);
  };
  const cancel = () => {
    // A native dialog must contain the note's portal, so its capture
    // listener also sees the Escape that belongs to the nested note.
    if (dialogRef.current?.querySelector(`[${TEXT_MODEL_NOTE_ATTR}]`)) return;
    if (cancelRef.current) cancelRef.current.cancel();
    else requestClose();
  };

  return (
    <DialogShell open onCancel={cancel} closing={closing} labelledBy={titleId} backdropClassName={styles.backdrop} portalRef={dialogRef} restoreFocus={(opener) => feedRestore(opener, closedByViewerRef, archiving)}>
      <h2 id={titleId} className="srOnly">{dialogLabel}</h2>
      {/* The strip opens by keyboard. Suppress the automatic focus tip so
          Escape goes straight back. useTooltipDismiss rearms it on blur. */}
      <button ref={closeRef} className={styles.close} type="button" aria-label="Close lightbox" data-tip="Close" data-tip-dismissed={zoetrope ? '' : undefined} data-tip-place="below" onClick={requestClose}>
        <I.close />
      </button>
      {!showingMaster && <button className={`${styles.nav} ${styles.prev}`} type="button" aria-label={`Previous ${navNoun(readyTiles[activeIndex - 1] ?? tile)}`} data-tip="Previous" aria-disabled={atStart || undefined} onClick={() => { if (!atStart) showTileAt(activeIndex - 1); }}>
        <I.chevronLeft width="18" height="18" />
      </button>}
      {!showingMaster && <button className={`${styles.nav} ${styles.next}`} type="button" aria-label={`Next ${navNoun(readyTiles[activeIndex + 1] ?? tile)}`} data-tip="Next" aria-disabled={atEnd || undefined} onClick={() => { if (!atEnd) showTileAt(activeIndex + 1); }}>
        <I.chevronRight width="18" height="18" />
      </button>}
      <div className={styles.stage}>
        {frameMounted && <div ref={setFrameHost} className={styles.frame} data-picture={zoetrope && !showingMaster && !showingReference ? tile.id : undefined} data-media={showingVideo ? 'video' : 'image'} style={frameStyle} aria-busy={!bodyReady} onMouseDown={(event) => { event.stopPropagation(); }} />}
      </div>
      <ErrorBoundary resetKeys={[showingMaster ? master.url : activeTileId]} fallback={<BodyError frameHost={frameHost} onReady={onReady} requestClose={requestClose} returnLabel={returnLabel} />}>
        <LightboxContentSlot batch={batch} modelById={modelById} deleteVariant={deleteVariant} onDownload={onDownload} onDelete={remove} onTellStory={onTellStory} onCreateCard={onCreateCard} {...(master ? { master } : {})} descriptor={descriptor} frameHost={frameHost} requestClose={requestClose} setActiveRefImageId={setActiveRefImageId} cancelRef={cancelRef} onReady={onReady} />
      </ErrorBoundary>
    </DialogShell>
  );
}
