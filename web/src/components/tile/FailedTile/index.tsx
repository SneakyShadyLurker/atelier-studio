import type { Tile, TileErrorCategory } from '@atelier/shared';
import type { CSSProperties } from 'react';
import { I } from '../../icons/I';
import { moderationCopy, useModerationNotice } from '../../../lib/moderationNotice';
import { focusSuccessor, lastTileSuccessor } from '../../../lib/focusSuccessor';
import styles from './index.module.css';

interface FailedTileProps {
  tile: Extract<Tile, { status: 'failed' }>;
  aspectRatio: string;
  seen?: boolean;
  /** The tile already stood here as a loading plate: no shell entrance. */
  entered?: boolean;
  disabled?: boolean;
  onRetry: () => void;
  onDismiss: () => void;
}

type FailureBucket = 'content-policy' | 'rejected' | 'connection' | 'server' | 'unavailable';

function classifyFailure(error: TileErrorCategory): FailureBucket {
  switch (error) {
    case 'content-policy violation':
      return 'content-policy';
    case 'upstream rejected':
      return 'rejected';
    case 'connection lost':
    case 'client disconnected':
    case 'timed out':
    case 'interrupted':
      return 'connection';
    case 'internal error':
    case 'unsupported format':
      return 'server';
    case 'service unavailable':
      return 'unavailable';
    default: {
      const _exhaustive: never = error;
      return 'server';
    }
  }
}

function failureMessage(bucket: FailureBucket): string {
  switch (bucket) {
    case 'content-policy':
      return 'The model refused this prompt. Reword it in the composer and run a new generation.';
    case 'rejected':
      return 'The image service rejected this request. Try a different prompt or try again in a moment.';
    case 'connection':
      return 'The connection to the image service dropped before the image arrived. Please try again.';
    case 'server':
      return 'Something went wrong on our end. Please try again.';
    case 'unavailable':
      return 'The image service is temporarily unavailable. Please try again in a moment.';
  }
}

export function failureInfo(tile: FailedTileProps['tile']) {
  const bucket = classifyFailure(tile.error);
  const showRetry = bucket !== 'content-policy';
  const moderation = tile.moderation;
  const copy = moderation ? moderationCopy(moderation) : null;
  return {
    showRetry, moderation, title: copy?.title,
    message: copy ? `${copy.label}. ${copy.delivery}.` : failureMessage(bucket),
  };
}

function FailedTile({ tile, aspectRatio, seen = false, entered = false, disabled = false, onRetry, onDismiss }: FailedTileProps) {
  const { showRetry, moderation, title, message } = failureInfo(tile);
  return (
    <div className={styles.tile} data-feed-tile={tile.id} data-seen={seen || entered ? 'true' : undefined} data-entered={entered ? 'true' : undefined} data-moderation={moderation ? 'true' : undefined}>
      {/* The ratio travels as a custom property so the phone layout can drop
          the image footprint (the tile collapses to its content there). */}
      <div className={styles.frame} style={{ '--tile-ratio': aspectRatio } as CSSProperties}>
        <div className={styles.body}>
          <div className={styles.icon}>
            <I.alert />
          </div>
          <div className={styles.title}>{title ?? 'Generation failed'}</div>
          <div className={styles.message}>{message}</div>
          <div className={styles.actions}>
            {moderation ? (
              <button className={styles.mini} type="button" onClick={() => { useModerationNotice.getState().show(moderation); }}>
                Details
              </button>
            ) : null}
            {showRetry ? (
              <button className={styles.mini} type="button" aria-label="Retry failed tile" disabled={disabled} onClick={onRetry}>
                <I.reroll />
                Retry
              </button>
            ) : null}
            <button className={styles.mini} type="button" aria-label="Dismiss failed tile" disabled={disabled} onClick={(event) => { focusSuccessor(lastTileSuccessor(event.currentTarget)); onDismiss(); }}>
              <I.close />
              Dismiss
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}

export default FailedTile;
