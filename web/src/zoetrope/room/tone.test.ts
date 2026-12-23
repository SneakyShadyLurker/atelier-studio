import { expect, test } from 'bun:test';
import type { Tone } from '../../lib/uiChoice';
import { brightness, RoomSession, toneFor } from './tone';

function fakeClock() {
  let time = 0;
  const jobs = new Map<() => void, number>();
  return {
    now: () => time,
    after(ms: number, fire: () => void) {
      jobs.set(fire, time + ms);
      return () => { jobs.delete(fire); };
    },
    advance(ms: number) {
      const end = time + ms;
      for (;;) {
        const first = [...jobs.entries()].sort((a, b) => a[1] - b[1])[0];
        if (!first || first[1] > end) break;
        time = first[1];
        jobs.delete(first[0]);
        first[0]();
      }
      time = end;
    },
  };
}

test('mean brightness weights visible pixels, and ambiguous tones preserve the current room', () => {
  expect(brightness(new Uint8ClampedArray(16 * 16 * 4))).toBeNull();
  expect(brightness(new Uint8ClampedArray([255, 255, 255, 255, 0, 0, 0, 0]))).toBeCloseTo(1);
  expect(brightness(new Uint8ClampedArray([255, 0, 0, 255]))).toBeCloseTo(0.2126);
  expect(brightness(new Uint8ClampedArray([0, 0, 0, 255, 255, 255, 255, 255]))).toBeCloseTo(0.5);
  for (const current of ['black', 'white'] as const) {
    for (const mean of [null, 0.361, 0.4, 0.459]) expect(toneFor(mean, current)).toBe(current);
    expect(toneFor(0.46, current)).toBe('white');
    expect(toneFor(0.36, current)).toBe('black');
  }
});

test('a late decode samples once after rest and a modal delays the next decision', () => {
  const clock = fakeClock();
  const session = new RoomSession(clock);
  let ready = false;
  let locked = false;
  let reads = 0;
  const changes: Tone[] = [];
  const selection = {
    id: 'a', current: 'black' as const,
    read: () => { reads++; return ready ? 1 : null; },
    blocked: () => locked, paint: (tone: Tone) => { changes.push(tone); },
  };
  const first = session.select(selection);
  clock.advance(249);
  first.loaded();
  expect(reads).toBe(0);
  clock.advance(1);
  expect(reads).toBe(1);
  expect(changes).toEqual([]);
  ready = true;
  first.loaded();
  first.loaded();
  expect(reads).toBe(2);
  first.stop();
  locked = true;
  session.select(selection);
  clock.advance(1500);
  expect(changes).toEqual(['white']);
  locked = false;
  clock.advance(250);
  expect(changes).toEqual(['white', 'white']);
  expect(reads).toBe(2);
});

test('a held arrow and a superseded cooldown never flash stale tones', () => {
  const clock = fakeClock();
  const session = new RoomSession(clock);
  let room: Tone = 'black';
  const changes: number[] = [];
  let active: ReturnType<RoomSession['select']> | undefined;
  const move = (index: number) => {
    active?.stop();
    active = session.select({
      id: String(index), current: room, read: () => index % 2, blocked: () => false,
      paint: tone => { if (tone !== room) changes.push(clock.now()); room = tone; },
    });
  };
  for (let i = 0; i < 50; i++) {
    move(i);
    clock.advance(60);
  }
  expect(changes).toEqual([]);
  // The last press happened 60 ms ago, before the final loop advance.
  const due = clock.now() - 60 + 250;
  clock.advance(189);
  expect(changes).toEqual([]);
  clock.advance(1);
  expect(changes).toEqual([due]);
  move(50);
  clock.advance(900);
  move(51);
  clock.advance(250);
  expect(changes).toEqual([due]);
  for (let i = 52; i < 78; i++) {
    move(i);
    clock.advance(300);
  }
  expect(changes.length).toBeGreaterThan(3);
  for (const [i, time] of changes.entries()) {
    if (i) expect(time - (changes[i - 1] ?? time)).toBeGreaterThanOrEqual(1000);
  }
});
