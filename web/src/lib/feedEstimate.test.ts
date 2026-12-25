import { describe, expect, test } from 'bun:test';
import type { Batch } from '@atelier/shared';
import { estimateBatchHeight, feedColumns, readFeedChrome, type FeedGeometry } from './feedEstimate';

const tiles = (count: number): Batch['tiles'] => Array.from({ length: count }, (_, index) => ({ id: `t${String(index)}`, seed: index, status: 'loading' as const }));
const chrome = { appHeaderHeight: 60, composerTop: 156, touch: false } as const;
const desktop: FeedGeometry = { containerWidth: 1000, viewportWidth: 1400, viewportHeight: 900, phone: false, ...chrome };
const phone: FeedGeometry = { containerWidth: 360, viewportWidth: 390, viewportHeight: 844, phone: true, ...chrome };
const unknown: FeedGeometry = { containerWidth: null, viewportWidth: 1400, viewportHeight: 900, phone: false, ...chrome };

describe('feed row estimates', () => {
  test('columns follow the grid breakpoints', () => {
    expect(feedColumns(phone)).toBe(1);
    expect(feedColumns(desktop)).toBe(4);
    // Between 480 and 920 the grid auto-fills with --tile-min (18vw clamped to 220..320).
    expect(feedColumns({ ...desktop, containerWidth: 680, viewportWidth: 1000 })).toBe(2);
    expect(feedColumns(unknown)).toBe(4);
  });

  test('a square four-tile batch on a phone is four full-width rows, not one row of four', () => {
    const batch = { ratio: '1:1' as const, tiles: tiles(4) };
    const estimate = estimateBatchHeight(batch, phone);
    const tileWidth = 360;
    expect(estimate).toBe(70 + 4 * tileWidth + 3 * 10 + 32);
  });

  test('on a phone a failed tile is a compact card, not an image footprint', () => {
    const failed = { id: 'f', seed: 1, status: 'failed' as const, error: 'interrupted' as const, completedAt: 1 };
    const mixed = { ratio: '9:16' as const, tiles: [failed, failed, ...tiles(2)] };
    const allLoading = { ratio: '9:16' as const, tiles: tiles(4) };
    const mixedEstimate = estimateBatchHeight(mixed, phone);
    const tileWidth = 360;
    // Below 768px the shell caps at 70dvh (tokens.css).
    const tileHeight = Math.min(tileWidth * (2048 / 1152), 844 * 0.70);
    expect(mixedEstimate).toBe(70 + 2 * 140 + 2 * tileHeight + 3 * 10 + 32);
    expect(mixedEstimate).toBeLessThan(estimateBatchHeight(allLoading, phone));
    // Desktop failed tiles keep the image footprint.
    expect(estimateBatchHeight(mixed, desktop)).toBe(estimateBatchHeight(allLoading, desktop));
  });

  test('a two-column phone sums grid rows, not tiles, and a row is as tall as its tallest card', () => {
    // 600px feed on a 640px phone viewport: --tile-min clamps to 220px, two tracks fit.
    const widePhone: FeedGeometry = { containerWidth: 600, viewportWidth: 640, viewportHeight: 900, phone: true, ...chrome };
    expect(feedColumns(widePhone)).toBe(2);
    const columnWidth = (600 - 10) / 2;
    expect(estimateBatchHeight({ ratio: '1:1', tiles: tiles(4) }, widePhone)).toBe(70 + 2 * columnWidth + 10 + 32);
    const failed = { id: 'f', seed: 1, status: 'failed' as const, error: 'interrupted' as const, completedAt: 1 };
    // A failed card beside an image keeps the image row; a row of two cards is short.
    expect(estimateBatchHeight({ ratio: '1:1', tiles: [failed, ...tiles(3)] }, widePhone)).toBe(70 + 2 * columnWidth + 10 + 32);
    expect(estimateBatchHeight({ ratio: '1:1', tiles: [failed, failed, ...tiles(2)] }, widePhone)).toBe(70 + 140 + columnWidth + 10 + 32);
  });

  test('tall ratios are taller than wide ones at the same width', () => {
    expect(estimateBatchHeight({ ratio: '9:16', tiles: tiles(4) }, desktop))
      .toBeGreaterThan(estimateBatchHeight({ ratio: '16:9', tiles: tiles(4) }, desktop));
  });

  test('a lone tile spans two tracks at four columns and is capped like the shell', () => {
    // Batch/index.module.css: min(72dvh, max(200px, 100dvh - header - 14 - composer top - 122)).
    const lone = estimateBatchHeight({ ratio: '9:16', tiles: tiles(1) }, desktop);
    const columnWidth = (1000 - 3 * 12) / 4;
    const uncapped = (columnWidth * 2 + 12) * (2048 / 1152);
    const roomCap = 900 - 60 - 14 - 156 - 122;
    expect(uncapped).toBeGreaterThan(roomCap);
    expect(roomCap).toBeLessThan(900 * 0.72);
    expect(lone).toBe(40 + roomCap + 44);
  });

  test('a lone tile shrinks with an expanded composer and keeps the 200px floor', () => {
    const expanded = estimateBatchHeight({ ratio: '9:16', tiles: tiles(1) }, { ...desktop, composerTop: 320 });
    expect(expanded).toBe(40 + (900 - 60 - 14 - 320 - 122) + 44);
    const short = estimateBatchHeight({ ratio: '9:16', tiles: tiles(1) }, { ...desktop, viewportHeight: 577, composerTop: 320 });
    expect(short).toBe(40 + 200 + 44);
    // Without a published composer top the CSS fallback (156px) applies.
    expect(estimateBatchHeight({ ratio: '9:16', tiles: tiles(1) }, { ...desktop, composerTop: null }))
      .toBe(estimateBatchHeight({ ratio: '9:16', tiles: tiles(1) }, desktop));
  });

  test('a tablet pair uses both halves of a three-track feed', () => {
    const tablet = { ...desktop, containerWidth: 748, viewportWidth: 820, viewportHeight: 1040, touch: true };
    expect(feedColumns(tablet)).toBe(3);
    expect(estimateBatchHeight({ ratio: '1:1', tiles: tiles(2) }, tablet))
      .toBe(30 + 44 + 12 + (748 - 12) / 2 + 44);
  });

  test('a wide pair or triple fills one row with a cap independent of the composer', () => {
    for (const count of [2, 3]) {
      const columnWidth = (1000 - (count - 1) * 12) / count;
      const landscape = { ratio: '16:9' as const, tiles: tiles(count) };
      const portrait = { ratio: '9:16' as const, tiles: tiles(count) };
      expect(estimateBatchHeight(landscape, desktop)).toBe(40 + columnWidth * (1152 / 2048) + 44);
      expect(estimateBatchHeight(portrait, desktop)).toBe(40 + 450 + 44);
      expect(estimateBatchHeight(portrait, { ...desktop, composerTop: 600 })).toBe(40 + 450 + 44);
      expect(estimateBatchHeight(portrait, { ...desktop, viewportHeight: 390 })).toBe(40 + 200 + 44);
    }
  });

  test('without geometry the flat fallback estimate applies', () => {
    expect(estimateBatchHeight({ ratio: '1:1', tiles: tiles(4) }, unknown)).toBe(40 + 300 + 44);
    expect(estimateBatchHeight(undefined, unknown)).toBe(40 + 300 + 44);
  });

  test('feed chrome reads the custom properties the CSS cap reads', () => {
    const root = document.documentElement;
    root.style.setProperty('--app-header-h', '60px');
    root.style.setProperty('--composer-top', '212px');
    expect(readFeedChrome(root)).toMatchObject({ appHeaderHeight: 60, composerTop: 212 });
    root.style.removeProperty('--composer-top');
    expect(readFeedChrome(root)).toMatchObject({ appHeaderHeight: 60, composerTop: null });
    root.style.removeProperty('--app-header-h');
  });

  test('the oldest row has no margin above it', () => {
    const batch = { ratio: '1:1' as const, tiles: tiles(4) };
    expect(estimateBatchHeight(batch, desktop) - estimateBatchHeight(batch, desktop, true)).toBe(44);
    expect(estimateBatchHeight(batch, phone) - estimateBatchHeight(batch, phone, true)).toBe(32);
  });

  test('the header wraps its controls below the prompt when the reserve does not fit', () => {
    const batch = { ratio: '1:1' as const, tiles: tiles(4) };
    const grid = (width: number) => (width - 3 * 12) / 4;
    // 1000px header: prompt and controls share one 28px row.
    expect(estimateBatchHeight(batch, desktop)).toBe(28 + 12 + grid(1000) + 44);
    // Touch floors: one 44px row while it fits, the prompt line plus that row once it wraps.
    expect(estimateBatchHeight(batch, { ...desktop, touch: true })).toBe(44 + 12 + grid(1000) + 44);
    const narrow = { ...desktop, containerWidth: 680, viewportWidth: 1024 };
    const columns = (680 - 12) / 2;
    expect(estimateBatchHeight(batch, narrow)).toBe(28 + 12 + 2 * columns + 12 + 44);
    expect(estimateBatchHeight(batch, { ...narrow, touch: true })).toBe(30 + 44 + 12 + 2 * columns + 12 + 44);
    // Phones always wrap.
    expect(estimateBatchHeight(batch, { ...phone, touch: true }) - estimateBatchHeight(batch, phone)).toBe(16);
  });
});
