/** The first tile the reader sees, recorded as they scroll: what the feed holds still. */
export interface ReaderTile {
  readonly key: string;
  readonly tileId: string;
  /** Its top inside its row. */
  readonly offset: number;
  /** Where it stood in the scroller: px below its top edge, or past it the part of its own height. */
  readonly below: number;
  readonly past: number;
}

function readReaderTileFromRow(scrollerTop: number, row: HTMLElement): ReaderTile | null {
  const rowRect = row.getBoundingClientRect();
  if (rowRect.bottom <= scrollerTop) return null;
  const key = row.dataset.batchId;
  if (!key) return null;
  for (const tile of row.querySelectorAll<HTMLElement>('[data-feed-tile]')) {
    const tileRect = tile.getBoundingClientRect();
    if (tileRect.bottom <= scrollerTop) continue;
    const tileId = tile.dataset.feedTile;
    if (!tileId) return null;
    const below = tileRect.top - scrollerTop;
    return { key, tileId, offset: tileRect.top - rowRect.top, below: Math.max(0, below), past: Math.max(0, -below) / tileRect.height };
  }
  return null;
}

/** Null while there is nothing to read yet: the row at the top edge may not have mounted since the last jump. */
export function readReaderTile(
  scroller: HTMLElement,
  virtualItems: readonly { key: unknown; end: number }[],
  elementsCache: ReadonlyMap<unknown, Element>,
): ReaderTile | null {
  const scrollerTop = scroller.getBoundingClientRect().top;
  const scrollOffset = scroller.scrollTop;
  // Walk only the virtual rows starting from the first row that reaches past
  // the viewport top, reading directly from the virtualizer's element cache
  // instead of running querySelectorAll across the entire scroller DOM.
  for (const item of virtualItems) {
    if (item.end <= scrollOffset) continue;
    const el = elementsCache.get(item.key);
    // Never the row after it: that would record a picture further down.
    if (!(el instanceof HTMLElement)) return null;
    const found = readReaderTileFromRow(scrollerTop, el);
    if (found) return found;
  }
  return null;
}

const findTile = (anchor: ReaderTile, row: Element) => row.querySelector(`[data-feed-tile="${CSS.escape(anchor.tileId)}"]`);

/** How far the recorded tile moved inside its row since it was recorded, or null when `row` does not hold it. */
export function readerTileShift(anchor: ReaderTile | null, key: unknown, row: Element | undefined): number | null {
  if (!anchor || anchor.key !== key || !row) return null;
  const tile = findTile(anchor, row);
  if (!tile) return null;
  return tile.getBoundingClientRect().top - row.getBoundingClientRect().top - anchor.offset;
}

/**
 * How far to scroll until the recorded tile stands in the scroller where it
 * stood, and the record with its place in the row as it is laid out now; null
 * when `row` no longer holds it.
 */
export function readerTileReturn(anchor: ReaderTile, scroller: HTMLElement, row: Element): { readonly shift: number; readonly tile: ReaderTile } | null {
  const tile = findTile(anchor, row);
  if (!tile) return null;
  const rect = tile.getBoundingClientRect();
  return {
    shift: rect.top - scroller.getBoundingClientRect().top - anchor.below + anchor.past * rect.height,
    tile: { ...anchor, offset: rect.top - row.getBoundingClientRect().top },
  };
}

/**
 * The recorded tile while it still stands where it stood, with its place in the
 * row as laid out now; else null. Beside its neighbour in a turned feed it is
 * not the first one a new reading would find.
 */
export function heldReaderTile(anchor: ReaderTile | null, scroller: HTMLElement, elementsCache: ReadonlyMap<unknown, Element>): ReaderTile | null {
  const row = anchor ? elementsCache.get(anchor.key) : undefined;
  const back = anchor && row ? readerTileReturn(anchor, scroller, row) : null;
  return back !== null && Math.abs(back.shift) <= 1 ? back.tile : null;
}
