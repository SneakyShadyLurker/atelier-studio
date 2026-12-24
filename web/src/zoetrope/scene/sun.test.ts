import { expect, test } from 'bun:test';
import { setSun, sunAngle } from './sun';

const at = (hour: number, minute = 0) => new Date(2026, 5, 21, hour, minute).getTime();

test('the beam climbs to noon, sinks to evening and never leaves the wall', () => {
  expect(sunAngle(at(13))).toBeCloseTo(55, 1);
  expect(sunAngle(at(7))).toBeLessThan(sunAngle(at(10)));
  expect(sunAngle(at(19))).toBeLessThan(sunAngle(at(15)));
  let last = sunAngle(at(0));
  for (let minute = 0; minute < 24 * 60; minute += 5) {
    const angle = sunAngle(at(0, minute));
    expect(angle).toBeGreaterThanOrEqual(37);
    expect(angle).toBeLessThanOrEqual(55);
    // No jump at dawn, dusk or midnight.
    expect(Math.abs(angle - last)).toBeLessThan(1);
    last = angle;
  }
  expect(sunAngle(Number.NaN)).toBe(46);
});

test('the angle lands on the root as one custom property', () => {
  const root = document.createElement('div');
  setSun(at(13), root);
  expect(root.style.getPropertyValue('--sun')).toBe('55.0deg');
});
