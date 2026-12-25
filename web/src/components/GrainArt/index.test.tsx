import { afterEach, describe, expect, mock, test } from 'bun:test';
import { act, cleanup, render } from '@testing-library/react';
import { Glob } from 'bun';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { decodeGrain, type GrainPicture } from './decode';
import { startGrainScene } from './engine';
import { GrainArt } from './index';

const ASSETS = resolve(import.meta.dir, '../../assets/grain');
const load = (name: string): ArrayBuffer => new Uint8Array(readFileSync(resolve(ASSETS, name))).buffer;
const files = [...new Glob('*.bin').scanSync({ cwd: ASSETS })].sort();
const originalFetch = globalThis.fetch;

afterEach(() => { cleanup(); globalThis.fetch = originalFetch; });

describe('grain artwork files', () => {
  test.each(files)('%s decodes to grains inside its box, grouped by colour', (name) => {
    const picture = decodeGrain(load(name));
    expect(picture.count).toBeGreaterThan(2000);
    expect(picture.palette.length).toBe(picture.runs.length);
    let covered = 0;
    let previousEnd = 0;
    for (const [start, end] of picture.runs) {
      if (end === 0) continue;
      expect(start).toBe(previousEnd);
      previousEnd = end;
      covered += end - start;
    }
    expect(covered).toBe(picture.count);
    for (let index = 0; index < picture.count; index += 1) {
      const [x, y, radius] = [picture.x[index] ?? -1, picture.y[index] ?? -1, picture.radius[index] ?? 0];
      if (x < 0 || x > 1 || y < 0 || y > 1 / picture.ratio + 1e-6 || radius <= 0 || radius > 0.05) throw new Error(`grain ${String(index)} is out of range`);
    }
  });

  test('a file of any other kind is refused', () => {
    expect(() => decodeGrain(new ArrayBuffer(12))).toThrow('Not a grain artwork');
    expect(() => decodeGrain(load('owl.bin').slice(0, -4))).toThrow('Not a grain artwork');
  });

  test('the box each state reserves matches its file', () => {
    const source = readFileSync(resolve(import.meta.dir, 'index.tsx'), 'utf8');
    for (const match of source.matchAll(/grain\/([\w-]+\.bin)', import\.meta\.url\)\.href, ratio: (\d+) \/ (\d+)/g)) {
      expect(decodeGrain(load(match[1] ?? '')).ratio).toBeCloseTo(Number(match[2]) / Number(match[3]), 6);
    }
  });
});

describe('grain scene', () => {
  const picture: GrainPicture = decodeGrain(load('ladybird.bin'));

  function stage() {
    const canvas = document.createElement('canvas');
    Object.defineProperty(canvas, 'clientWidth', { value: 200 });
    const context = { setTransform: mock(), clearRect: mock(), beginPath: mock(), moveTo: mock(), arc: mock(), fill: mock(), fillStyle: '' };
    canvas.getContext = (() => context) as unknown as HTMLCanvasElement['getContext'];
    const frames: FrameRequestCallback[] = [];
    const request = globalThis.requestAnimationFrame;
    globalThis.requestAnimationFrame = (callback) => { frames.push(callback); return frames.length; };
    return { canvas, context, frames, restore: () => { globalThis.requestAnimationFrame = request; } };
  }

  test('a still scene draws every grain once and asks for no frame', () => {
    const { canvas, context, frames, restore } = stage();
    try {
      const scene = startGrainScene(canvas, picture, { still: true, ink: () => ({ dark: false, forced: null }) });
      expect(context.arc).toHaveBeenCalledTimes(picture.count);
      expect(frames).toHaveLength(0);
      canvas.dispatchEvent(new PointerEvent('pointermove', { clientX: 10, clientY: 10, pointerType: 'mouse' }));
      expect(frames).toHaveLength(0);
      scene?.destroy();
    } finally { restore(); }
  });

  test('the gathering stops asking for frames once every grain is home', () => {
    const { canvas, context, frames, restore } = stage();
    try {
      const scene = startGrainScene(canvas, picture, { still: false, ink: () => ({ dark: true, forced: null }) });
      let now = performance.now();
      let played = 0;
      while (frames.length > 0 && played < 400) { frames.shift()?.(now); now += 16; played += 1; }
      expect(frames).toHaveLength(0);
      // About 1.1s of 16ms frames, not an idle loop.
      expect(played).toBeGreaterThan(30);
      expect(played).toBeLessThan(120);
      context.arc.mockClear();
      scene?.refresh();
      expect(context.arc).toHaveBeenCalledTimes(picture.count);
      scene?.destroy();
    } finally { restore(); }
  });
});

describe('GrainArt', () => {
  test('is decorative and holds its box before the file arrives', () => {
    globalThis.fetch = mock(() => new Promise<Response>(() => undefined)) as unknown as typeof fetch;
    const { container } = render(<GrainArt id="empty-search" />);
    const art = container.querySelector<HTMLCanvasElement>('canvas[data-grain-art="empty-search"]');
    expect(art?.getAttribute('aria-hidden')).toBe('true');
    expect(Number(art?.style.getPropertyValue('--art-ratio'))).toBeCloseTo(478 / 719, 6);
    expect(art?.style.getPropertyValue('--art-width-desktop')).toBe('170px');
  });

  test('a file that never arrives leaves an empty box and no error', async () => {
    globalThis.fetch = mock(() => Promise.resolve(new Response(null, { status: 503 }))) as unknown as typeof fetch;
    const { container } = render(<GrainArt id="crash" />);
    await act(async () => { await Promise.resolve(); await Promise.resolve(); });
    expect(container.querySelector('canvas')?.dataset.drawn).toBeUndefined();
  });
});
