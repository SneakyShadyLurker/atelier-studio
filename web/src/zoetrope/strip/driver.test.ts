import { afterEach, beforeEach, expect, test } from 'bun:test';
import { StripDriver } from './driver';
import type { StripItem } from './plan';

const view = { width: 1440, height: 480, touch: false };
const make = (i: number): StripItem => ({ tileId: String(i), batchId: String(i), ratio: '4:5' });
const row = Array.from({ length: 200 }, (_, i) => make(i));
const original = { requestAnimationFrame, cancelAnimationFrame };
const pending = new Map<number, FrameRequestCallback>();
let clock = 0;
let sequence = 0;
beforeEach(() => {
  clock = 0;
  globalThis.requestAnimationFrame = fn => { pending.set(++sequence, fn); return sequence; };
  globalThis.cancelAnimationFrame = id => { pending.delete(id); };
});
afterEach(() => {
  Object.assign(globalThis, original);
  pending.clear();
});
function advance(count: number) {
  for (let i = 0; i < count; i++) {
    clock += 1000 / 60;
    const queue = [...pending.values()];
    pending.clear();
    queue.forEach(fn => { fn(clock); });
  }
}

for (const phase of ['rest', 'drag', 'momentum']) {
  test(`insert, remove on either side and prepend a page at ${phase}`, () => {
    for (const focus of ['2', '99', '197']) {
      const d = new StripDriver(row, view, focus);
      d.jump(focus);
      if (phase !== 'rest') {
        d.begin(100, 0);
        d.dragTo(60, 16);
        if (phase === 'momentum') d.release(17);
        advance(1);
      }
      const before = d.frontBox();
      const p = d.position;
      expect(p?.tileId).toBe(focus);
      for (const items of [
        [make(-1), ...row], row, [...row, make(200)], row,
        row.slice(1), row.slice(0, -1), [...Array.from({ length: 100 }, (_, i) => make(i - 100)), ...row],
      ]) {
        d.replace(items);
        expect(d.position).toEqual(p);
        expect(d.frontBox()?.x).toBeCloseTo(before?.x ?? -1, 8);
        expect(d.frontBox()?.width).toBe(before?.width);
      }
      if (phase === 'drag') d.release(100);
      advance(120);
      expect(d.atRest).toBe(true);
      expect(d.position?.fraction).toBe(0);
      if (phase === 'momentum') expect(d.position?.tileId).not.toBe(focus);
      else expect(d.position?.tileId).toBe(focus);
    }
  });
}

test('registered styles interpolate, a wheel settles, and repeated steps accumulate', () => {
  const settled: string[] = [];
  const d = new StripDriver(row, view, '60', { settled: id => settled.push(id) });
  const node = document.createElement('div');
  d.register('60', node);
  d.paint();
  expect(node.style.width).toBe('384px');
  expect(node.hasAttribute('data-front')).toBe(true);
  d.wheel(160, clock);
  advance(1);
  expect(parseFloat(node.style.width)).toBeGreaterThan(72);
  expect(parseFloat(node.style.width)).toBeLessThan(384);
  expect(node.hasAttribute('data-front')).toBe(false);
  advance(60);
  d.step(1);
  d.step(1);
  advance(60);
  expect(settled).toEqual(['61', '63']);
  expect(pending.size).toBe(0);
  d.register('60', null);
  d.jump('60');
  expect(node.hasAttribute('data-front')).toBe(false);
});

test('one item, removal of focus, no items, and repopulating', () => {
  const d = new StripDriver([make(1)], view, '1');
  d.wheel(-800, clock);
  advance(10);
  expect(d.position).toEqual({ tileId: '1', fraction: 0 });
  d.replace(row);
  d.replace(row.slice(2));
  expect(d.position?.tileId).toBe('2');
  d.jump('199');
  d.replace(row.slice(0, -1));
  expect(d.position?.tileId).toBe('198');
  d.replace([]);
  expect(d.position).toBeNull();
  d.replace(row);
  expect(d.position?.tileId).toBe('0');
});

test('touch steps by side, a mouse hits individual slits, reduced motion settles immediately', () => {
  const d = new StripDriver(row, { ...view, width: 360, touch: true }, '3');
  d.reducedMotion = true;
  d.tap('touch', 1, '0');
  advance(1);
  expect(d.position?.tileId).toBe('2');
  expect(d.tap('touch', 180, null)).toBe('2');
  d.tap('touch', 359, '30');
  advance(1);
  expect(d.position?.tileId).toBe('3');
  d.tap('mouse', 1, '0');
  advance(1);
  expect(d.position?.tileId).toBe('0');
  expect(d.atRest).toBe(true);
});

test('a late arrival between the interpolating neighbours waits until settle', () => {
  for (const direction of [-1, 1]) {
    const d = new StripDriver(row, view, '60');
    const neighbour = document.createElement('div');
    d.register(String(60 + direction), neighbour);
    d.begin(0, 0);
    d.dragTo(-70 * direction, 16);
    advance(1);
    const before = neighbour.style.cssText;
    const index = direction > 0 ? 61 : 60;
    const inserted = make(-1);
    d.replace([...row.slice(0, index), inserted, ...row.slice(index)]);
    expect(neighbour.style.cssText).toBe(before);
    expect(d.visibleItems).not.toContain(inserted);
    d.release(120);
    advance(50);
    expect(d.visibleItems).toContain(inserted);
    expect(d.position).toEqual({ tileId: '60', fraction: 0 });
    d.step(direction);
    advance(50);
    expect(d.position?.tileId).toBe('-1');
  }
});
