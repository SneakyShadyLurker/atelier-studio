import type { Batch } from '@atelier/shared';
import { QueryClient, QueryObserver } from '@tanstack/react-query';
import { expect, test } from 'bun:test';
import { historyKeys } from '../api/history';
import { historyRefreshKeys } from '../api/historyRefresh';
import { collectionKeys } from '../api/collections';
import { readActiveWork } from './useActiveWork';
import { followWork, noteWorkEvent, noteWorkReceipt, refreshWork } from './workRegistry';

const collection = { kind: 'collection', id: 'night' } as const;
const pinned = { kind: 'pinned' } as const;

function row(id: string, status: Batch['status'], count: number): Batch {
  return {
    id, prompt: 'A pier at night', ratio: '1:1', createdAt: 1, pinned: true,
    collectionId: 'night', modelId: 'test', modelLabel: 'Test', status,
    tiles: Array.from({ length: count }, (_, n) => ({
      id: id + '-' + String(n), seed: n, status: 'loading' as const,
    })),
  };
}

function pages(...items: Batch[]) {
  return { pages: [{ items, nextCursor: null }], pageParams: [null] };
}

test('collection-only work appears without loading the default feed', () => {
  const client = new QueryClient();
  expect(readActiveWork(client).working).toBe(false);
  client.setQueryData(historyKeys.scoped(collection, ''), pages(row('clip', 'queued', 3)));
  const work = readActiveWork(client);
  expect(work.working).toBe(true);
  expect(work.byModel.get('test')).toEqual({ queuedTiles: 3, queuedBatches: 1, runningTiles: 0 });
  expect(client.getQueryData(historyKeys.list())).toBeUndefined();
  expect(readActiveWork(client)).toBe(work);
  client.clear();
  expect(readActiveWork(client).working).toBe(false);
});

test('canceling one queued picture never takes a slot before dispatch', () => {
  const client = new QueryClient();
  const stop = followWork(client);
  const queued = row('later', 'queued', 4);
  client.setQueryData(historyKeys.list(), pages(row('now', 'running', 4), queued));
  noteWorkEvent(client, queued.id, 'canceled', 'later-1');
  client.setQueryData(historyKeys.scoped(pinned, ''), pages(queued));
  expect(readActiveWork(client).byModel.get('test')).toEqual({ queuedTiles: 3, queuedBatches: 1, runningTiles: 4 });
  noteWorkEvent(client, queued.id, 'running');
  noteWorkEvent(client, 'now', 'done');
  expect(readActiveWork(client).byModel.get('test')).toEqual({ queuedTiles: 0, queuedBatches: 0, runningTiles: 3 });
  stop();
  client.clear();
});

test('a prefetched inventory counts unopened work and a sibling refetch retires it without another poll', async () => {
  const client = new QueryClient();
  const queryKey = collectionKeys.list();
  const queued = { id: 'later', modelId: 'test', pending: ['later-1', 'later-2'], status: 'queued' };
  client.setQueryData(queryKey, { activeWork: [queued] });
  const stop = followWork(client);
  expect(readActiveWork(client).byModel.get('test')).toEqual({ queuedTiles: 2, queuedBatches: 1, runningTiles: 0 });
  expect(client.getQueriesData({ queryKey: historyKeys.all() })).toHaveLength(0);
  client.setQueryData(historyKeys.scoped(pinned, ''), pages(row('later', 'queued', 2)));
  client.setQueryData(queryKey, { activeWork: [] });
  expect(readActiveWork(client).working).toBe(true);
  await client.query({ queryKey, queryFn: () => Promise.resolve({ activeWork: [] }) });
  expect(readActiveWork(client).working).toBe(false);
  stop();
  client.clear();
});

test('a late inventory retires unchanged work even when a preceding job left the list', async () => {
  const client = new QueryClient();
  const queryKey = collectionKeys.list();
  const activeWork = ['first', 'second', 'third'].map(id => ({
    id, modelId: 'test', pending: [id + '-1'], status: 'queued',
  }));
  client.setQueryData(queryKey, { activeWork });
  const stop = followWork(client);
  const loading = client.query({ queryKey, queryFn: () => Promise.resolve({ activeWork: [] }) });
  noteWorkEvent(client, 'first', 'done');
  noteWorkEvent(client, 'third', 'running');
  client.setQueryData(historyKeys.list(), pages());
  await loading;
  expect(readActiveWork(client).byModel.get('test')).toEqual({ queuedTiles: 0, queuedBatches: 0, runningTiles: 1 });
  stop();
  client.clear();
});

test('a Collections thumbnail still polls until a feed takes over the same work', async () => {
  const client = new QueryClient();
  const stop = followWork(client);
  const key = historyKeys.scoped(collection, '');
  const running = row('clip', 'running', 2);
  client.setQueryData(key, pages(running));
  const thumbnail = new QueryObserver(client, {
    queryKey: key, queryFn: () => Promise.reject(new Error('Unexpected thumbnail read')), staleTime: Infinity,
  }).subscribe(() => undefined);
  const reads: string[][] = [];
  const refresh = () => refreshWork(client, new AbortController().signal, targets => {
    reads.push([...targets.batchIds]);
    return Promise.resolve({ items: [running], missingBatchIds: [] });
  });
  await refresh();
  const feed = new QueryObserver(client, {
    queryKey: historyRefreshKeys.scoped(collection, ''), queryFn: () => Promise.resolve(null),
    initialData: null, staleTime: Infinity,
  }).subscribe(() => undefined);
  await refresh();
  feed();
  await refresh();
  expect(reads).toEqual([['clip'], ['clip']]);
  thumbnail();
  stop();
  client.clear();
});

