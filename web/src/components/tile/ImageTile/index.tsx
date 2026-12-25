import { isVideoMime, type DoneTile, type TextModelsResponse } from '@atelier/shared';
import { useQueryClient } from '@tanstack/react-query';
import { useRef, useState, type CSSProperties, type ReactNode, type Ref } from 'react';
import { textModelKeys } from '../../../api/textModels';
import { useCachedMedia } from '../../../hooks/useCachedMedia';
import { goToTextModels } from '../../../lib/textModelsNav';
import TextModelNote from '../../TextModelNote';
import { I } from '../../icons/I';
import ClipFrame from '../ClipFrame';
import { Meta } from '../../Meta';
import { focusSuccessor, lastTileSuccessor } from '../../../lib/focusSuccessor';
import { grainPhase } from '../../../lib/grainPhase';
import { lightFrom } from '../../../lib/pictureLight';
import buttons from '../../../styles/buttons.module.css';
import styles from './index.module.css';

const HIGH_PRIORITY_IMAGE_PROPS = { fetchPriority: 'high' } as const;

interface ImageTileProps {
  tile: DoneTile;
  index: number;
  isAboveFold?: boolean;
  ratio: string;
  aspectRatio: string;
  seen?: boolean;
  /** The tile already stood here as a loading tile: no shell entrance, and its grain resolves into the picture. */
  entered?: boolean;
  disabled?: boolean;
  promptPreview?: string;
  /**
   * The last partial preview of a tile that streamed here as a loading tile.
   * It stays over the mat until the final image is ready, then fades out.
   */
  preview?: string | undefined;
  /** The preview has faded out; its owner may let it go. */
  onPreviewDone?: (() => void) | undefined;
  /** Inline playback-only override; download and lightbox keep tile.url. */
  videoSrc?: string | undefined;
  /** Show the Animate (image→video) action. Gated upstream by I2V availability. */
  canAnimate?: boolean;
  /** Show AI Storytelling for an eligible done still or video tail. */
  canTellStory?: boolean;
  /** Show Extend on a done standalone video or sequence tail. */
  canExtend?: boolean;
  extending?: boolean;
  /** Show the edit handoff for image models that accept reference images. */
  canEdit?: boolean;
  /** Show the Ephemera character-card action on a done image. */
  canCreateCard?: boolean;
  /** A card for this tile is in flight (store-owned, survives remounts). */
  creatingCard?: boolean;
  onOpen: () => void;
  onDownload: () => void;
  onDelete: () => void;
  /** Add this image to the composer as a reference for its source model. */
  onEdit?: (() => Promise<boolean>) | undefined;
  /** Hand this still off to the composer as an I2V source. Resolves when the
   *  source upload settles, so the button can show a local pending spinner. */
  onAnimate?: (() => Promise<boolean>) | undefined;
  onTellStory?: (() => Promise<boolean>) | undefined;
  onExtend?: (() => Promise<boolean>) | undefined;
  onCreateCard?: (() => Promise<boolean>) | undefined;
}

interface TileActionButtonProps {
  label: string;
  tip: string;
  busyTip?: string;
  icon: ReactNode;
  disabled: boolean;
  /** Store-owned busy state. When omitted, the button tracks its own pending
   *  state across the returned promise and ignores re-entrant clicks. */
  busy?: boolean;
  onAction: () => Promise<boolean>;
  buttonRef?: Ref<HTMLButtonElement> | undefined;
}

function TileActionButton({ label, tip, busyTip = 'Preparing…', icon, disabled, busy: externalBusy, onAction, buttonRef }: TileActionButtonProps) {
  const [pending, setPending] = useState(false);
  const busy = externalBusy ?? pending;
  return (
    <button
      ref={buttonRef}
      type="button"
      className={buttons.tileAction}
      aria-label={label}
      data-tip={busy ? busyTip : tip}
      aria-busy={busy || undefined}
      // Busy is aria-disabled, never `disabled`: a focused control that becomes
      // disabled drops keyboard focus to <body>.
      aria-disabled={busy || undefined}
      disabled={disabled}
      onClick={(event) => {
        // The tile frame is a button underneath; keep the click off it.
        event.stopPropagation();
        if (busy) return;
        if (externalBusy !== undefined) {
          void onAction();
          return;
        }
        setPending(true);
        void onAction().finally(() => { setPending(false); });
      }}
    >
      {busy ? <span className={styles.actionSpinner} aria-hidden="true" /> : icon}
    </button>
  );
}

/** Tile-level Tell Story runs the storytelling text task, so with no text model
 *  configured it opens the text-model note under itself (decision 3). Reads the
 *  already-populated query cache on click rather than subscribing every visible
 *  tile to two TanStack Query observers. */
