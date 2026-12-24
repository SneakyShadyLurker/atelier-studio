import { expect, test } from 'bun:test';
import { optionWeight } from './optionWeight';

test('the display weight distinguishes every supported value, including manual only', () => {
  const shown = Array.from({ length: 101 }, (_, weight) => optionWeight(weight));
  expect(shown[0]).toBe(100);
  expect(shown[1]).toBe(353);
  expect(shown[100]).toBe(900);
  expect(new Set(shown).size).toBe(101);
  expect(shown).toEqual(shown.toSorted((a, b) => a - b));
  expect(optionWeight(50)).toBeGreaterThan(500);
  expect(optionWeight(-1)).toBe(100);
  expect(optionWeight(101)).toBe(900);
});
