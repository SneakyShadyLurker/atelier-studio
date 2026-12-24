import { expect, test } from 'bun:test';
import { lineupColumns } from './feedEstimate';

test('Line up leaves room for touch controls and keeps quartets balanced', () => {
  for (const [wide, minimum] of [[false, 210], [true, 268]] as const) {
    for (const count of [1, 2, 3, 4]) {
      for (const width of [320, 433, 434, 549, 550, 657, 658, 831, 832, 881, 882, 1113, 1114, 1440]) {
        const columns = lineupColumns(width, count, wide);
        expect(columns).toBeLessThanOrEqual(count);
        expect(columns).toBeGreaterThanOrEqual(1);
        expect((width - 14 * (columns - 1)) / columns).toBeGreaterThanOrEqual(minimum);
        if (count === 4) expect(columns).not.toBe(3);
        if (minimum * count + 14 * (count - 1) <= width) expect(columns).toBe(count);
      }
    }
  }
});