function TellStoryAction({ label, disabled, onTellStory }: { label: string; disabled: boolean; onTellStory: () => Promise<boolean> }) {
  const queryClient = useQueryClient();
  const buttonRef = useRef<HTMLButtonElement | null>(null);
  const [noteOpen, setNoteOpen] = useState(false);
  return (
    <>
      <TileActionButton
        label={label}
        tip="Tell Story"
        icon={<I.sparkle />}
        disabled={disabled}
        buttonRef={buttonRef}
        onAction={() => {
          const data = queryClient.getQueryData<TextModelsResponse>(textModelKeys.all());
          const list: unknown = data?.models;
          if (!Array.isArray(list) || list.length > 0) return onTellStory();
          setNoteOpen(true);
          return Promise.resolve(false);
        }}
      />
      {noteOpen ? (
        <TextModelNote
          open
          action="Tell Story"
          anchorRef={buttonRef}
          escape="top-level"
          navigateToTextModels={goToTextModels}
          onClose={() => { setNoteOpen(false); }}
        />
      ) : null}
    </>
  );
}

function ImageTile({ tile, index, isAboveFold = false, ratio, aspectRatio, seen = false, entered = false, disabled = false, promptPreview, preview, onPreviewDone, videoSrc, canAnimate = false, canTellStory = false, canExtend = false, extending = false, canEdit = false, canCreateCard = false, creatingCard = false, onOpen, onDownload, onDelete, onEdit, onAnimate, onTellStory, onExtend, onCreateCard }: ImageTileProps) {
  // Give SR users the prompt context the Lightbox already provides instead of
  // an index-only "Generated image 3".
  const promptContext = promptPreview ? `: ${promptPreview.slice(0, 80)}` : '';
  const isVideo = isVideoMime(tile.mime);
  const noun = isVideo ? 'video' : 'image';
  // Thumbnail first, then the full image, then a designed failure state the
  // user can retry (a clip fails from its own media error).
  const [media, setMedia] = useState<'thumb' | 'full' | 'failed'>(tile.thumbUrl ? 'thumb' : 'full');
  const [mediaAttempt, setMediaAttempt] = useState(0);
  // The thumbnail (a clip's poster) comes from the session media cache: a
  // virtualized remount repaints it from memory without a request. The
  // original stays a native <img src>; it is never cached here.
  const thumb = useCachedMedia(
    tile.thumbUrl !== undefined && (isVideo ? media !== 'failed' : media === 'thumb') ? tile.thumbUrl : undefined,
    { priority: isAboveFold ? 'high' : undefined },
  );
  // The cache has already retried a transient failure: go to the original.
  if (!isVideo && media === 'thumb' && thumb.status === 'error') setMedia('full');
  const imageRef = useRef<HTMLImageElement | null>(null);
  const [readyImage, setReadyImage] = useState<{ source: string; attempt: number; cached: boolean } | null>(null);
  const source = media === 'thumb' ? thumb.src : tile.url;
  const ready = source !== undefined && readyImage?.source === source && readyImage.attempt === mediaAttempt;
  // Bytes already in memory on this mount: a repaint, not an arrival.
  const repaint = media === 'thumb' && thumb.cached;
  const reveal = async (image: HTMLImageElement, { cached, decoded }: { cached: boolean; decoded: boolean }) => {
    // Decode a newly arrived resource before handing the mat to the pixels.
    if (!decoded) await image.decode().catch(() => undefined);
    if (source === undefined || imageRef.current !== image || image.getAttribute('src') !== source || image.naturalWidth === 0) return;
    setReadyImage((current) => current?.source === source && current.attempt === mediaAttempt
      ? current
      : { source, attempt: mediaAttempt, cached });
    const host = image.closest<HTMLElement>('[data-feed-tile]');
    if (host) lightFrom(host, image, tile.id);
  };
  const mediaFailed = media === 'failed';
  const retryMedia = () => {
    setMedia(tile.thumbUrl ? 'thumb' : 'full');
    setMediaAttempt((attempt) => attempt + 1);
  };
  const showPreview = preview !== undefined && !isVideo && !mediaFailed;
  // Only a picture that was being made on this very tile resolves out of its
  // grain, decided once at mount: history, remounts and a tile that streamed a
  // partial preview (which cross-fades instead) never play it.
  const [resolves] = useState(entered && preview === undefined && !isVideo);
  const [phase] = useState(grainPhase);
  const [resolved, setResolved] = useState(false);

  return (
    <div className={styles.tile} data-feed-tile={tile.id} data-seen={seen || entered ? 'true' : undefined}>
      <button
        type="button"
        aria-label={mediaFailed ? `${isVideo ? 'Video' : 'Image'} ${index + 1} failed to load. Retry` : `Open ${noun} ${index + 1}${promptContext}`}
        disabled={disabled}
        onClick={mediaFailed ? retryMedia : (event) => {
          event.currentTarget.focus({ preventScroll: true });
          onOpen();
        }}
        className={styles.frame}
        data-media-failed={mediaFailed ? 'true' : undefined}
        data-media-ready={!mediaFailed && (isVideo || ready) ? 'true' : undefined}
        data-cached={repaint || (ready && readyImage.cached) ? 'true' : undefined}
        data-develop={resolves ? 'true' : undefined}
        style={{ aspectRatio }}
      >
        {mediaFailed ? (
          <span className={styles.mediaFailed} aria-hidden="true">
            <I.alert />
            <span>Couldn’t load. Retry</span>
          </span>
        ) : isVideo ? (
          <ClipFrame
            src={videoSrc ?? tile.url}
            poster={thumb.status === 'ready' ? thumb.src : undefined}
            mediaKey={mediaAttempt}
            onMediaError={() => { setMedia('failed'); }}
          />
        ) : source !== undefined ? (
          <img
            key={`${source}:${mediaAttempt}`}
            ref={(image) => {
              imageRef.current = image;
              if (!image) return;
              // Observe both outcomes on the node. A cold lazy image can
              // finish before React delivers the event or attaches the ref.
              const loaded = () => { void reveal(image, { cached: repaint, decoded: false }); };
              const failed = () => {
                if (imageRef.current !== image) return;
                // The completion check and a queued error can describe the same request.
                setMedia((current) => current === media ? (current === 'thumb' ? 'full' : 'failed') : current);
              };
              image.addEventListener('load', loaded);
              image.addEventListener('error', failed);
              if (image.complete) {
                if (image.naturalWidth > 0) void reveal(image, { cached: true, decoded: true });
                else if (image.currentSrc) void image.decode().catch(failed);
              }
              return () => {
                image.removeEventListener('load', loaded);
                image.removeEventListener('error', failed);
                if (imageRef.current === image) imageRef.current = null;
              };
            }}
            {...(isAboveFold ? HIGH_PRIORITY_IMAGE_PROPS : {})}
            src={source}
            alt={`Generated image ${index + 1}${promptContext}`}
            loading={isAboveFold ? 'eager' : 'lazy'}
            decoding="async"
            draggable={false}
          />
        ) : null}
        {!isVideo && !mediaFailed && !resolved && (
          <div
            className={!resolves ? styles.reveal : ready ? styles.resolving : styles.develop}
            aria-hidden="true"
            data-mat={resolves ? 'grain' : 'plain'}
            style={resolves ? { '--field-phase': phase, '--develop': 1 } as CSSProperties : undefined}
            onAnimationEnd={(event) => {
              // The light's own loop never ends; the layer's break-up does.
              if (event.target === event.currentTarget && ready && resolves) setResolved(true);
            }}
          />
        )}
        {showPreview && (
          // Above the mat: the stream's last frame holds until the final
          // image has decoded, then cross-fades into it.
          <img
            className={styles.preview}
            src={preview}
            alt=""
            aria-hidden="true"
            decoding="async"
            draggable={false}
            data-preview="true"
            onTransitionEnd={(event) => {
              if (event.target === event.currentTarget && event.propertyName === 'opacity' && ready) onPreviewDone?.();
            }}
          />
        )}
      </button>
      <div className={styles.overlay}>
        <div className={styles.actions}>
          <span className={styles.num}>
            <Meta className={styles.numMeta} items={[String(index + 1), ratio]} />
            {isVideo && <I.film className={styles.numGlyph} aria-hidden="true" />}
          </span>
          <div className={styles.buttons}>
            {canEdit && onEdit && !isVideo && (
              <TileActionButton label={`Edit image ${index + 1}`} tip="Edit" icon={<I.penLine />} disabled={disabled} onAction={onEdit} />
            )}
            {canAnimate && onAnimate && (
              <TileActionButton label={`Animate image ${index + 1}`} tip="Animate" icon={<I.film />} disabled={disabled} onAction={onAnimate} />
            )}
            {canExtend && onExtend && isVideo && (
              <TileActionButton label={`Extend video ${index + 1}`} tip="Extend" icon={<I.extend />} disabled={disabled} busy={extending} onAction={onExtend} />
            )}
            {canTellStory && onTellStory && (
              <TellStoryAction label={`Tell story from ${isVideo ? 'video' : 'image'} ${index + 1}`} disabled={disabled} onTellStory={onTellStory} />
            )}
            {canCreateCard && onCreateCard && !isVideo && (
              <TileActionButton label={`Create character card from image ${index + 1}`} tip="Character card" busyTip="Writing card…" icon={<I.card />} disabled={disabled} busy={creatingCard} onAction={onCreateCard} />
            )}
            <button type="button" className={buttons.tileAction} aria-label="Download tile" data-tip="Download" disabled={disabled} onClick={(event) => { event.stopPropagation(); onDownload(); }}>
              <I.download />
            </button>
            <button type="button" className={buttons.tileAction} aria-label="Archive tile" data-tip="Archive" disabled={disabled} onClick={(event) => { event.stopPropagation(); focusSuccessor(lastTileSuccessor(event.currentTarget)); onDelete(); }}>
              <I.archive />
            </button>
            <button type="button" className={buttons.tileAction} aria-label={`Expand tile ${index + 1}`} data-tip="Expand" data-tip-place="above-end" disabled={disabled} onClick={(event) => { event.stopPropagation(); event.currentTarget.focus({ preventScroll: true }); onOpen(); }}>
              <I.expand />
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}

export default ImageTile;
