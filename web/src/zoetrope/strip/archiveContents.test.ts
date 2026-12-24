import { expect, test } from 'bun:test';
import type { ArchivedTile } from '@atelier/shared';
import { DRAFT, OLDER, archiveContents, stripScope } from './useStripItems';

function archived(id: string, batchId: string, archivedAt: number): ArchivedTile {
  return {
    id, batchId, archivedAt, completedAt: 1, prompt: 'At the shore', modelLabel: 'Test Alpha',
    ratio: '4:5', status: 'done', seed: 1, mime: 'image/jpeg', ext: 'jpg', url: '/test/' + id,
  };
}

test('different archive dates stay separate even for pictures from the same batch', () => {
  const page = [
    archived('a3', 'a', 30), archived('b1', 'b', 20),
    archived('a1', 'a', 10), archived('a2', 'a', 10),
  ];
  const feed = archiveContents(page, true);
  expect(feed.items.map(item => item.tileId)).toEqual([OLDER, 'a1', 'a2', 'b1', 'a3']);
  expect(feed.newest).toBe('a3');
  expect(feed.pictures.get('a1')?.batch.createdAt).toBe(10);
  expect(feed.pictures.get('a2')?.batch.tiles.map(tile => tile.id)).toEqual(['a1', 'a2']);
  expect(feed.pictures.get('a3')?.batch.createdAt).toBe(30);
  expect(feed.pictures.get('a3')?.batch.tiles.map(tile => tile.id)).toEqual(['a3']);
  expect(archiveContents(page, false).items.some(item => item.tileId === DRAFT || item.tileId === OLDER)).toBe(false);
});

test('each archive remembers its position independently of search and the live collection', () => {
  const archive = stripScope({ kind: 'archive', scope: { kind: 'collection', id: 'a' } }, '');
  expect(archive).toBe(stripScope({ kind: 'archive', scope: { kind: 'collection', id: 'a' } }, 'shore'));
  expect(archive).not.toBe(stripScope({ kind: 'collection', id: 'a' }, ''));
  expect(archive).not.toBe(stripScope({ kind: 'archive', scope: { kind: 'collection', id: 'b' } }, ''));
  expect(archive).not.toBe(stripScope({ kind: 'archive', scope: { kind: 'pinned' } }, ''));
});