test('a late empty inventory cannot erase work accepted while it was loading', async () => {
  const client = new QueryClient();
  const stop = followWork(client);
  const loading = client.query({ queryKey: collectionKeys.list(), queryFn: () => Promise.resolve({ activeWork: [] }) });
  noteWorkReceipt(client, 'new');
  client.setQueryData(historyKeys.list(), pages(row('new', 'running', 2)));
  await loading;
  expect(readActiveWork(client).byModel.get('test')?.runningTiles).toBe(2);
  stop();
  client.clear();
});

test('work survives a collected scope and a move to an unopened collection, then settles without a mirror', () => {
  const client = new QueryClient();
  const stop = followWork(client);
  const key = historyKeys.scoped(collection, '');
  const running = row('clip', 'running', 2);
  client.setQueryData(key, pages(running, row('later', 'queued', 3)));
  client.setQueryData(key, pages(running));
  // A move removes "later" from the only known page. The inactive query
  // itself is then collected, just as it is after five minutes away.
  client.removeQueries({ queryKey: key });
  expect(client.getQueriesData({ queryKey: historyKeys.all() })).toHaveLength(0);
  expect(readActiveWork(client).byModel.get('test')).toEqual({ queuedTiles: 3, queuedBatches: 1, runningTiles: 2 });
  noteWorkEvent(client, 'later', 'running');
  noteWorkEvent(client, 'clip', 'tile', 'clip-1');
  noteWorkEvent(client, 'clip', 'tile', 'clip-1');
  expect(readActiveWork(client).byModel.get('test')).toEqual({ queuedTiles: 0, queuedBatches: 0, runningTiles: 4 });
  noteWorkEvent(client, 'later', 'done');
  noteWorkEvent(client, 'clip', 'done');
  expect(readActiveWork(client).working).toBe(false);
  stop();
  client.clear();
});

test('a receipt without a stream recovers the server counts without loading a collection', async () => {
  const client = new QueryClient();
  const stop = followWork(client);
  noteWorkReceipt(client, 'clip');
  noteWorkReceipt(client, 'clip');
  await refreshWork(client, new AbortController().signal, targets => {
    expect(targets.batchIds).toEqual(['clip']);
    return Promise.resolve({ items: [row('clip', 'queued', 2)], missingBatchIds: [] });
  });
  expect(readActiveWork(client).byModel.get('test')).toEqual({ queuedTiles: 2, queuedBatches: 1, runningTiles: 0 });
  expect(client.getQueriesData({ queryKey: historyKeys.all() })).toHaveLength(0);
  stop();
  client.clear();
  expect(readActiveWork(client).working).toBe(false);
});

test('background refresh retires missing work and cannot revive a finished stream or stale Pinned copy', async () => {
  const client = new QueryClient();
  const stop = followWork(client);
  const running = row('clip', 'running', 2);
  const queued = row('later', 'queued', 3);
  client.setQueryData(historyKeys.scoped(collection, ''), pages(running, queued));
  client.setQueryData(historyKeys.scoped(pinned, ''), pages(running, queued));
  await refreshWork(client, new AbortController().signal, (targets, view, q) => {
    expect(view).toBeNull();
    expect(q).toBe('');
    expect(targets.batchIds).toEqual(['clip', 'later']);
    noteWorkEvent(client, 'clip', 'done');
    return Promise.resolve({ items: [running], missingBatchIds: ['later'] });
  });
  expect(readActiveWork(client).working).toBe(false);
  client.removeQueries({ queryKey: historyKeys.scoped(collection, '') });
  expect(readActiveWork(client).working).toBe(false);
  stop();
  client.clear();
});

test('mirrors in Pinned, searches and collections do not multiply counts', () => {
  const client = new QueryClient();
  const running = row('batch', 'running', 2);
  const queued = row('later', 'queued', 4);
  client.setQueryData(historyKeys.list(), pages({ ...row('still', 'running', 1), collectionId: null }));
  client.setQueryData(historyKeys.scoped(collection, ''), pages(running, queued));
  client.setQueryData(historyKeys.scoped(collection, 'pier'), pages(queued, running));
  client.setQueryData(historyKeys.scoped(pinned, ''), pages(running, queued));
  client.setQueryData(historyKeys.scoped(pinned, 'night'), pages({ ...running, status: 'queued' }));
  expect(readActiveWork(client).byModel.get('test')).toEqual({ runningTiles: 3, queuedTiles: 4, queuedBatches: 1 });
  client.clear();
});

test('finishing a mirrored batch clears its stale working indicator in either cache order', () => {
  for (const first of [true, false]) {
    const client = new QueryClient();
    const done = pages(row('clip', 'done', 0));
    const active = pages(row('clip', 'running', 1));
    client.setQueryData(historyKeys.scoped(collection, ''), first ? done : active);
    client.setQueryData(historyKeys.scoped(pinned, ''), first ? active : done);
    expect(readActiveWork(client).working).toBe(false);
    expect(readActiveWork(client).byModel.size).toBe(0);
    client.clear();
  }
});
