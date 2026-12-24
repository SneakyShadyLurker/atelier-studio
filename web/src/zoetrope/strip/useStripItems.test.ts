import { expect, test } from 'bun:test';
import type { Batch, Ratio } from '@atelier/shared';
import { useAtelierStore } from '../../store/atelier';
import { DRAFT, OLDER, adjacentPosters, openingPicture, sameStrip, stripContents, stripScope } from './useStripItems';
import { WINDOW_SIZE } from './plan';
import { localTarget } from './useStripFollow';

function batch(id: string, ratio: Ratio = '1:1'): Batch {
  return {
    id, prompt: 'A lighthouse in mist', ratio, modelId: 'local-test-alpha', modelLabel: 'Test Alpha',
    createdAt: 1, pinned: false, collectionId: null, status: 'running',
    tiles: [1, 2].map(n => ({ id: id + String(n), status: 'loading', seed: n })),
  };
}

const older = batch('a');
const recent = batch('b', '3:4');
const feed = stripContents([older, recent], true, '4:5');
const view = { kind: 'unsorted' } as const;

test('only the next window edges prepare local posters, never cold thumbnails or originals', () => {
  const history = stripContents(Array.from({ length: 100 }, (_, i): Batch => ({
    ...batch(String(i)),
    tiles: [{
      id: String(i), status: 'done', seed: i, completedAt: 1, mime: 'image/jpeg', ext: 'jpg',
      url: 'blob:original-' + String(i),
      ...(i === 17 ? {} : { thumbUrl: i === 82 ? '/cold.jpg' : 'blob:poster-' + String(i) }),
    }],
  })), false, '1:1');
  const from = (start: number) => adjacentPosters(history, history.items.slice(start, start + WINDOW_SIZE));
  const posters = (...ids: number[]) => ids.map(i => 'blob:poster-' + String(i));
  expect(from(20)).toEqual(posters(14, 15, 16, 18, 19, 80, 81, 83, 84));
  expect(from(0)).toEqual(posters(60, 61, 62, 63, 64));
  expect(from(41)).toEqual(posters(35, 36, 37, 38, 39, 40));
  expect(adjacentPosters(feed, feed.items)).toEqual([]);
});

test('reading order, empty frame and pending older pages are independent of tile status', () => {
  expect(feed.items.map(item => item.tileId)).toEqual([OLDER, 'a1', 'a2', 'b1', 'b2', DRAFT]);
  expect(feed.items.at(-1)?.ratio).toBe('4:5');
  const second = recent.tiles[1];
  if (!second) throw new Error('Missing fixture picture');
  expect(feed.pictures.get('b2')).toEqual({ batch: recent, tile: second, index: 1 });
  expect(feed.newest).toBe('b2');
  const empty = stripContents([], false, '1:1');
  expect(empty.items.map(item => item.tileId)).toEqual([DRAFT]);
  expect(empty.newest).toBe(DRAFT);
  const refreshed = stripContents([older, { ...recent, status: 'queued' }], true, '4:5');
  expect(sameStrip(feed.items, refreshed.items)).toBe(true);
  expect(sameStrip(feed.items, stripContents([older, batch('b')], true, '4:5').items)).toBe(false);
  expect(sameStrip(feed.items, stripContents([recent, older], true, '4:5').items)).toBe(false);
});

test('one switch takes precedence over a scoped position and missing pictures fall back within the batch', () => {
  const position = { view, q: '', batchId: 'a', tileId: 'a2', top: 0 };
  expect(openingPicture(feed, position, 'b1')).toBe('a2');
  expect(openingPicture(feed, { ...position, tileId: 'removed' }, 'b1')).toBe('a1');
  expect(openingPicture(feed, null, 'b1')).toBe('b1');
  expect(openingPicture(feed, null, 'removed')).toBe('b2');
  expect(openingPicture(feed, null, DRAFT)).toBe(DRAFT);
  expect(stripScope(view, '  fog ')).toBe(stripScope(view, 'fog'));
  expect(stripScope({ kind: 'collection', id: 'a' }, 'b:c')).not.toBe(stripScope({ kind: 'collection', id: 'a:b' }, 'c'));
});

test('follow only an accepted local id, including a read that beats the event stream', () => {
  const state = useAtelierStore.getState();
  const target = (row: typeof feed) => localTarget(row, useAtelierStore.getState().submittedBatchId);
  state.followSubmissions(true);
  state.followBatch('b');
  expect(target(feed)).toBeUndefined();
  state.noteSubmission('c');
  expect(target(feed)).toBeUndefined();
  state.followBatch('c');
  expect(target(feed)).toBeUndefined();
  const next = stripContents([older, recent, batch('c'), batch('d')], true, '1:1');
  for (const id of ['b', 'c', 'd']) {
    state.followBatch(id);
    expect(target(next)).toBe('c1');
  }
  state.followSubmissions(false);
  expect(target(next)).toBeUndefined();
  state.noteSubmission('d');
  expect(target(next)).toBeUndefined();
  state.clearFollowAnchor();
  state.followSubmissions(true);
  state.noteSubmission('d');
  expect(target(next)).toBe('d1');
  state.consumeSubmission('c');
  expect(target(next)).toBe('d1');
  state.consumeSubmission('d');
  expect(target(next)).toBeUndefined();
  state.noteSubmission('c');
  expect(target(next)).toBe('c1');
  state.followSubmissions(false);
});
