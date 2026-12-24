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

test('recentring at a half step never moves the overlapping slits', () => {
  for (const width of [1920, 2560]) {
    const viewport = { ...view, width, height: Math.min(width * 9 / 16 * 0.545, 640) };
    for (const ratio of ['9:16', '3:4', '1:1'] as const) {
      const pictures = Array.from({ length: 2000 }, (_, i) => ({ ...make(i), ratio }));
      for (const direction of [1, -1]) {
        const initial = direction > 0 ? 1910 : 89;
        const d = new StripDriver(pictures, viewport, String(initial));
        const nodes = new Map<string, HTMLElement>();
        for (const { tileId } of pictures.slice(direction > 0 ? 1870 : 0, direction > 0 ? 2000 : 130)) {
          const node = document.createElement('div');
          nodes.set(tileId, node);
          d.register(tileId, node);
        }
        const positions = () => new Map(d.visibleItems.map(({ tileId }) => {
          const node = nodes.get(tileId);
          if (!node) throw new Error('Unregistered node');
          return [tileId, parseFloat(node.style.transform.slice('translate('.length))];
        }));
        d.paint();
        d.begin(0, clock);
        let shifts = 0;
        let worst = 0;
        for (let i = 0; i < 89; i++) {
          const x = -direction * (i + 0.5) * 170;
          d.dragTo(x + direction * 0.001, clock);
          advance(1);
          const before = positions();
          d.dragTo(x - direction * 0.001, clock);
          advance(1);
          const after = positions();
          if (before.keys().next().value !== after.keys().next().value) shifts++;
          for (const [id, position] of before) {
            const next = after.get(id);
            if (next !== undefined) worst = Math.max(worst, Math.abs(next - position));
          }
        }
        expect(shifts).toBeGreaterThan(1);
        expect(worst).toBeLessThan(0.1);
        d.stop();
      }
    }
  }
});

test('one 100 px wheel notch in either direction moves a picture', () => {
  const d = new StripDriver(row, view, '60');
  d.wheel(100, clock);
  advance(60);
  expect(d.position).toEqual({ tileId: '61', fraction: 0 });
  d.wheel(-100, clock);
  advance(60);
  expect(d.position).toEqual({ tileId: '60', fraction: 0 });
});

test('an older page or new arrivals fill the strip around the held reader', () => {
  const pictures = Array.from({ length: 2100 }, (_, i) => ({ ...make(i), ratio: '3:4' as const }));
  for (const width of [1440, 1920, 2560, 3840]) {
    for (const amount of [-100, 8, 24, 100]) {
      const start = amount < 0 ? -amount : 0;
      const focus = String(amount < 0 ? start : 1999);
      const d = new StripDriver(pictures.slice(start, start + 2000), { ...view, width, height: 640 }, focus);
      d.jump(focus);
      const before = d.frontBox();
      d.replace(pictures.slice(0, 2000 + Math.abs(amount)));
      expect(d.frontBox()?.x).toBeCloseTo(before?.x ?? -1, 8);
      expect(d.frontBox()?.width).toBe(before?.width);
      const first = d.visibleItems[0];
      const last = d.visibleItems.at(-1);
      if (!first || !last) throw new Error('Missing strip');
      const left = document.createElement('div');
      const right = document.createElement('div');
      d.register(first.tileId, left);
      d.register(last.tileId, right);
      d.paint();
      const x = (node: HTMLElement) => parseFloat(node.style.transform.slice('translate('.length));
      expect(x(left)).toBeLessThanOrEqual(0.001);
      expect(x(right) + parseFloat(right.style.width)).toBeGreaterThanOrEqual(width - 0.001);
      expect(d.atRest).toBe(true);
    }
  }
});

test('removing a front picture chooses a real neighbour before a boundary', () => {
  const older: StripItem = { ...make(-2), boundary: 'older' };
  const draft: StripItem = { ...make(-1), boundary: 'draft' };
  const d = new StripDriver([older, ...row, draft], view, '100');
  d.jump('100');
  d.replace([older, ...row.slice(0, 98), ...row.slice(103), draft]);
  expect(d.position?.tileId).toBe('103');
  d.replace([older, ...row.slice(0, 98), draft]);
  expect(d.position?.tileId).toBe('97');
  d.replace([older, draft]);
  expect(d.position?.tileId).toBe(draft.tileId);
});

test('the published window keeps the exact neighbours under a finger through an arrival', () => {
  const draft: StripItem = { ...make(-1), boundary: 'draft' };
  const windows: string[][] = [];
  const d = new StripDriver([make(1), draft], view, '1', {
    window: (_start, _end, items) => windows.push(items.map(item => item.tileId)),
  });
  d.jump('1');
  d.begin(110, 0);
  d.dragTo(70, 16);
  advance(1);
  const position = d.position;
  const before = d.frontBox();
  d.replace([make(1), make(2), draft]);
  expect(d.position).toEqual(position);
  expect(d.frontBox()).toEqual(before);
  expect(windows.at(-1)).toEqual(['1', draft.tileId]);
  d.release(150);
  advance(120);
  expect(windows.at(-1)).toEqual(['1', '2', draft.tileId]);
});

test('a seek follows the newest deferred arrival without publishing a stale stop', () => {
  const draft: StripItem = { ...make(10), boundary: 'draft' };
  const settled: string[] = [];
  const driver = new StripDriver([make(1), draft], view, '10', { settled: id => settled.push(id) });
  driver.seek('1');
  advance(3);
  for (const id of [2, 3]) {
    driver.replace([...Array.from({ length: id }, (_, i) => make(i + 1)), draft]);
    expect(driver.visibleItems.some(item => item.tileId === String(id))).toBe(false);
    driver.seek(String(id));
    advance(1);
  }
  advance(100);
  expect(driver.position).toEqual({ tileId: '3', fraction: 0 });
  expect(settled).toEqual(['3']);
});

test('a user step or a removed target supersedes a deferred seek', () => {
  for (const manual of [true, false]) {
    const draft: StripItem = { ...make(10), boundary: 'draft' };
    const driver = new StripDriver([make(1), draft], view, '10');
    driver.seek('1');
    advance(3);
    driver.replace([make(1), make(2), draft]);
    driver.seek('2');
    if (manual) driver.step(1);
    else driver.replace([make(1), draft]);
    advance(100);
    expect(driver.atRest).toBe(true);
    expect(driver.position).toEqual({ tileId: manual ? '10' : '1', fraction: 0 });
  }
});
