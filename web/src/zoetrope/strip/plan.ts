import type { Ratio } from '@atelier/shared';
import { getRatioDefinition } from '../../lib/ratios';

export interface StripItem {
  readonly tileId: string;
  readonly batchId: string;
  readonly ratio: Ratio;
  readonly boundary?: 'older' | 'draft';
}

export interface Viewport {
  width: number;
  height: number;
  /** Reserve space even on a wide screen when the reader uses touch. */
  touch: boolean;
}

export interface SlitBox {
  tileId: string;
  x: number;
  width: number;
  height: number;
}

export const WINDOW_SIZE = 60;
export const WINDOW_BUFFER = 25;
// Allow for one interpolated step and up to three open siblings. Every
// virtual edge has at least this many closed pictures before it.
const CLOSED_BUFFER = WINDOW_BUFFER - 4;
export const clamp = (n: number, min: number, max: number) => Math.max(min, Math.min(n, max));

export function windowStart(index: number, count: number): number {
  return clamp(index - Math.floor(WINDOW_SIZE / 2), 0, count - WINDOW_SIZE);
}

/** Compute both ends of a tween over the same bounded slice. Only an actual
 * end of history can push the open batch away from the centre. */
export function planAt(items: readonly StripItem[], index: number, view: Viewport, start: number, offset = 0): SlitBox[] {
  const focus = items[index];
  if (!focus) return [];
  const { width, height, touch } = view;
  const phone = width < 480;
  const gutter = touch ? 44 : phone ? 16 : Math.min(width * 0.03, 44);
  const ratio = getRatioDefinition(focus.ratio);
  const aspect = ratio.w / ratio.h;
  const front = Math.min(height * aspect, width * (phone ? 0.7 : width < 900 ? 0.66 : 0.58), width - gutter * 2);
  let first = index;
  let last = index;
  while (items[first - 1]?.batchId === focus.batchId) first--;
  while (items[last + 1]?.batchId === focus.batchId) last++;
  const siblings = last - first;
  // The pier of concrete left between two openings.
  const openGap = phone ? 8 : 14;
  const budget = width * (phone ? 0.88 : width < 900 ? 0.76 : 0.66);
  const sibling = Math.min(front, Math.max(phone ? 14 : 54, (budget - front) / Math.max(1, siblings) - openGap));
  const openWidth = front + siblings * (sibling + openGap);
  const localFront = (index - first) * (sibling + openGap);
  const half = (width - openWidth) / 2;
  const base = width * (phone ? 0.075 : 0.05);
  const floor = phone ? 2.5 : 4;
  const batchGap = phone ? 10 : 22;
  const leftCount = first;
  const rightCount = items.length - last - 1;

  // Size the taper from the viewport, never the number of mounted nodes.
  // At a real end the window is pinned so more slits are available opposite
  // it. Budget for the smallest possible gaps between closed neighbours.
  function taper(space: number, count: number) {
    const target = space - batchGap - 3 * (count - 1);
    let low = 0.79;
    let high = 1;
    for (let j = 0; j <= 12; j++) {
      const rate = j === 0 ? low : (low + high) / 2;
      let total = 0;
      let size = base;
      for (let i = 0; i < count; i++, size *= rate) total += Math.max(floor, size);
      if (total < target) low = rate;
      else if (j === 0) return rate;
      else high = rate;
    }
    return high;
  }

  function gap(i: number) {
    if (i === first || i === last + 1) return batchGap;
    if (i > first && i <= last) return openGap;
    return items[i - 1]?.batchId === items[i]?.batchId ? 3 : 7;
  }
  const closed = (rate: number, distance: number) => Math.max(floor, base * rate ** (distance - 1));
  // One common projection for all positions in a scope. A full buffer
  // covers half the stage, two buffers cover the far side at a real end.
  // Compute short rows at their real length, including the last slit.
  const normal = Math.max(taper(half, CLOSED_BUFFER), taper(2 * half - gutter, 2 * CLOSED_BUFFER));
  function extent(side: -1 | 1, count: number) {
    let total = 0;
    const limit = Math.min(count, 2 * CLOSED_BUFFER);
    for (let i = 1; i <= limit; i++) {
      total += closed(normal, i) + gap(side < 0 ? first - i + 1 : last + i);
    }
    return total;
  }
  // An actual end can push the open batch off centre. Short rows stay
  // left-aligned even when hovering between siblings.
  let openLeft = Math.max(half, width - gutter - extent(1, rightCount) - openWidth);
  openLeft = Math.min(openLeft, gutter + extent(-1, leftCount));
  openLeft = clamp(openLeft, gutter - localFront, width - gutter - front - localFront);
  // An arrival recentres the mounted window around the held reader.
  // Until the next step releases that anchor, the window stays fixed.
  // Widen slits only on the exposed virtual side, keeping true ends intact.
  openLeft += offset;
  const end = Math.min(items.length, start + WINDOW_SIZE);
  const left = offset > 0 && start > 0 ? Math.max(normal, taper(openLeft, first - start)) : normal;
  const rightSpace = width - openLeft - openWidth;
  const right = offset < 0 && end < items.length ? Math.max(normal, taper(rightSpace, end - last - 1)) : normal;

  const result: SlitBox[] = [];
  let x = openLeft;
  for (let i = first - 1; i >= start; i--) {
    const item = items[i];
    if (!item) break;
    const w = closed(left, first - i);
    x -= gap(i + 1) + w;
    result.push({ tileId: item.tileId, x, width: w, height });
  }
  result.reverse();
  x = openLeft;
  for (let i = first; i < end; i++) {
    const item = items[i];
    if (!item) break;
    if (i !== first) x += gap(i);
    const w = i > last ? closed(right, i - last) : i === index ? front : sibling;
    result.push({ tileId: item.tileId, x, width: w, height: i > last ? height : front / aspect });
    x += w;
  }
  return result;
}

export function plan(items: readonly StripItem[], focusId: string, view: Viewport): SlitBox[] {
  const index = items.findIndex(item => item.tileId === focusId);
  return planAt(items, index, view, windowStart(index, items.length));
}

export function tapTarget(pointerType: string, x: number, front: SlitBox, hitId: string | null) {
  if (pointerType !== 'touch') return hitId;
  if (x < front.x) return -1;
  if (x >= front.x + front.width) return 1;
  return front.tileId;
}
