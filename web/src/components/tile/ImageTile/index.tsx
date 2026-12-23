import type { DoneTile } from '@atelier/shared';
import { useState } from 'react';
import { PictureActions, type PictureActionsProps } from './TileActions';
import { useTileMedia } from '../../../hooks/useTileMedia';
import { I } from '../../icons/I';
import ClipFrame from '../ClipFrame';
import { Meta } from '../../Meta';
import styles from './index.module.css';

// Reveal is the loading→done handoff polish — only meaningful on the SSE-driven
// transition. History remounts (initial page load, fetchNextPage) re-mount
// ImageTile with completedAt many seconds in the past; suppressing the reveal
// there avoids blurring and desaturating every historical image.
const REVEAL_FRESHNESS_MS = 2000;
const HIGH_PRIORITY_IMAGE_PROPS = { fetchPriority: 'high' } as const;

interface ImageTileProps extends PictureActionsProps {
  tile: DoneTile;
  isAboveFold?: boolean;
  ratio: string;
  aspectRatio: string;
  seen?: boolean;
  /** The tile already stood here as a loading plate: no shell entrance, the develop alone marks completion. */
  entered?: boolean;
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
  onChoose?: (() => void) | undefined;
}

function ImageTile({ tile, index, isAboveFold = false, ratio, aspectRatio, seen = false, entered = false, disabled = false, promptPreview, preview, onPreviewDone, videoSrc, onOpen, onChoose, ...actions }: ImageTileProps) {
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
            <PictureActions {...actions} index={index} isVideo={isVideo} disabled={disabled} onOpen={onOpen} />
          </div>
        </div>
      </div>
    </div>
  );
}

export default ImageTile;
