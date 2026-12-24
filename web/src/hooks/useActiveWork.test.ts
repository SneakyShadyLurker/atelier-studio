import type { Batch } from '@atelier/shared';
import { QueryClient } from '@tanstack/react-query';
import { expect, test } from 'bun:test';
import { historyKeys } from '../api/history';
import { readActiveWork } from './useActiveWork';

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
