import type { DoneTile } from '@atelier/shared';
import { memo, useCallback, useLayoutEffect, useState, type CSSProperties } from 'react';
import type { Studio } from '../../app/useStudio';
import { sequenceMasterUrl } from '../../api/sequences';
import { isSequenceTail } from '../../lib/videoSequences';
import ClipFrame from '../../components/tile/ClipFrame';
import { useTileMedia } from '../../hooks/useTileMedia';
import { useAtelierStore } from '../../store/atelier';
import type { DownloadSignal } from './downloads';
import type { StripDriver } from './driver';
import type { StripItem } from './plan';
import { Failure, Rendering } from './SlitState';
import { timeLeft } from '../archive/timeLeft';
import { EmptyFrame } from './EmptyFrame';
import { pictureName, type Picture } from './useStripItems';
import styles from './Strip.module.css';

export interface MediaRetry {
  id: string;
  retry: () => void;
}

interface Media {
  downloads: DownloadSignal | true;
  front: boolean;
  onRetry: (value: MediaRetry | null) => void;
}

function MediaError({ id, retry, onRetry }: MediaRetry & Pick<Media, 'onRetry'>) {
  useLayoutEffect(() => {
    onRetry({ id, retry });
    return () => { onRetry(null); };
  }, [id, retry, onRetry]);
  return <span className={styles.mediaError}>Couldn’t load. Retry</span>;
}

interface PosterProps extends Media {
  tile: DoneTile;
  batch: Picture['batch'] | undefined;
  preview: string | undefined;
  develop: boolean;
  onDeveloped: () => void;
}

function Poster({ tile, batch, preview, front, downloads, onRetry, develop, onDeveloped }: PosterProps) {
  const {
    source, attachImage, ready, mediaFailed, mediaAttempt, isVideo, poster, retryMedia, videoFailed,
  } = useTileMedia(tile, front, downloads);
  if (mediaFailed) return front ? <MediaError id={tile.id} retry={retryMedia} onRetry={onRetry} /> : null;
  if (isVideo) return <>
    {poster && <img src={poster} alt="" draggable={false} decoding="async" />}
    {front && <ClipFrame front src={batch?.sequence?.masterStatus === 'ready' && isSequenceTail(batch)
      ? sequenceMasterUrl(batch.sequence.id) : tile.url} poster={poster} mediaKey={mediaAttempt} onMediaError={videoFailed} />}
  </>;
  return <div className={styles.print} data-ready={ready || undefined}>
    {preview && <img src={preview} alt="" draggable={false} data-partial="" />}
    {source && <img key={`${source}:${String(mediaAttempt)}`} ref={attachImage} src={source} alt=""
      draggable={false} decoding="async" data-develop={develop ? '' : undefined}
      onAnimationEnd={develop ? onDeveloped : undefined} />}
  </div>;
}

interface Props extends Media {
  moving: boolean;
  id: string;
  boundary: StripItem['boundary'];
  archiveTime?: number | undefined;
  showDraft: ((files: readonly File[]) => void) | undefined;
  hasDraft: boolean;
  batch: Picture['batch'] | undefined;
  index: number;
  driver: StripDriver;
  pagingError: boolean;
  isVideo: boolean;
  returnFocus: () => void;
  onAction: Studio['handleTileAction'];
}

export const Slit = memo(function Slit({ id, boundary, archiveTime, showDraft, hasDraft, batch, index, driver, front, moving, downloads, pagingError, isVideo, returnFocus, onAction, onRetry }: Props) {
  const register = useCallback((node: HTMLDivElement | null) => { driver.register(id, node); }, [driver, id]);
  const tile = batch?.tiles[index];
  // Terminal events can clear the stream before the final bytes arrive.
  const partial = useAtelierStore(state => tile?.status === 'loading' ? state.previews.get(id)?.url : undefined);
  const [preview, setPreview] = useState(partial);
  const [develop, setDevelop] = useState(tile?.status === 'loading');
  const onDeveloped = useCallback(() => {
    setPreview(undefined);
    setDevelop(false);
  }, []);
  if (partial && partial !== preview) setPreview(partial);
  const retention = archiveTime !== undefined && batch
    ? timeLeft(batch.createdAt, archiveTime).fraction : undefined;
  const label = batch && tile
    ? pictureName({ batch, tile, index })
    : boundary === 'draft' ? hasDraft ? 'Draft' : 'New' : pagingError ? 'Retry older pictures' : 'Loading older pictures';
  return <div ref={register} data-tile={id} data-feed-tile={tile?.id} data-batch-id={batch?.id}
    style={retention === undefined ? undefined : { '--retention': retention } as CSSProperties}
    data-state={tile?.status} role={tile && tile.status !== 'done' ? 'group' : 'img'} aria-label={label}
    className={boundary ? [styles.slit, styles.boundary].join(' ') : styles.slit}>
    {boundary === 'draft' && showDraft ? <EmptyFrame show={showDraft} /> : boundary && <span>{label}</span>}
    {batch && tile?.status === 'loading' && <Rendering batch={batch} tileId={id}
      isVideo={isVideo} preview={preview} moving={moving} front={front} returnFocus={returnFocus} />}
    {batch && tile?.status === 'failed' && <Failure batch={batch} tile={tile} front={front}
      returnFocus={returnFocus} onAction={onAction} />}
    {tile?.status === 'done' && <Poster batch={batch} downloads={downloads} tile={tile} preview={preview} front={front}
      develop={develop} onDeveloped={onDeveloped} onRetry={onRetry} />}
  </div>;
});
