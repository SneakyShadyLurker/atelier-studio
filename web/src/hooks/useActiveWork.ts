import type { Batch } from '@atelier/shared';
import { notifyManager, useQueryClient, type Query, type QueryClient } from '@tanstack/react-query';
import { useCallback, useSyncExternalStore } from 'react';
import { historyKeys } from '../api/history';
import type { HistoryData } from './historyCache';
import { isHistoryScope } from './historyRetention';

export interface ActiveCounts {
  runningTiles: number;
  queuedTiles: number;
  queuedBatches: number;
}

interface Work {
  working: boolean;
  byModel: ReadonlyMap<string, ActiveCounts>;
}

const idle: Work = { working: false, byModel: new Map() };

function loading(batch: Batch) {
  return batch.tiles.reduce((n, tile) => n + Number(tile.status === 'loading'), 0);
}

// A background scope can lag the stream. Prefer the completed row, or the
// running mirror with the fewest outstanding tiles, regardless of tab order.
function later(current: Batch, other: Batch) {
  if (current.status === 'done') return current;
  if (other.status === 'done') return other;
  if (current.status === 'queued') return other;
  if (other.status === 'queued') return current;
  return loading(current) <= loading(other) ? current : other;
}

function aggregate(scopes: readonly HistoryData[]): Work {
  const unique = new Map<string, Batch>();
  for (const scope of scopes) {
    for (const page of scope.pages) {
      for (const batch of page.items) {
        const current = unique.get(batch.id);
        unique.set(batch.id, current ? later(current, batch) : batch);
      }
    }
  }
  const byModel = new Map<string, ActiveCounts>();
  for (const batch of unique.values()) {
    if (batch.status !== 'running' && batch.status !== 'queued') continue;
    const count = loading(batch);
    if (!count && batch.status === 'running') continue;
    const active = byModel.get(batch.modelId) ?? { runningTiles: 0, queuedTiles: 0, queuedBatches: 0 };
    if (batch.status === 'queued') {
      active.queuedTiles += count;
      active.queuedBatches++;
    } else active.runningTiles += count;
    byModel.set(batch.modelId, active);
  }
  return byModel.size ? { working: true, byModel } : idle;
}

// Shared by the slot indicator and Composer. TanStack replaces page data
// immutably. A notification about observers or a fetch in flight can use
// exactly the same snapshot, without walking a long history on every read.
const snapshots = new WeakMap<QueryClient, { scopes: HistoryData[]; work: Work }>();
export function readActiveWork(client: QueryClient): Work {
  const scopes = client.getQueriesData<HistoryData>({ queryKey: historyKeys.all() })
    .flatMap(([, data]) => data ? [data] : []);
  const previous = snapshots.get(client);
  if (scopes.length === previous?.scopes.length &&
      scopes.every((data, index) => data === previous.scopes[index])) return previous.work;
  const work = aggregate(scopes);
  snapshots.set(client, { scopes, work });
  return work;
}

export function useActiveWork<T>(select: (work: Work) => T): T {
  const client = useQueryClient();
  const subscribe = useCallback((onChange: () => void) => {
    const notify = notifyManager.batchCalls(onChange);
    return client.getQueryCache().subscribe(event => {
      if (event.type !== 'updated' && event.type !== 'added' && event.type !== 'removed') return;
      if (isHistoryScope(event.query as Query)) notify();
    });
  }, [client]);
  return useSyncExternalStore(subscribe, () => select(readActiveWork(client)), () => select(idle));
}
