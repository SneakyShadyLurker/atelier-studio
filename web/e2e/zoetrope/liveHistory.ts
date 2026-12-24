import { isVideoMime, type Batch, type HistoryPage } from '@atelier/shared';
import type { InfiniteData, QueryClient } from '@tanstack/react-query';
import { historyKeys } from '../../src/api/history';
import { useAtelierStore } from '../../src/store/atelier';
import { stripScope } from '../../src/zoetrope/strip/useStripItems';
import { batches } from '../studio/fixture';
import { assets } from './proofAssets';

/** The same decoded artwork as the isolated benchmark, served as real
 * history through the studio fixture. Keep the validation and query path. */
export async function liveHistory(): Promise<Batch[]> {
  const scenario = new URLSearchParams(location.search).get('sequence');
  const sequence = scenario === 'actions' ? 'ready' : scenario;
  const tiles = await assets('video/mp4');
  if (scenario === 'actions') {
    // Serve the rig's own silent clip as the stored master and its download.
    const url = tiles[960]?.clip;
    if (!url) throw new Error('Missing fixture master');
    window.__stripMaster = await (await fetch(url)).blob();
  }
  const base = batches[3];
  if (!base) throw new Error('Missing fixture batch');
  useAtelierStore.getState().rememberStrip(stripScope({ kind: 'unsorted' }, ''), '960');
  return Array.from({ length: 500 }, (_, i) => ({
    ...base, id: String(i), createdAt: base.createdAt - (500 - i) * 1000,
    ...(i === 240 && (sequence === 'ready' || sequence === 'idle') && {
      sequenceIndex: 1,
      sequence: { id: 'strip-sequence', segmentCount: 2, totalDurationFrames: 248, masterStatus: sequence },
    }),
    tiles: tiles.slice(i * 4, i * 4 + 4).map(({ tileId, src, clip }) => ({
      id: tileId, status: 'done' as const, seed: Number(tileId), completedAt: base.createdAt,
      ...(clip
        ? { url: clip, thumbUrl: src, ext: 'mp4' as const, mime: 'video/mp4' as const }
        : { url: src, thumbUrl: src, ext: 'jpg' as const, mime: 'image/jpeg' as const }),
    })),
  }));
}

declare global {
  interface Window {
    __stripMaster?: Blob;
    __stripCounts?: () => { batches: number; pictures: number; clips: number };
  }
}

export function inspectLoaded(client: QueryClient) {
  window.__stripCounts = () => {
    const data = client.getQueryData<InfiniteData<HistoryPage<Batch>>>(historyKeys.list());
    const loaded = data?.pages.flatMap(page => page.items) ?? [];
    const pictures = loaded.flatMap(batch => batch.tiles);
    return {
      batches: loaded.length,
      pictures: new Set(pictures.map(tile => tile.id)).size,
      clips: pictures.filter(tile => tile.status === 'done' && isVideoMime(tile.mime)).length,
    };
  };
}
