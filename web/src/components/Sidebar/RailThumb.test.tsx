import type { Batch, Tile } from '@atelier/shared';
import { afterEach, beforeEach, describe, expect, test } from 'bun:test';
import { act, cleanup, fireEvent, render } from '@testing-library/react';
import { RailThumb } from './RailThumb';

const realRequest = globalThis.requestAnimationFrame;
// happy-dom loads no pictures and fails each one as its source is set. Here a
// picture arrives, or fails, when the test says so.
let failing = false;
const dropOwnError = (event: Event) => { if (!failing) event.stopImmediatePropagation(); };
let frames: FrameRequestCallback[] = [];
let clock = 1000;

function advance(ms: number) {
  act(() => {
    for (let left = ms; left > 0; left -= 40) {
      clock += 40;
      const due = frames;
      frames = [];
      for (const frame of due) frame(clock);
    }
  });
}

beforeEach(() => {
  failing = false;
  document.addEventListener('error', dropOwnError, true);
  frames = [];
  globalThis.requestAnimationFrame = (callback) => frames.push(callback);
});

afterEach(() => {
  cleanup();
  advance(80);
  globalThis.requestAnimationFrame = realRequest;
  document.removeEventListener('error', dropOwnError, true);
});

const loading = (id: string): Tile => ({ id, status: 'loading', seed: 1 });
const done = (id: string): Tile => ({ id, status: 'done', seed: 1, url: `/${id}.png`, ext: 'png', mime: 'image/png', completedAt: 1 });
const batch = (id: string, tiles: Tile[], status: Batch['status'] = 'running'): Batch => ({
  id, prompt: 'p', ratio: '1:1', modelId: 'm', modelLabel: 'M', createdAt: 1, collectionId: null, pinned: false, status, tiles,
});

function parts(container: HTMLElement) {
  return { silk: container.querySelector('canvas')?.dataset.silk ?? null, image: container.querySelector('img') };
}

function load(container: HTMLElement) {
  const { image } = parts(container);
  if (!image) throw new Error('No picture');
  fireEvent.load(image);
}

describe('RailThumb', () => {
  test('wears silk until its picture has loaded, then has it drawn off once', () => {
    const { container, rerender } = render(<RailThumb batch={batch('r1', [loading('a')], 'queued')} />);
    expect(parts(container).silk).toBe('rest');
    rerender(<RailThumb batch={batch('r1', [loading('a')])} />);
    expect(parts(container).silk).toBe('awake');
    rerender(<RailThumb batch={batch('r1', [done('a')], 'done')} />);
    advance(2000);
    // Finished, but not here yet.
    expect(parts(container).silk).toBe('awake');
    load(container);
    expect(parts(container).silk).toBe('opening');
    advance(2000);
    expect(parts(container).silk).toBeNull();
    expect(parts(container).image?.dataset.loaded).toBe('true');
  });

  test('a row that comes with its picture never wears silk', () => {
    const { container } = render(<RailThumb batch={batch('r2', [done('a')], 'done')} />);
    expect(parts(container).silk).toBeNull();
    load(container);
    expect(parts(container).silk).toBeNull();
  });

  test('losing its only picture, the row waits again for the next one', () => {
    const { container, rerender } = render(<RailThumb batch={batch('r3', [loading('a'), loading('b')])} />);
    rerender(<RailThumb batch={batch('r3', [done('a'), loading('b')])} />);
    load(container);
    advance(2000);
    expect(parts(container).silk).toBeNull();
    rerender(<RailThumb batch={batch('r3', [loading('b')])} />);
    advance(2000);
    expect(parts(container).silk).toBe('awake');
    rerender(<RailThumb batch={batch('r3', [done('b')], 'done')} />);
    advance(400);
    expect(parts(container).silk).toBe('awake');
    load(container);
    advance(2000);
    expect(parts(container).silk).toBeNull();
  });

  test('losing its picture while the silk is drawn off covers the row again', () => {
    const { container, rerender } = render(<RailThumb batch={batch('r4', [loading('a'), loading('b')])} />);
    rerender(<RailThumb batch={batch('r4', [done('a'), loading('b')])} />);
    load(container);
    advance(400);
    rerender(<RailThumb batch={batch('r4', [loading('b')])} />);
    advance(3000);
    expect(parts(container).silk).toBe('awake');
  });

  test('an earlier tile that finishes during the reveal takes over only after it', () => {
    const { container, rerender } = render(<RailThumb batch={batch('r5', [loading('a'), loading('b')])} />);
    rerender(<RailThumb batch={batch('r5', [loading('a'), done('b')])} />);
    load(container);
    rerender(<RailThumb batch={batch('r5', [done('a'), done('b')], 'done')} />);
    advance(400);
    expect(parts(container).silk).toBe('opening');
    expect(parts(container).image?.getAttribute('src')).toBe('/b.png');
    advance(2000);
    expect(parts(container).silk).toBeNull();
    expect(parts(container).image?.getAttribute('src')).toBe('/a.png');
  });

  test('a picture that cannot load from either source lets the silk go', () => {
    const { container, rerender } = render(<RailThumb batch={batch('r6', [loading('a')])} />);
    rerender(<RailThumb batch={batch('r6', [done('a')], 'done')} />);
    const { image } = parts(container);
    if (!image) throw new Error('No picture');
    advance(2000);
    expect(parts(container).silk).toBe('awake');
    failing = true;
    fireEvent.error(image);
    advance(2000);
    expect(parts(container).silk).toBeNull();
  });
});
