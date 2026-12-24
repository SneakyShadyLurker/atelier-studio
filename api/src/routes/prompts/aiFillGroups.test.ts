import { describe, expect, test } from 'bun:test';
import * as fc from 'fast-check';
import { partitionAiFillBatch } from './aiFillGroups';

describe('partitionAiFillBatch', () => {
  test('returns one group for null slots, one slot, or a single item', () => {
    expect(partitionAiFillBatch(['a', 'b', 'c', 'd'], null)).toEqual([['a', 'b', 'c', 'd']]);
    expect(partitionAiFillBatch(['a', 'b', 'c', 'd'], 1)).toEqual([['a', 'b', 'c', 'd']]);
    expect(partitionAiFillBatch(['a'], 3)).toEqual([['a']]);
  });

  test('splits four items across 2, 3 and 4 slots with larger groups first', () => {
    expect(partitionAiFillBatch([1, 2, 3, 4], 2)).toEqual([[1, 2], [3, 4]]);
    expect(partitionAiFillBatch([1, 2, 3, 4], 3)).toEqual([[1, 2], [3], [4]]);
    expect(partitionAiFillBatch([1, 2, 3, 4], 4)).toEqual([[1], [2], [3], [4]]);
  });

  test('splits three items across 2 slots with the larger group first', () => {
    expect(partitionAiFillBatch([1, 2, 3], 2)).toEqual([[1, 2], [3]]);
  });

  test('property: preserves order, expected group count, and balanced sizes across 1..8 items and null or 1..8 slots', async () => {
    await fc.assert(
      fc.property(
        fc.integer({ min: 1, max: 8 }),
        fc.option(fc.integer({ min: 1, max: 8 }), { nil: null }),
        (itemCount, slots) => {
          const items = Array.from({ length: itemCount }, (_, index) => index);
          const groups = partitionAiFillBatch(items, slots);

          expect(groups.flat()).toEqual(items);

          const expectedGroupCount = slots === null || slots < 2 || itemCount === 1
            ? 1
            : Math.min(itemCount, slots);
          expect(groups).toHaveLength(expectedGroupCount);

          const sizes = groups.map((group) => group.length);
          const minSize = Math.min(...sizes);
          const maxSize = Math.max(...sizes);
          expect(maxSize - minSize).toBeLessThanOrEqual(1);
          for (let i = 1; i < sizes.length; i += 1) {
            const prev = sizes[i - 1];
            const curr = sizes[i];
            if (prev !== undefined && curr !== undefined) {
              expect(prev).toBeGreaterThanOrEqual(curr);
            }
          }
        },
      ),
    );
  });
});
