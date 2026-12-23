import { expect, test } from 'bun:test';
import { ReaderHandoff } from './readerPosition';

const view = { kind: 'collection', id: 'one' } as const;
const position = { view, q: 'harbour', batchId: 'batch', tileId: 'second', top: -20 };

test('a switch from the newest end overrides a remembered tile once in its own scope', () => {
  const reader = new ReaderHandoff();
  reader.save(position);
  reader.saveEnd(view, 'harbour');
  expect(reader.atEnd(view, ' harbour ')).toBe(true);
  expect(reader.atEnd(view, '')).toBe(false);
  expect(reader.atEnd({ kind: 'pinned' }, 'harbour')).toBe(false);
  expect(reader.take(view, 'harbour')).toBeNull();
  expect(reader.atEnd(view, 'harbour')).toBe(false);
});

test('a saved tile can seed the virtual window but only lands once', () => {
  const reader = new ReaderHandoff();
  reader.save(position);
  expect(reader.peek({ ...view }, ' harbour ')).toEqual(position);
  expect(reader.take(view, 'harbour')).toEqual(position);
  expect(reader.peek(view, 'harbour')).toBeNull();
  expect(reader.take(view, 'harbour')).toBeNull();
});

test('other views, searches and studio sessions cannot inherit the saved position', () => {
  const reader = new ReaderHandoff();
  for (const other of [{ ...view, id: 'two' }, { kind: 'pinned' }, { kind: 'unsorted' }] as const) {
    reader.save(position);
    expect(reader.take(other, 'harbour')).toBeNull();
    expect(reader.take(view, 'harbour')).toBeNull();
  }
  reader.save(position);
  expect(reader.take(view, 'other')).toBeNull();
  expect(reader.take(view, 'harbour')).toBeNull();
  reader.save(position);
  expect(new ReaderHandoff().take(view, 'harbour')).toBeNull();
  reader.save(null);
  expect(reader.take(view, 'harbour')).toBeNull();
});
