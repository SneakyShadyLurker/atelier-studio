import { isVideoMime, type DoneTile } from '@atelier/shared';
import { useCallback } from 'react';
import ClipFrame from '../../components/tile/ClipFrame';
import { useCachedThumb } from '../../hooks/useCachedMedia';
import type { StripDriver } from './driver';
import type { StripItem } from './plan';
import type { Picture } from './useStripItems';
import styles from './Strip.module.css';

function Poster({ tile, front }: { tile: DoneTile; front: boolean }) {
  const src = useCachedThumb(tile.thumbUrl, isVideoMime(tile.mime) ? undefined : tile.url);
  return <>
    {src && <img src={src} alt="" draggable={false} decoding="async" />}
    {front && isVideoMime(tile.mime) && <ClipFrame front src={tile.url} poster={src} />}
  </>;
}

interface Props {
  item: StripItem;
  picture: Picture | undefined;
  driver: StripDriver;
  front: boolean;
  pagingError: boolean;
}

export function Slit({ item, picture, driver, front, pagingError }: Props) {
  const id = item.tileId;
  const register = useCallback((node: HTMLDivElement | null) => { driver.register(id, node); }, [driver, id]);
  const label = picture
    ? 'Picture ' + String(picture.index + 1) + ' of ' + String(picture.batch.tiles.length) + ', ' + picture.batch.prompt.slice(0, 80)
    : item.boundary === 'draft' ? 'New' : pagingError ? 'Retry older pictures' : 'Loading older pictures';
  return <div
    ref={register} data-tile={id} data-feed-tile={picture?.tile.id} data-batch-id={picture?.batch.id} role="img" aria-label={label}
    className={item.boundary ? [styles.slit, styles.boundary].join(' ') : styles.slit}>
    {item.boundary && <span>{label}</span>}
    {picture?.tile.status === 'done' && <Poster tile={picture.tile} front={front} />}
  </div>;
}
