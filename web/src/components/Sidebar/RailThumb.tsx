import type { Batch } from '@atelier/shared';
import { useState } from 'react';
import { useCachedThumb } from '../../hooks/useCachedMedia';
import { useAtelierStore } from '../../store/atelier';
import { Silk } from '../Silk';

/**
 * A row's picture: the batch's first finished one, under silk until it has
 * loaded. A row that had its picture when it was mounted never wears silk, one
 * that loses its last picture waits again.
 */
export function RailThumb({ batch }: { batch: Batch }) {
  const ready = batch.tiles.filter((tile) => tile.status === 'done');
  const [cover, setCover] = useState<'on' | 'opening' | 'off'>(ready.length === 0 ? 'on' : 'off');
  // The tile whose image has painted, or could not from either source.
  const [settled, setSettled] = useState<string | null>(null);
  // An earlier tile may finish while the silk is drawn off: it takes over after.
  const shown = (cover === 'opening' ? ready.find((tile) => tile.id === settled) : undefined) ?? ready[0];
  const loaded = settled !== null && settled === shown?.id;
  if (shown === undefined ? cover !== 'on' : cover === 'opening' && !loaded) setCover('on');
  else if (cover === 'on' && loaded) setCover('opening');
  // The same thumbnail the feed tile shows, from the session media cache: the
  // rail and the feed share one download.
  const src = useCachedThumb(shown?.thumbUrl, shown?.url);
  // The furthest tile: the picture this row is likely to show first.
  const progress = useAtelierStore((state) => batch.tiles.reduce<number | undefined>((most, tile) => {
    const own = state.tileProgress[tile.id]?.progress;
    return own === undefined ? most : Math.max(most ?? 0, own);
  }, undefined));
  return (
    <>
      {shown !== undefined && (
        <img
          // Its own element per tile: right after a source changes, `complete`
          // still speaks of the picture before it.
          key={shown.id}
          src={src}
          alt=""
          width={44}
          height={44}
          loading="lazy"
          decoding="async"
          // The thumb fades in once decoded (CSS on data-loaded); a cached
          // image is already complete when it mounts and shows at once.
          ref={(image) => {
            if (image?.complete && image.naturalWidth > 0) setSettled(shown.id);
          }}
          data-loaded={loaded ? 'true' : undefined}
          onLoad={() => { setSettled(shown.id); }}
          onError={(event) => {
            if (event.currentTarget.getAttribute('src') !== shown.url) event.currentTarget.src = shown.url;
            else setSettled(shown.id);
          }}
        />
      )}
      {cover !== 'off' && (
        <Silk
          sheet={batch.id}
          tile="rail"
          awake={shown !== undefined || batch.status === 'running'}
          develop={progress}
          done={shown !== undefined}
          open={cover === 'opening'}
          onOpened={() => { setCover('off'); }}
        />
      )}
    </>
  );
}
