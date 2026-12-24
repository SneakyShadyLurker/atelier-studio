import { notifyManager, useQueryClient, type Query, type QueryClient } from '@tanstack/react-query';
import { useCallback, useSyncExternalStore } from 'react';
import { historyKeys } from '../api/history';
import type { HistoryData } from './historyCache';
import { isHistoryScope } from './historyRetention';
import { mergeWork, readJobs, workKey } from './workRegistry';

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

function aggregate(jobs: ReturnType<typeof mergeWork>): Work {
  const byModel = new Map<string, ActiveCounts>();
  for (const batch of jobs) {
    if (batch.status === 'done' || batch.status === 'accepted') continue;
    const count = batch.pending.length;
    const active = byModel.get(batch.modelId) ?? { runningTiles: 0, queuedTiles: 0, queuedBatches: 0 };
    if (batch.status === 'queued') {
      active.queuedTiles += count;
      active.queuedBatches++;
    } else active.runningTiles += count;
    byModel.set(batch.modelId, active);
  }
  return byModel.size ? { working: true, byModel } : idle;
}

// Small isolated controls can also run without the studio's registry.
const snapshots = new WeakMap<QueryClient, { source: readonly unknown[]; work: Work }>();
export function readActiveWork(client: QueryClient): Work {
  const jobs = readJobs(client);
  const source = jobs ?? client.getQueriesData<HistoryData>({ queryKey: historyKeys.all() }).map(([, data]) => data);
  const previous = snapshots.get(client);
  if (source.length === previous?.source.length &&
      source.every((data, index) => data === previous.source[index])) return previous.work;
  const work = aggregate(jobs ?? mergeWork(client));
  snapshots.set(client, { source, work });
  return work;
}

export function useActiveWork<T>(select: (work: Work) => T): T {
  const client = useQueryClient();
  const subscribe = useCallback((onChange: () => void) => {
    const notify = notifyManager.batchCalls(onChange);
    return client.getQueryCache().subscribe(event => {
      if (event.type !== 'updated' && event.type !== 'added' && event.type !== 'removed') return;
      const query = event.query as Query;
      if (query.queryKey[0] === workKey[0] || isHistoryScope(query)) notify();
    });
  }, [client]);
  return useSyncExternalStore(subscribe, () => select(readActiveWork(client)), () => select(idle));
}
