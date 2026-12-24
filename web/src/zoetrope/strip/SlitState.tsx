import type { Batch, Tile } from '@atelier/shared';
import { useLayoutEffect, useRef, type CSSProperties } from 'react';
import { refImageThumbUrl } from '../../api/uploads';
import type { Studio } from '../../app/useStudio';
import { I } from '../../components/icons/I';
import { failureInfo } from '../../components/tile/FailedTile';
import { elapsedLabel, hasSteps, useLoadingFrame } from '../../components/tile/LoadingTile/body';
import { useTileCancellation } from '../../components/tile/TilePlaceholder';
import { useNowTick } from '../../hooks/useNowTick';
import { useDownload } from '../../hooks/useTileMedia';
import { useModerationNotice } from '../../lib/moderationNotice';
import { queueLabel } from '../../lib/queueLabel';
import { describeEta, formatEta, isFinishing, remainingMs } from '../../lib/stepEta';
import { stopFollowing } from './useStripFollow';
import styles from './SlitState.module.css';

interface Actions {
  front: boolean;
  batch: Batch;
  returnFocus: () => void;
}

interface Loading extends Actions {
  tileId: string;
  isVideo: boolean;
  preview: string | undefined;
  moving: boolean;
}

function Cancel({ batch, tileId, returnFocus }: Pick<Loading, 'batch' | 'tileId' | 'returnFocus'>) {
  const { canceling, triggerCancel, onKeyDown } = useTileCancellation(batch.id, tileId, returnFocus);
  const button = useRef<HTMLButtonElement>(null);
  useLayoutEffect(() => {
    const node = button.current;
    return () => {
      if (node && node === document.activeElement) returnFocus();
    };
  }, [returnFocus]);
  return <button ref={button} type="button" className={styles.cancel} aria-label="Cancel generation"
    data-tip={canceling ? 'Canceling…' : 'Cancel generation'} data-tip-place="below-end"
    aria-busy={canceling || undefined} onKeyDown={onKeyDown}
    onClick={event => { event.stopPropagation(); triggerCancel(event.currentTarget); }}>
    <I.close />
  </button>;
}

export function Rendering({ batch, tileId, isVideo, preview, moving, front, returnFocus }: Loading) {
  const source = useDownload(isVideo && batch.i2vSourceUploadId ? refImageThumbUrl(batch.i2vSourceUploadId) : undefined, moving);
  const { progress, backdrop, pass } = useLoadingFrame(batch.id, tileId, isVideo, source);
  const partial = preview ?? backdrop;
  const now = useNowTick();
  const elapsed = elapsedLabel(now, batch.startedAt ?? batch.createdAt, isVideo);
  const queued = batch.status === 'queued';
  const finishing = progress && isFinishing(progress);
  const eta = progress && !finishing ? remainingMs(progress, now) : null;
  const amount = progress?.progress ?? Math.min(0.9, ((pass ?? 0) + 1) / 6);
  const percent = Math.round(amount * 100);
  const readout = queued ? queueLabel(batch.queueLengthAhead) : finishing ? 'Finishing'
    : hasSteps(progress) ? `${progress.pass > 1 ? 'Refine ' : ''}${String(progress.step)} of ${String(progress.totalSteps)}`
    : progress ? String(percent) + '%' : 'Rendering';
  return <>
    {!queued && <>
      {partial && <img src={partial} draggable={false} alt="" data-partial="" />}
      <div className={styles.slats} data-preview={partial ? '' : undefined}
        style={{ '--opening': amount } as CSSProperties} />
    </>}
    <div className={styles.readout} role={progress && !queued ? 'progressbar' : undefined}
      aria-label={progress && !queued ? 'Generation progress' : undefined}
      aria-valuenow={progress && !queued ? percent : undefined}
      aria-valuetext={progress && !queued ? readout + (eta === null ? '' : ', ' + describeEta(eta)) : undefined}>
      <span>{readout}</span>
      {!queued && !finishing && <span>{eta === null ? elapsed : formatEta(eta)}</span>}
    </div>
    {front && <Cancel batch={batch} tileId={tileId} returnFocus={returnFocus} />}
  </>;
}

interface Failed extends Actions {
  tile: Extract<Tile, { status: 'failed' }>;
  onAction: Studio['handleTileAction'];
}

export function Failure({ tile, batch, front, returnFocus, onAction }: Failed) {
  const { title, message, showRetry, moderation } = failureInfo(tile);
  const content = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const node = content.current;
    const frame = node?.parentElement;
    if (!front || !node || !frame) return;
    // The container query suppresses small-frame copy. Check actual fit
    // too, since larger text or extra actions can overflow a taller frame.
    const place = () => {
      node.removeAttribute('data-reason-below');
      const hidden = !node.querySelector('p')?.offsetHeight;
      node.toggleAttribute('data-reason-below', hidden || node.offsetHeight > frame.clientHeight);
    };
    place();
    // Moving the message into the desk can itself resize the strip. Let
    // the frame observer finish this delivery before changing its parent.
    let pending = 0;
    const observer = new ResizeObserver(() => {
      cancelAnimationFrame(pending);
      pending = requestAnimationFrame(place);
    });
    observer.observe(frame);
    return () => {
      observer.disconnect();
      cancelAnimationFrame(pending);
      node.removeAttribute('data-reason-below');
    };
  }, [front, message]);
  return <div ref={content} className={styles.failure}>
    <strong>{title ?? 'Didn’t render'}</strong>
    <p>{message}</p>
    {front && <div>
      {moderation && <button type="button" aria-label="Details" data-tip="Details"
        onClick={event => {
          stopFollowing();
          event.currentTarget.focus({ preventScroll: true });
          useModerationNotice.getState().show(moderation);
        }}><I.info /><span>Details</span></button>}
      {showRetry && <button type="button" aria-label="Retry failed tile" data-tip="Retry"
        onClick={() => { returnFocus(); onAction('retry', batch, tile); }}><I.reroll /><span>Retry</span></button>}
      <button type="button" aria-label="Dismiss failed tile" data-tip="Dismiss"
        onClick={() => { returnFocus(); onAction('dismiss', batch, tile); }}><I.close /><span>Dismiss</span></button>
    </div>}
  </div>;
}
