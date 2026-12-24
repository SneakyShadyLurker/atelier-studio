import { expect, test } from 'bun:test';
import { RATIO_VALUES } from '@atelier/shared';
import { getRatioDefinition } from '../../lib/ratios';
import { plan, tapTarget, type StripItem } from './plan';

const view = { width: 1440, height: 480, touch: false };
const items = (n: number): StripItem[] => Array.from({ length: n }, (_, i) => ({
  tileId: String(i), batchId: String(Math.floor(i / 4)), ratio: '3:4',
}));

for (const ratio of RATIO_VALUES) {
  test(`one to four ${ratio} pictures, with each picture in front`, () => {
    const { w, h } = getRatioDefinition(ratio);
    for (let count = 1; count <= 4; count++) {
      const row = items(count).map(item => ({ ...item, ratio }));
      for (const { tileId } of row) {
        const boxes = plan(row, tileId, view);
        expect(boxes).toHaveLength(count);
        const front = boxes.find(box => box.tileId === tileId);
        if (!front) throw new Error('missing front');
        expect(front.width / front.height).toBeCloseTo(w / h, 8);
        expect(front.height).toBeLessThanOrEqual(view.height);
        for (const [i, box] of boxes.entries()) {
          const prior = boxes[i - 1];
          if (prior) expect(box.x - prior.x - prior.width).toBeCloseTo(14);
          expect(box.width).toBeLessThanOrEqual(front.width);
          expect(box.height).toBe(front.height);
        }
        for (const width of [360, 390, 768]) {
          const touch = plan(row, tileId, { ...view, width, touch: true }).find(box => box.tileId === tileId);
          if (!touch) throw new Error('missing touch front');
          expect(touch.width).toBeLessThanOrEqual(0.7 * width);
          expect(touch.width).toBeGreaterThanOrEqual(44);
          expect(touch.x).toBeGreaterThanOrEqual(44 - 1e-8);
          expect(width - touch.x - touch.width).toBeGreaterThanOrEqual(44 - 1e-8);
          expect(tapTarget('touch', 43, touch, 'other')).toBe(-1);
          expect(tapTarget('touch', width - 43, touch, 'other')).toBe(1);
          expect(tapTarget('touch', touch.x + 1, touch, null)).toBe(tileId);
          expect(tapTarget('mouse', 43, touch, 'other')).toBe('other');
        }
      }
    }
  });
}

test('window stays bounded and only real ends align to the margin', () => {
  const row = items(2000);
  expect(plan([], 'none', view)).toEqual([]);
  expect(plan(row, 'none', view)).toEqual([]);
  const left = plan(row, '0', view)[0];
  const right = plan(row, '1999', view).at(-1);
  expect(left?.x).toBeCloseTo(43.2);
  if (!right) throw new Error('missing last');
  expect(right.x + right.width).toBeCloseTo(view.width - 43.2);
  for (const width of [390, 1440]) {
    const boxes = plan(row, '1000', { ...view, width });
    expect(boxes.length).toBeLessThanOrEqual(60);
    const closed = boxes.filter(box => Number(box.tileId) > 1003);
    const widths = closed.map(box => box.width);
    expect(widths).toEqual([...widths].sort((a, b) => b - a));
    expect(widths.at(-1)).toBe(width === 390 ? 2.5 : 4);
  }
});

test('a narrow front fills both sides and the newest end even on a wide stage', () => {
  const row = items(2000).map(item => ({ ...item, ratio: '9:16' as const, batchId: item.tileId }));
  for (const width of [1440, 1920, 2560]) {
    for (const id of ['0', '1000', '1999']) {
      const boxes = plan(row, id, { ...view, width });
      const first = boxes[0];
      const last = boxes.at(-1);
      if (!first || !last) throw new Error('Empty row');
      if (id !== '0') expect(first.x).toBeLessThanOrEqual(0.001);
      if (id !== '1999') expect(last.x + last.width).toBeGreaterThanOrEqual(width - 0.001);
      for (const [i, box] of boxes.entries()) {
        const previous = boxes[i - 1];
        if (previous) expect(box.x - previous.x - previous.width).toBeGreaterThanOrEqual(6.999);
      }
    }
  }
});

test('hover on a short row keeps the outer edges of the batch still', () => {
  const row = items(4);
  for (const item of row) {
    const boxes = plan(row, item.tileId, view);
    expect(boxes[0]?.x).toBeCloseTo(43.2);
    const last = boxes.at(-1);
    if (!last) throw new Error('Missing last');
    expect(last.x + last.width).toBeCloseTo(43.2 + 0.66 * view.width);
  }
});

test('short and medium scopes reach a real margin without a jump at the buffer length', () => {
  const singles = items(60).map(item => ({ ...item, batchId: item.tileId }));
  for (const width of [1440, 1920, 2560, 3840]) {
    const viewport = { ...view, width, height: Math.min(width * 9 / 16 * 0.545, 640) };
    const margin = Math.min(width * 0.03, 44);
    for (let count = 5; count <= 60; count++) {
      const row = singles.slice(0, count);
      let priorX = margin;
      for (const [i, item] of row.entries()) {
        const boxes = plan(row, item.tileId, viewport);
        const first = boxes[0];
        const front = boxes[i];
        const last = boxes.at(-1);
        if (!first || !front || !last) throw new Error('Missing slit');
        expect(first.x).toBeLessThanOrEqual(margin + 0.001);
        if (i === 0) expect(first.x).toBeCloseTo(margin);
        if (first.x < margin - 0.001) expect(last.x + last.width).toBeGreaterThanOrEqual(width - margin - 0.001);
        if (i === count - 1) expect(last.x + last.width).toBeLessThanOrEqual(width - margin + 0.001);
        // The largest possible step adds the nearest closed picture and its batch gap.
        expect(front.x - priorX).toBeGreaterThanOrEqual(-0.001);
        expect(front.x - priorX).toBeLessThanOrEqual(width * 0.05 + 22.001);
        priorX = front.x;
      }
    }
  }
});
