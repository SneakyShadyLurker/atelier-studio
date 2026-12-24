import type { Batch, CollectionsResponse } from '@atelier/shared';
import { useQuery, useQueryClient, type Query, type QueryClient } from '@tanstack/react-query';
import { useEffect } from 'react';
import { historyKeys } from '../api/history';
import { collectionKeys } from '../api/collections';
import { historyRefreshKeys, refreshHistory } from '../api/historyRefresh';
import type { HistoryData } from './historyCache';
import { isHistoryScope } from './historyRetention';
import { HISTORY_WRITE_MUTATION_KEY, lastHistoryWriteId } from './historyWrites';
import { getBatch } from './inFlightBatches';

// The session keeps unfinished ids across scope changes and page eviction.
// Prompts, media and full history pages stay in the normal history cache.
export const workKey = ['active-work'] as const;
interface Job {
  id: string;
  modelId: string;
  status: Batch['status'] | 'accepted';
  pending: readonly string[];
}
type Jobs = readonly Job[];

export function readJobs(client: QueryClient) {
  return client.getQueryData<Jobs>(workKey);
}

function job(batch: Batch): Job {
  const pending = batch.tiles.filter(tile => tile.status === 'loading').map(tile => tile.id);
  return { id: batch.id, modelId: batch.modelId, status: pending.length ? batch.status : 'done', pending };
}

// Progress is monotonic. A stale search or Pinned copy must not undo a
// dispatch or a terminal tile event, even after the freshest page is gone.
function later(current: Job | undefined, incoming: Job) {
  if (!current || current.status === 'accepted' || incoming.status === 'done') return incoming;
  if (current.status === 'done') return current;
  if (current.status !== incoming.status) return current.status === 'running' ? current : incoming;
  return current.pending.length <= incoming.pending.length ? current : incoming;
}

export function mergeWork(client: QueryClient, previous: Jobs = []): Jobs {
  const rows = new Map(previous.map(item => [item.id, item]));
  const writing = client.isMutating({ mutationKey: HISTORY_WRITE_MUTATION_KEY }) > 0;
  const live = new Set<string>();
  const finished = new Set<string>();
  for (const [, data] of client.getQueriesData<HistoryData>({ queryKey: historyKeys.all() })) {
    for (const page of data?.pages ?? []) {
      for (const batch of page.items) {
        if (batch.status === 'done') {
          finished.add(batch.id);
          continue;
        }
        live.add(batch.id);
        const current = rows.get(batch.id);
        // A pending DELETE can shrink a cached batch optimistically. Only
        // a receipt or a terminal event makes that reduction permanent.
        if (writing && current && current.status !== 'accepted') continue;
        rows.set(batch.id, later(current, job(batch)));
      }
    }
  }
  for (const [id, row] of rows) {
    // Keep a terminal marker only as long as a stale live mirror exists.
    if (finished.has(id) || row.status === 'done') {
      if (live.has(id)) rows.set(id, { ...row, status: 'done', pending: [] });
      else rows.delete(id);
    }
  }
  return [...rows.values()];
}

// A query write can copy unchanged rows when an earlier job leaves the list.
function unchanged(before: Job | undefined, row: Job) {
  return before === row || (before?.status === row.status && before.modelId === row.modelId &&
    before.pending.length === row.pending.length && before.pending.every((id, i) => row.pending[i] === id));
}

export function followWork(client: QueryClient) {
  const key = collectionKeys.list();
  // The initial collections query can finish before the studio mounts.
  // Later reads include work in unopened scopes, even on a sibling tab.
  let atRead = readJobs(client) ?? [];
  const reconcile = () => {
    const active = client.getQueryData<CollectionsResponse>(key)?.activeWork;
    if (!active) return;
    const found = new Map(active.map(row => [row.id, row]));
    const before = new Map(atRead.map(row => [row.id, row]));
    client.setQueryData<Jobs>(workKey, previous => {
      const current = new Map((previous ?? []).map(row => [row.id, row]));
      for (const [id, row] of current) {
        const fresh = found.get(id);
        if (fresh) current.set(id, later(row, fresh));
        else if (unchanged(before.get(id), row)) current.set(id, { ...row, status: 'done', pending: [] });
      }
      for (const row of active) {
        // A job that finished locally during the request stays finished.
        if (!current.has(row.id) && !before.has(row.id)) current.set(row.id, row);
      }
      return mergeWork(client, [...current.values()]);
    });
  };
  const sync = () => { client.setQueryData<Jobs>(workKey, previous => mergeWork(client, previous)); };
  sync();
  reconcile();
  return client.getQueryCache().subscribe(event => {
    if (event.type !== 'updated') return;
    const query = event.query as Query;
    if (isHistoryScope(query) && event.action.type === 'success') sync();
    if (query.queryKey[0] !== key[0] || query.queryKey[1] !== key[1]) return;
    if (event.action.type === 'fetch') atRead = readJobs(client) ?? [];
    // Optimistic collection reorders reuse an old response.
    if (event.action.type === 'success' && !event.action.manual) reconcile();
  });
}

