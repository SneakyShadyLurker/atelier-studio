import { useMemo } from 'react';
import type { Batch, Ratio, Tile } from '@atelier/shared';
import type { AppView } from '../../store/atelier';
import type { ReaderPosition } from '../../lib/readerPosition';
import type { StripItem } from './plan';

export const DRAFT = ':draft';
export const OLDER = ':older';

export interface Picture {
  batch: Batch;
  tile: Tile;
  index: number;
}

export interface StripContents {
  items: StripItem[];
  pictures: Map<string, Picture>;
  firstInBatch: Map<string, string>;
  newest: string;
}

export function stripScope(view: AppView, q: string): string {
  return JSON.stringify([view.kind, view.kind === 'collection' ? view.id : null, q.trim()]);
}

/** useHistory has already put batches in reading order. Never reverse the
 * individual pictures. The two boundary cells don't belong to any batch. */
export function stripContents(batches: readonly Batch[], more: boolean, ratio: Ratio): StripContents {
  const items: StripItem[] = [];
  const pictures = new Map<string, Picture>();
  const firstInBatch = new Map<string, string>();
  if (more) items.push({ tileId: OLDER, batchId: OLDER, ratio: '3:4', boundary: 'older' });
  let newest = DRAFT;
  for (const batch of batches) {
    for (const [index, tile] of batch.tiles.entries()) {
      if (pictures.has(tile.id)) continue;
      pictures.set(tile.id, { batch, tile, index });
      if (!firstInBatch.has(batch.id)) firstInBatch.set(batch.id, tile.id);
      items.push({ tileId: tile.id, batchId: batch.id, ratio: batch.ratio });
      newest = tile.id;
    }
  }
  items.push({ tileId: DRAFT, batchId: DRAFT, ratio, boundary: 'draft' });
  return { items, pictures, firstInBatch, newest };
}

/** A one-shot switch or Collections jump wins over a remembered position.
 * If its picture disappeared, try the same batch before going to the end. */
export function openingPicture(feed: StripContents, handoff: ReaderPosition | null, saved?: string) {
  if (handoff) {
    return feed.pictures.get(handoff.tileId)?.batch.id === handoff.batchId
      ? handoff.tileId
      : feed.firstInBatch.get(handoff.batchId) ?? feed.newest;
  }
  return saved && (saved === DRAFT || feed.pictures.has(saved)) ? saved : feed.newest;
}

// Progress, preview and status changes are live picture data. They should
// never clear cached geometry or interrupt a gesture.
export function sameStrip(a: readonly StripItem[], b: readonly StripItem[]) {
  return a.length === b.length && a.every((item, index) => {
    const next = b[index];
    return item.tileId === next?.tileId && item.batchId === next.batchId && item.ratio === next.ratio;
  });
}

export function useStripItems(batches: readonly Batch[], more: boolean, ratio: Ratio) {
  return useMemo(() => stripContents(batches, more, ratio), [batches, more, ratio]);
}
