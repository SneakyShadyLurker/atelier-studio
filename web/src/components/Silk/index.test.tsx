import { afterEach, beforeEach, describe, expect, mock, test } from 'bun:test';
import { act, cleanup, render } from '@testing-library/react';
import { Silk } from './index';
import { toMs } from './engine';

// happy-dom has no WebGL, so these cover the plain sheet every browser without
// it gets. What the shader draws is pinned in e2e/silk.spec.ts.
const realRequest = globalThis.requestAnimationFrame;
const realCancel = globalThis.cancelAnimationFrame;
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
  frames = [];
  globalThis.requestAnimationFrame = (callback) => frames.push(callback);
  globalThis.cancelAnimationFrame = () => undefined;
});

afterEach(() => {
  cleanup();
  advance(80);
  globalThis.requestAnimationFrame = realRequest;
  globalThis.cancelAnimationFrame = realCancel;
});

function canvas(container: HTMLElement): HTMLCanvasElement {
  const element = container.querySelector('canvas');
  if (!element) throw new Error('No silk');
  return element;
}

describe('Silk', () => {
  test('is decorative and says which state it hangs in', () => {
    const { container, rerender } = render(<Silk sheet="b1" tile="t1" />);
    expect(canvas(container).getAttribute('aria-hidden')).toBe('true');
    expect(canvas(container).dataset.silk).toBe('rest');
    rerender(<Silk sheet="b1" tile="t1" awake />);
    expect(canvas(container).dataset.silk).toBe('awake');
  });

  test('without WebGL it is a plain sheet that costs no frames once settled', () => {
    const { container } = render(<Silk sheet="b2" tile="t1" awake develop={0.4} />);
    expect(canvas(container).dataset.flat).toBe('true');
    advance(12_000);
    expect(frames).toHaveLength(0);
  });

  test('opening fades the plain sheet and reports its end exactly once', () => {
    const onOpened = mock();
    const { container, rerender } = render(<Silk sheet="b3" tile="t1" awake develop={1} onOpened={onOpened} />);
    advance(200);
    expect(onOpened).not.toHaveBeenCalled();
    rerender(<Silk sheet="b3" tile="t1" awake develop={1} open onOpened={onOpened} />);
    advance(600);
    const half = Number(canvas(container).style.opacity);
    expect(half).toBeGreaterThan(0);
    expect(half).toBeLessThan(1);
    expect(onOpened).not.toHaveBeenCalled();
    advance(1200);
    expect(onOpened).toHaveBeenCalledTimes(1);
    advance(1200);
    expect(onOpened).toHaveBeenCalledTimes(1);
  });

  test('a tile that leaves while it opens reports nothing', () => {
    const onOpened = mock();
    const { unmount } = render(<Silk sheet="b4" tile="t1" awake open onOpened={onOpened} />);
    advance(200);
    unmount();
    advance(3000);
    expect(onOpened).not.toHaveBeenCalled();
  });
});

describe('toMs', () => {
  test('reads a CSS time in either unit, and falls back on none', () => {
    expect(toMs('1400ms', 9)).toBe(1400);
    expect(toMs(' 1.4s', 9)).toBe(1400);
    expect(toMs('.08s', 9)).toBe(80);
    expect(toMs('', 9)).toBe(9);
    // Never zero: it divides the elapsed time.
    expect(toMs('0ms', 9)).toBe(1);
  });
});
