import type { DoneTile } from '@atelier/shared';
import { useState } from 'react';
import { TellStoryAction, TileActionButton } from './TileActions';
import { useTileMedia } from '../../../hooks/useTileMedia';
import { I } from '../../icons/I';
import ClipFrame from '../ClipFrame';
import { Meta } from '../../Meta';
import { focusSuccessor, lastTileSuccessor } from '../../../lib/focusSuccessor';
import buttons from '../../../styles/buttons.module.css';
import styles from './index.module.css';

// Reveal is the loading→done handoff polish — only meaningful on the SSE-driven
// transition. History remounts (initial page load, fetchNextPage) re-mount
// ImageTile with completedAt many seconds in the past; suppressing the reveal
// there avoids blurring and desaturating every historical image.
const REVEAL_FRESHNESS_MS = 2000;
const HIGH_PRIORITY_IMAGE_PROPS = { fetchPriority: 'high' } as const;

interface ImageTileProps {
  tile: DoneTile;
  index: number;
  isAboveFold?: boolean;
  ratio: string;
  aspectRatio: string;
  seen?: boolean;
  /** The tile already stood here as a loading plate: no shell entrance, the develop alone marks completion. */
  entered?: boolean;
  disabled?: boolean;
  promptPreview?: string;
  /**
   * The last partial preview of a tile that streamed here as a loading plate.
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
  onChoose?: (() => void) | undefined;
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

function ImageTile({ tile, index, isAboveFold = false, ratio, aspectRatio, seen = false, entered = false, disabled = false, promptPreview, preview, onPreviewDone, videoSrc, canAnimate = false, canTellStory = false, canExtend = false, extending = false, canEdit = false, canCreateCard = false, creatingCard = false, onOpen, onChoose, onDownload, onDelete, onEdit, onAnimate, onTellStory, onExtend, onCreateCard }: ImageTileProps) {
  // Lazy initializer freezes the decision at mount — no re-evaluation per render.
  const [showReveal] = useState(() => Date.now() - tile.completedAt < REVEAL_FRESHNESS_MS);
  // Give SR users the prompt context the Lightbox already provides instead of
  // an index-only "Generated image 3".
  const promptContext = promptPreview ? `: ${promptPreview.slice(0, 80)}` : '';
  const {
    isVideo, mediaFailed, mediaAttempt, source, ready, attachImage, retryMedia, cached, poster, videoFailed,
  } = useTileMedia(tile, isAboveFold);
  const noun = isVideo ? 'video' : 'image';
  const showPreview = preview !== undefined && !isVideo && !mediaFailed;

  return (
    <div className={styles.tile} data-feed-tile={tile.id} data-seen={seen || entered ? 'true' : undefined}>
      <button
        type="button"
        data-choose-picture={onChoose ? '' : undefined}
        aria-label={mediaFailed ? `${isVideo ? 'Video' : 'Image'} ${index + 1} failed to load. Retry` : onChoose ? `Go to picture ${index + 1}${promptContext}` : `Open ${noun} ${index + 1}${promptContext}`}
        disabled={disabled}
        onClick={mediaFailed ? retryMedia : (event) => {
          event.currentTarget.focus({ preventScroll: true });
          (onChoose ?? onOpen)();
        }}
        className={styles.frame}
        data-media-failed={mediaFailed ? 'true' : undefined}
        data-media-ready={!mediaFailed && (isVideo || ready) ? 'true' : undefined}
        data-cached={cached ? 'true' : undefined}
        data-develop={showReveal && !seen ? 'true' : undefined}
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
            poster={poster}
            mediaKey={mediaAttempt}
            onMediaError={videoFailed}
          />
        ) : source !== undefined ? (
          <img
            key={`${source}:${mediaAttempt}`}
            ref={attachImage}
            {...(isAboveFold ? HIGH_PRIORITY_IMAGE_PROPS : {})}
            src={source}
            alt={`Generated image ${index + 1}${promptContext}`}
            loading={isAboveFold ? 'eager' : 'lazy'}
            decoding="async"
            draggable={false}
          />
        ) : null}
        {!isVideo && !mediaFailed && <div className={styles.reveal} aria-hidden="true" />}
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
