import { expect, test } from 'bun:test';
import { deskSource, takePress } from './deskSource';

for (const source of ['front', 'draft'] as const) {
  test('reader moves, automatic arrivals and composing from ' + source, () => {
    expect(deskSource(source, 'manual')).toBe('front');
    expect(deskSource(source, 'arrival')).toBe(source);
    expect(deskSource(source, 'following')).toBe(source);
    for (const event of ['edit', 'roll', 'setting', 'attach', 'use-prompt', 'generate', 'undo'] as const) {
      expect(deskSource(source, event)).toBe('draft');
    }
  });
}

test('arrivals cannot change the paid target between pointerdown and click', () => {
  const before = { prompt: 'overcast light', count: 2 };
  const after = { prompt: 'soft window light', count: 1 };
  const press = { pointer: 7, value: before };
  expect(takePress(press, 7, after)).toBe(before);
  expect(takePress(press, 8, after)).toBeNull();
  expect(takePress(press, null, after)).toBe(after);
  expect(takePress(null, null, after)).toBe(after);
});
