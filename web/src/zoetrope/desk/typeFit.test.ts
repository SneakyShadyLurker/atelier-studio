import { expect, test } from 'bun:test';
import { largestFit, linesAt } from './typeFit';

const text = { words: [2, 3, 1.5, 4], space: 0.25 };

test('words wrap greedily and never split', () => {
  expect(linesAt(text, 10, 1000)).toBe(1);
  expect(linesAt(text, 10, 53)).toBe(3);
  expect(linesAt(text, 100, 10)).toBe(4);
});

test('the answer fits, and one pixel more would not, at every box', () => {
  for (let width = 120; width <= 1200; width += 60) {
    for (let height = 40; height <= 600; height += 40) {
      const size = largestFit(text, width, height, 0.98, 24, 190);
      const fits = (s: number) => s * 4 <= width && linesAt(text, s, width) * s * 0.98 <= height;
      expect(size).toBeGreaterThanOrEqual(24);
      expect(size).toBeLessThanOrEqual(190);
      if (size > 24) expect(fits(size)).toBe(true);
      if (size > 24 && size < 190) expect(fits(size + 1)).toBe(false);
    }
  }
});