// A receipt can outlive a failed events connection. Its id is enough to
// refresh it, but only the server row can tell us its pool and slot count.
export function noteWorkReceipt(client: QueryClient, id: string) {
  client.setQueryData<Jobs>(workKey, previous => !previous || previous.some(row => row.id === id)
    ? previous : [...previous, { id, status: 'accepted', modelId: '', pending: [] }]);
}

export function retireWork(client: QueryClient, ids: ReadonlySet<string>) {
  client.setQueryData<Jobs>(workKey, previous => previous?.map(row =>
    ids.has(row.id) ? { ...row, status: 'done', pending: [] } : row));
}

export function noteWorkEvent(client: QueryClient, id: string, event: 'running' | 'tile' | 'canceled' | 'done', tileId?: string) {
  client.setQueryData<Jobs>(workKey, previous => previous?.map(row => {
    if (row.id !== id || row.status === 'done') return row;
    if (row.status === 'accepted' && event !== 'done') return row;
    const pending = event === 'tile' || event === 'canceled' ? row.pending.filter(key => key !== tileId) : row.pending;
    if (event === 'done' || !pending.length) return { ...row, status: 'done', pending: [] };
    return { ...row, status: event === 'canceled' ? row.status : 'running', pending };
  }));
}

export async function refreshWork(client: QueryClient, signal: AbortSignal, read = refreshHistory) {
  const writing = () => client.isMutating({ mutationKey: HISTORY_WRITE_MUTATION_KEY }) > 0;
  if (writing()) return;
  const snapshot = readJobs(client) ?? [];
  const visible = new Set<string>();
  // Collections thumbnails observe history without polling it. Only an
  // enabled refresh for the same scope and search owns the feed's jobs.
  for (const [key] of client.getQueriesData({ queryKey: historyRefreshKeys.all(), type: 'active' })) {
    const data = client.getQueryData<HistoryData>([...historyKeys.all(), key[1]]);
    for (const page of data?.pages ?? []) for (const batch of page.items) visible.add(batch.id);
  }
  // The viewed feed has its own refresh. Local streams also report directly.
  const batchIds = snapshot.filter(row => row.status === 'accepted' ||
    (row.status !== 'done' && !visible.has(row.id) && !getBatch(row.id))).map(row => row.id);
  if (!batchIds.length) return;
  const epoch = lastHistoryWriteId(client);
  const response = await read({ batchIds, storyIds: [] }, null, '', signal);
  if (signal.aborted || writing() || epoch !== lastHistoryWriteId(client)) return;
  const missing = new Set(response.missingBatchIds);
  const updates = new Map(response.items.map(batch => [batch.id, job(batch)]));
  client.setQueryData<Jobs>(workKey, current => current && mergeWork(client, current.map(row => {
    if (missing.has(row.id)) return { ...row, status: 'done', pending: [] };
    const update = updates.get(row.id);
    return update ? later(row, update) : row;
  })));
}

export function useWorkRegistry() {
  const client = useQueryClient();
  // Keep the small registry observed through navigation, even while the
  // desk is unmounted. Only the boolean drives the refresh scheduler.
  const { data: active } = useQuery({
    queryKey: workKey, enabled: false, initialData: [] as Jobs,
    queryFn: ({ client: owner }) => Promise.resolve(mergeWork(owner, readJobs(owner))),
    select: (jobs: Jobs) => jobs.some(row => row.status !== 'done'),
  });
  useEffect(() => followWork(client), [client]);
  useQuery({
    queryKey: ['active-work-refresh'],
    enabled: active, staleTime: Infinity, initialData: null, gcTime: 0,
    refetchOnWindowFocus: 'always', refetchInterval: active ? 10_000 : false,
    retry: false,
    queryFn: async ({ signal, client: owner }) => {
      await refreshWork(owner, signal);
      return null;
    },
  });
}
