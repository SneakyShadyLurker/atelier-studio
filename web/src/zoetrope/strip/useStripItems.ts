import { useMemo } from 'react';
import type { ArchivedTile, Batch, Ratio, Tile } from '@atelier/shared';
import { captionText } from '../../lib/captionText';
import { batchPromptLabel } from '../../lib/queueLabel';
import type { AppView } from '../../store/atelier';
import type { ReaderPosition } from '../../lib/readerPosition';
import { getMediaSnapshot, isMediaCacheable } from '../../lib/mediaCache';
import { WINDOW_SIZE, type StripItem } from './plan';
import { enteringWindow } from './posters';

export const DRAFT = ':draft';
export const OLDER = ':older';

export interface Picture {
  batch: Batch;
  tile: Tile;
  index: number;
}

export function promptSummary(batch: Batch) {
  return (captionText(batch.prompt) ?? batchPromptLabel(batch)).slice(0, 80);
}

export function pictureName({ batch, index }: Picture) {
  return 'Picture ' + String(index + 1) + ' of ' + String(batch.tiles.length) + ', ' + promptSummary(batch);
}

export interface StripContents {
  items: StripItem[];
  pictures: Map<string, Picture>;
  firstInBatch: Map<string, string>;
  newest: string;
}

export function stripScope(view: AppView, q: string): string {
  if (view.kind === 'archive') return JSON.stringify(['archive', view.scope.kind, view.scope.kind === 'collection' ? view.scope.id : null]);
  return JSON.stringify([view.kind, view.kind === 'collection' ? view.id : null, q.trim()]);
}

/** useHistory has already put batches in reading order. Never reverse the
 * individual pictures. The two boundary cells don't belong to any batch. */
export function stripContents(batches: readonly Batch[], more: boolean, ratio: Ratio | null): StripContents {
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
  if (ratio) items.push({ tileId: DRAFT, batchId: DRAFT, ratio, boundary: 'draft' });
  return { items, pictures, firstInBatch, newest };
}

/** The API pages newest events first but returns siblings within an
 * event in picture order. Reverse the events only. Archiving another
 * picture of an older batch later is a separate event on this timeline. */
export function archiveContents(rows: readonly ArchivedTile[], more: boolean): StripContents {
  const events: Batch[] = [];
  for (const tile of rows) {
    const last = events.at(-1);
    if (last?.id === tile.batchId && last.createdAt === tile.archivedAt) {
      events[events.length - 1] = { ...last, tiles: [...last.tiles, tile] };
    } else {
      events.push({
        id: tile.batchId, prompt: tile.prompt, ratio: tile.ratio, modelId: 'archive',
        modelLabel: tile.modelLabel, createdAt: tile.archivedAt, collectionId: null,
        pinned: false, status: 'done', tiles: [tile],
      });
    }
  }
  return stripContents(events.reverse(), more, null);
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

// On a one-picture step across either buffer, which thumbnails would enter
// the window? Only prepare bytes we already have. Reading a cached object
// URL never starts a download or retains the original in the media cache.
export function adjacentPosters(feed: StripContents, mounted: readonly StripItem[]) {
  const first = mounted[0];
  if (!first || mounted.length < WINDOW_SIZE || feed.items.length <= WINDOW_SIZE) return [];
  const start = feed.items.findIndex(item => item.tileId === first.tileId);
  const urls: string[] = [];
  for (const item of enteringWindow(feed.items, start)) {
    const tile = feed.pictures.get(item.tileId)?.tile;
    if (tile?.status !== 'done' || !tile.thumbUrl) continue;
    const url = tile.thumbUrl;
    const local = isMediaCacheable(url) ? getMediaSnapshot(url)?.src : url;
    if (local) urls.push(local);
  }
  return urls;
}

export function useStripItems(batches: readonly Batch[], more: boolean, ratio: Ratio) {
  return useMemo(() => stripContents(batches, more, ratio), [batches, more, ratio]);
}
