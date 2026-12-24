import type { DoneTile } from '@atelier/shared';
import type { RefObject } from 'react';
import { useCachedThumb } from '../../hooks/useCachedMedia';
import styles from './FrontLight.module.css';

/** What the front picture does to the room: its colours on the concrete
 * beside it and its reflection on the floor. The strip places both once, at
 * rest, through --front-x, --front-w and --front-h on the place below. */
function Glow({ tile, moving }: { tile: DoneTile; moving: boolean }) {
  const source = useCachedThumb(tile.thumbUrl, tile.mime.startsWith('video/') ? undefined : tile.url);
  if (!source) return null;
  return <div key={tile.id} className={styles.light} data-moving={moving || undefined} aria-hidden="true">
    <div className={styles.wash}><div className={styles.spill}><img src={source} alt="" decoding="async" /></div></div>
    <div className={styles.mirror}><img src={source} alt="" decoding="async" /></div>
  </div>;
}

/** The place outlives the picture. Its own style carries the position, so a
 * step restyles this light and nothing else on the page. */
export function FrontLight({ place, tile, moving }: { place: RefObject<HTMLDivElement | null>; tile: DoneTile | undefined; moving: boolean }) {
  return <div ref={place} className={styles.place} aria-hidden="true">{tile && <Glow tile={tile} moving={moving} />}</div>;
}
