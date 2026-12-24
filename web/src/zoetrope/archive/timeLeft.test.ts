import { expect, test } from 'bun:test';
import { ARCHIVE_TTL_MS } from '@atelier/shared';
import { timeLeft } from './timeLeft';

test('archive age follows the server policy through the final hour and cleanup delay', () => {
  const hour = 3_600_000;
  const start = 10_000;
  const end = start + ARCHIVE_TTL_MS;
  const before = (ms: number) => timeLeft(start, end - ms);
  expect(ARCHIVE_TTL_MS).toBe(30 * 24 * hour);
  expect(timeLeft(start, start - 1)).toEqual({ fraction: 1, label: '30 days left' });
  expect(timeLeft(start, start + 1).label).toBe('29 days left');
  expect(before(48 * hour + 60_000).label).toBe('2 days left');
  expect(before(48 * hour).label).toBe('2 days left');
  expect(before(48 * hour - 1).label).toBe('47 hours left');
  expect(before(hour).label).toBe('1 hour left');
  expect(before(hour - 1).label).toBe('Less than an hour left');
  expect(before(0)).toEqual({ fraction: 0, label: 'Due for deletion' });
  expect(before(-hour)).toEqual(before(0));
  for (let h = 0; h < 720; h++) {
    expect(before(h * hour).fraction).toBeLessThan(before((h + 1) * hour).fraction);
  }
});
