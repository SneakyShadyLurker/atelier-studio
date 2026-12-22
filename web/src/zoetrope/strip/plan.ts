import type { Ratio } from '@atelier/shared';
import { getRatioDefinition } from '../../lib/ratios';

export interface StripItem {
  readonly tileId: string;
  readonly batchId: string;
  readonly ratio: Ratio;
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
export const clamp = (n: number, min: number, max: number) => Math.max(min, Math.min(n, max));

export function windowStart(index: number, count: number): number {
  return clamp(index - Math.floor(WINDOW_SIZE / 2), 0, count - WINDOW_SIZE);
}

/** Compute both ends of a tween over the same bounded slice. Only an actual
 * end of history can push the open batch away from the centre. */
export function planAt(items: readonly StripItem[], index: number, view: Viewport, start: number): SlitBox[] {
  const focus = items[index];
  if (!focus) return [];
  const { width, height, touch } = view;
  const phone = width < 768;
  const gutter = touch ? 44 : phone ? 16 : Math.min(width * 0.03, 44);
  const ratio = getRatioDefinition(focus.ratio);
  const aspect = ratio.w / ratio.h;
  const front = Math.min(height * aspect, width * (phone ? 0.7 : 0.58), width - gutter * 2);
  let first = index;
  let last = index;
  while (items[first - 1]?.batchId === focus.batchId) first--;
  while (items[last + 1]?.batchId === focus.batchId) last++;
  const siblings = last - first;
  const budget = width * (phone ? 0.88 : 0.66);
  const sibling = Math.min(front, Math.max(phone ? 14 : 46, (budget - front) / Math.max(1, siblings) - 8));
  const result: SlitBox[] = [];
  let x = 0;
  let openX = 0;
  let frontX = 0;
  const end = Math.min(items.length, start + WINDOW_SIZE);
  for (let i = start; i < end; i++) {
    const item = items[i];
    if (!item) break;
    const distance = Math.max(first - i, i - last);
    const open = distance <= 0;
    if (i !== start) {
      const sameBatch = items[i - 1]?.batchId === item.batchId;
      if (sameBatch) x += open ? 8 : 3;
      else x += i === first || i === last + 1 ? (phone ? 10 : 22) : 7;
    }
    if (i === first) openX = x;
    if (i === index) frontX = x;
    const w = open
      ? i === index ? front : sibling
      : Math.max(phone ? 2.5 : 4, width * (phone ? 0.075 : 0.05) * 0.79 ** (distance - 1));
    result.push({ tileId: item.tileId, x, width: w, height: open ? front / aspect : height });
    x += w;
  }
  const openWidth = front + siblings * (sibling + 8);
  let openLeft = (width - openWidth) / 2;
  const right = x - openX - openWidth;
  if (end === items.length) openLeft = Math.max(openLeft, width - gutter - right - openWidth);
  // Short rows stay aligned with the text, even when hovering between siblings.
  if (start === 0) openLeft = Math.min(openLeft, gutter + openX);
  const localFront = frontX - openX;
  openLeft = clamp(openLeft, gutter - localFront, width - gutter - front - localFront);
  for (const box of result) box.x += openLeft - openX;

  // If a *virtual* edge is visible (a narrow portrait on a wide screen),
  // slow the taper just enough to reach the edge. Preserve the gaps and
  // the largest slit, and never inflate a short, fully loaded history.
  function extend(side: -1 | 1, missing: number, inner: number, count: number) {
    if (missing <= 0 || count < 2) return;
    const base = width * (phone ? 0.075 : 0.05);
    const floor = phone ? 2.5 : 4;
    let low = 0.79;
    let high = 1;
    let target = missing;
    for (let i = 0; i < count; i++) target += result[inner + side * i]?.width ?? 0;
    for (let j = 0; j < 12; j++) {
      const rate = (low + high) / 2;
      let total = 0;
      let size = base;
      for (let i = 0; i < count; i++, size *= rate) total += Math.max(floor, size);
      if (total < target) low = rate;
      else high = rate;
    }
    let shift = 0;
    let size = base;
    for (let i = 0; i < count; i++, size *= high) {
      const box = result[inner + side * i];
      if (!box) return;
      const next = Math.max(floor, size);
      const growth = next - box.width;
      box.x += side === 1 ? shift : -shift - growth;
      box.width = next;
      shift += growth;
    }
  }
  if (start > 0) extend(-1, openLeft - openX, first - start - 1, first - start);
  if (end < items.length) extend(1, width - openLeft - openWidth - right, last - start + 1, end - last - 1);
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
