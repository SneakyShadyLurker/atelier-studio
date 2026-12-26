import { afterEach, describe, expect, test } from 'bun:test';
import { heldReaderTile, readReaderTile, readerTileReturn } from './readerTile';

function box(element: HTMLElement, top: number, height: number): HTMLElement {
  element.getBoundingClientRect = () => new DOMRect(0, top, 100, height);
  return element;
}

/** A row of `tiles`, each 100px tall, at `top`; `columns` side by side. */
function row(id: string, top: number, tiles: number, columns = 1): HTMLElement {
  const element = box(document.createElement('section'), top, Math.ceil(tiles / columns) * 100);
  element.dataset.batchId = id;
  for (let index = 0; index < tiles; index += 1) {
    const tile = box(document.createElement('div'), top + Math.floor(index / columns) * 100, 100);
    tile.dataset.feedTile = `${id}-${String(index)}`;
    element.append(tile);
  }
  document.body.append(element);
  return element;
}

const scroller = () => box(document.createElement('div'), 0, 640);

describe('the reader\'s tile', () => {
  afterEach(() => { document.body.replaceChildren(); });

  test('is the first one still in view, with how far it is past the edge', () => {
    const cache = new Map<unknown, Element>([['a', row('a', -130, 3)]]);
    expect(readReaderTile(scroller(), [{ key: 'a', end: 300 }], cache)).toEqual({ key: 'a', tileId: 'a-1', offset: 100, below: 0, past: 0.3 });
  });

  test('is not read from the next row while the one at the edge has yet to mount', () => {
    const cache = new Map<unknown, Element>([['b', row('b', 200, 2)]]);
    expect(readReaderTile(scroller(), [{ key: 'a', end: 200 }, { key: 'b', end: 400 }], cache)).toBeNull();
  });

  test('keeps its identity beside a neighbour that now comes first', () => {
    const upright = new Map<unknown, Element>([['a', row('a', -130, 2)]]);
    const tile = readReaderTile(scroller(), [{ key: 'a', end: 200 }], upright);
    expect(tile?.tileId).toBe('a-1');
    const onSide = new Map<unknown, Element>([['a', row('a', -30, 2, 2)]]);
    expect(heldReaderTile(tile, scroller(), onSide)).toMatchObject({ tileId: 'a-1', offset: 0, past: 0.3 });
    expect(heldReaderTile(tile, scroller(), new Map([['a', row('a', -80, 2, 2)]]))).toBeNull();
    expect(heldReaderTile(tile, scroller(), new Map())).toBeNull();
  });

  test('says how far to scroll back, and where it lies in its row now', () => {
    const tile = readReaderTile(scroller(), [{ key: 'a', end: 300 }], new Map([['a', row('a', -130, 3)]]));
    if (!tile) throw new Error('no tile');
    const back = readerTileReturn(tile, scroller(), row('a', 50, 3, 2));
    expect(back?.shift).toBeCloseTo(80);
    expect(back?.tile).toMatchObject({ tileId: 'a-1', offset: 0, past: 0.3 });
    expect(readerTileReturn(tile, scroller(), row('a', 0, 1))).toBeNull();
  });
});
