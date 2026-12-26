import type { Page } from '@playwright/test';
import { expect, test } from '@playwright/test';

/*
 * Phone feed reachability. The composer FLOATS over the scroller, so the only
 * thing keeping the newest batch's tile actions usable is the bottom padding
 * the canvas reserves from `--composer-top` — and the scroll position actually
 * landing at the end of it. happy-dom cannot see either: both are layout.
 *
 * Regression: `scroll-snap-type: y proximity` on the scroller plus
 * `scroll-snap-align: start` on each batch (both `@media (hover: none)`, so
 * phones only) re-snapped every programmatic and user scroll to the last
 * batch's TOP, parking its action row a full composer-height below the fold and
 * yanking the reader back there on every re-measure.
 */
test.use({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true, deviceScaleFactor: 3 });

const COMPOSER_HEIGHT = 150;

interface Reach {
  readonly scrollTop: number;
  readonly maxScroll: number;
  readonly composerTop: number;
  readonly lastActionBottom: number;
}

async function measure(page: Page): Promise<Reach> {
  return page.evaluate(() => {
    const canvas = document.querySelector<HTMLElement>('[data-testid="canvas-scroller"]');
    const composer = document.getElementById('composer');
    if (!canvas || !composer) throw new Error('harness not mounted');
    const rows = document.querySelectorAll<HTMLElement>('[data-batch-id]');
    const last = rows[rows.length - 1];
    const action = last?.querySelector<HTMLElement>('[aria-label="Archive tile"]');
    if (!action) throw new Error('newest batch has no tile action');
    return {
      scrollTop: canvas.scrollTop,
      maxScroll: canvas.scrollHeight - canvas.clientHeight,
      composerTop: composer.getBoundingClientRect().top,
      lastActionBottom: action.getBoundingClientRect().bottom,
    };
  });
}

async function openFeed(page: Page): Promise<void> {
  await page.goto('/e2e/harness/index.html?case=phone-feed&seed=4');
  await expect(page.getByTestId('canvas-scroller')).toBeVisible();
  await page.waitForTimeout(600);
}

async function flingToBottom(page: Page): Promise<void> {
  await page.getByTestId('canvas-scroller').evaluate((el) => { el.scrollTop = el.scrollHeight; });
  await page.waitForTimeout(600);
}

test.describe('phone feed reaches past the composer', () => {
  test('landing on the newest batch leaves its tile actions above the composer', async ({ page }) => {
    await openFeed(page);
    const reach = await measure(page);

    expect(reach.lastActionBottom).toBeLessThan(reach.composerTop);
  });

  test('the reader can rest at the true bottom of the feed', async ({ page }) => {
    await openFeed(page);
    await flingToBottom(page);

    const reach = await measure(page);
    expect(reach.scrollTop).toBeGreaterThanOrEqual(reach.maxScroll - 2);
  });

  test('a row settling to its real height does not yank the reader off the bottom', async ({ page }) => {
    await openFeed(page);
    await flingToBottom(page);

    // Stand in for a clip resolving its true height after metadata loads.
    await page.evaluate(() => {
      const first = document.querySelector<HTMLElement>('[data-batch-id]');
      if (first) first.style.paddingBottom = '60px';
    });
    await page.waitForTimeout(700);

    const reach = await measure(page);
    expect(reach.scrollTop).toBeGreaterThanOrEqual(reach.maxScroll - 2);
    expect(reach.lastActionBottom).toBeLessThan(reach.composerTop);
  });

  test('a composer that grows after landing does not cover the newest batch', async ({ page }) => {
    await openFeed(page);
    await flingToBottom(page);

    // The composer finishes loading (or the prompt wraps): its reserve grows
    // with no feed row changing, so only the scroller's padding moves the end.
    await page.evaluate((height) => {
      document.documentElement.style.setProperty('--composer-top', `${String(height)}px`);
      const composer = document.getElementById('composer');
      if (composer) composer.style.height = `${String(height)}px`;
    }, COMPOSER_HEIGHT + 125);
    await page.waitForTimeout(600);

    const reach = await measure(page);
    expect(reach.scrollTop).toBeGreaterThanOrEqual(reach.maxScroll - 2);
    expect(reach.lastActionBottom).toBeLessThan(reach.composerTop);
  });

  test('the canvas reserves the composer height it is told about', async ({ page }) => {
    await openFeed(page);
    const padding = await page.getByTestId('canvas-scroller').evaluate((el) =>
      Number.parseFloat(getComputedStyle(el).paddingBottom));
    expect(padding).toBeGreaterThan(COMPOSER_HEIGHT);
  });
});

interface FailedLayout {
  readonly frame: { width: number; height: number };
  readonly retry: { top: number; bottom: number };
  readonly dismiss: { top: number; bottom: number };
  readonly frameBottom: number;
}

async function failedLayout(page: Page): Promise<FailedLayout> {
  await page.goto('/e2e/harness/index.html?case=phone-feed&seed=4&failed=1');
  const retry = page.getByRole('button', { name: 'Retry failed tile' });
  await retry.scrollIntoViewIfNeeded();
  await expect(retry).toBeVisible();
  return page.evaluate(() => {
    const retryButton = document.querySelector<HTMLElement>('[aria-label="Retry failed tile"]');
    const dismissButton = document.querySelector<HTMLElement>('[aria-label="Dismiss failed tile"]');
    const frame = retryButton?.closest<HTMLElement>('[style*="--tile-ratio"]');
    if (!retryButton || !dismissButton || !frame) throw new Error('failed tile not mounted');
    const box = frame.getBoundingClientRect();
    const r = retryButton.getBoundingClientRect();
    const d = dismissButton.getBoundingClientRect();
    return {
      frame: { width: box.width, height: box.height },
      retry: { top: r.top, bottom: r.bottom },
      dismiss: { top: d.top, bottom: d.bottom },
      frameBottom: box.bottom,
    };
  });
}

test.describe('failed tile on a phone', () => {
  test('collapses to its content: no image-height card, Retry and Dismiss in one row', async ({ page }) => {
    const layout = await failedLayout(page);

    // A 1:1 tile would be as tall as it is wide; the failure is content height.
    expect(layout.frame.height).toBeLessThan(layout.frame.width * 0.75);
    expect(Math.abs(layout.retry.top - layout.dismiss.top)).toBeLessThanOrEqual(1);
    // Both actions sit inside the collapsed tile and keep the 44px touch floor.
    expect(layout.dismiss.bottom).toBeLessThanOrEqual(layout.frameBottom);
    expect(layout.retry.bottom - layout.retry.top).toBeGreaterThanOrEqual(44);
  });

  test('a collapsed failed batch above the newest keeps the newest tile actions above the composer', async ({ page }) => {
    await page.goto('/e2e/harness/index.html?case=phone-feed&seed=4&failed=1');
    await expect(page.getByTestId('canvas-scroller')).toBeVisible();
    await page.waitForTimeout(600);
    const reach = await measure(page);
    expect(reach.lastActionBottom).toBeLessThan(reach.composerTop);
  });
});

test.describe('failed tile on desktop', () => {
  test.use({ viewport: { width: 1280, height: 800 }, hasTouch: false, isMobile: false, deviceScaleFactor: 1 });

  test('keeps the tile footprint', async ({ page }) => {
    const layout = await failedLayout(page);

    expect(Math.abs(layout.frame.height - layout.frame.width)).toBeLessThanOrEqual(2);
  });
});

/* R11 at phone width: rendered rows match their estimate within 8px. */
test('row estimates match the rendered grid at 390×844', async ({ page }) => {
  await page.goto('/e2e/harness/index.html?case=phone-feed&seed=8&mix=1');
  await expect(page.getByTestId('canvas-scroller')).toBeVisible();
  await page.waitForTimeout(600);
  const rows = await page.evaluate(() => {
    const estimate = (window as unknown as { __feedEstimate: (id: string) => number | null }).__feedEstimate;
    return Array.from(document.querySelectorAll<HTMLElement>('[data-index][data-batch-id]')).map((row) => ({
      id: row.dataset.batchId ?? '',
      rendered: row.offsetHeight,
      estimate: estimate(row.dataset.batchId ?? '') ?? Number.NaN,
    }));
  });
  console.log('phone-estimate-errors', JSON.stringify(rows));
  expect(rows.length).toBeGreaterThan(1);
  for (const row of rows) expect(Math.abs(row.rendered - row.estimate), row.id).toBeLessThanOrEqual(8);
});

/*
 * R10: a tile above the reader's first visible tile inside the same batch
 * changes height (here it fails, and a failed tile is a compact card on a
 * phone): the reader's tile holds within 2px. A change below it moves nothing.
 */
test.describe('intra-batch anchor', () => {
  test.beforeEach(async ({ page }) => {
    await page.goto('/e2e/harness/index.html?case=phone-feed&seed=4&pair=1');
    const feed = page.getByTestId('canvas-scroller');
    // The pair is in the second oldest batch, outside the initial phone window.
    await expect(feed.locator('[data-index="3"]')).toBeInViewport();
    await feed.evaluate((el) => { el.scrollTop = 0; });
  });

  async function tileTop(page: Page, id: string): Promise<number> {
    return page.evaluate((tileId) => {
      const el = document.querySelector<HTMLElement>('[data-testid="canvas-scroller"]');
      const tile = document.querySelector<HTMLElement>(`[data-feed-tile="${tileId}"]`);
      if (!el || !tile) throw new Error(`no tile ${tileId}`);
      return tile.getBoundingClientRect().top - el.getBoundingClientRect().top;
    }, id);
  }

  async function bringTileTo(page: Page, id: string, offset: number): Promise<void> {
    await page.getByTestId('canvas-scroller').evaluate((el, [tileId, at]) => {
      const tile = document.querySelector<HTMLElement>(`[data-feed-tile="${tileId}"]`);
      if (!tile) throw new Error('no tile');
      el.scrollTop += tile.getBoundingClientRect().top - el.getBoundingClientRect().top - at;
    }, [id, offset] as const);
    await page.waitForTimeout(300);
  }

  test('an earlier tile failing in the reader’s batch leaves their tile in place', async ({ page }) => {
    await expect(page.locator('[data-feed-tile="pair-tile-1"]')).toBeAttached();
    await page.waitForTimeout(600);
    // The reader's first visible tile is the second one; the first sits wholly above the viewport.
    await bringTileTo(page, 'pair-tile-1', 4);
    const before = await tileTop(page, 'pair-tile-1');
    expect(await page.locator('[data-feed-tile="pair-tile-0"]').evaluate((tile) => {
      const el = document.querySelector<HTMLElement>('[data-testid="canvas-scroller"]');
      return el ? tile.getBoundingClientRect().bottom - el.getBoundingClientRect().top : Number.NaN;
    })).toBeLessThan(0);
    await page.locator('#fail-tile-0').click();
    await expect(page.locator('[data-feed-tile="pair-tile-0"]')).toContainText(/./);
    await page.waitForTimeout(600);
    const after = await tileTop(page, 'pair-tile-1');
    console.log('intra-batch-anchor', JSON.stringify({ before, after }));
    expect(Math.abs(after - before)).toBeLessThanOrEqual(2);
  });

  test('a later tile failing below the reader does not move the viewport', async ({ page }) => {
    await expect(page.locator('[data-feed-tile="pair-tile-0"]')).toBeAttached();
    await page.waitForTimeout(600);
    await bringTileTo(page, 'pair-tile-0', -80);
    const before = await tileTop(page, 'pair-tile-0');
    const scrollBefore = await page.getByTestId('canvas-scroller').evaluate((el) => el.scrollTop);
    await page.locator('#fail-tile-1').click();
    await page.waitForTimeout(600);
    const after = await tileTop(page, 'pair-tile-0');
    const scrollAfter = await page.getByTestId('canvas-scroller').evaluate((el) => el.scrollTop);
    console.log('intra-batch-below', JSON.stringify({ before, after, scrollBefore, scrollAfter }));
    expect(Math.abs(after - before)).toBeLessThanOrEqual(2);
    expect(Math.abs(scrollAfter - scrollBefore)).toBeLessThanOrEqual(2);
  });
});

/*
 * A turn of the phone. iOS moves the scroller itself in the frame the page
 * changes width, before the rows are laid out; Chromium leaves it alone, so the
 * page's own resize event, which comes at that moment, moves it here.
 */
const UPRIGHT = { width: 390, height: 844 };
const ON_SIDE = { width: 844, height: 340 };

async function openTurningFeed(page: Page) {
  await page.goto('/e2e/studio/index.html?batches=14');
  const scroller = page.getByTestId('canvas-scroller');
  await expect(page.locator('section[data-batch-id="studio-batch-4"]')).toBeVisible();
  // A finished drag, as short as can be before the turn: it ends the landing
  // that re-asserts the end, and must not make the turn look like the reader's.
  const drag = async () => { await scroller.dispatchEvent('touchstart'); await scroller.dispatchEvent('touchmove'); };
  await scroller.evaluate((element) => { window.addEventListener('resize', () => { element.scrollTop -= 426; }); });
  const turn = async (viewport: { width: number; height: number }) => {
    await page.setViewportSize(viewport);
    await page.waitForTimeout(700);
  };
  const fromEnd = () => scroller.evaluate((element) => Math.round(element.scrollHeight - element.clientHeight - element.scrollTop));
  // The picture under the feed's top edge, then that same picture: on its side
  // the feed has two columns, and its neighbour stands before it.
  const place = (id = '') => scroller.evaluate((element, id) => {
    const top = element.getBoundingClientRect().top;
    const tile = Array.from(element.querySelectorAll<HTMLElement>('[data-feed-tile]'))
      .find((node) => (id === '' ? node.getBoundingClientRect().bottom > top : node.dataset.feedTile === id));
    if (!tile) throw new Error('the picture is gone');
    const box = tile.getBoundingClientRect();
    return { id: tile.dataset.feedTile ?? '', past: (top - box.top) / box.height };
  }, id);
  return { scroller, drag, turn, fromEnd, place };
}

test.describe('turning the phone', () => {
  test('keeps the newest picture in view', async ({ page }) => {
    const { drag, turn, fromEnd } = await openTurningFeed(page);
    await expect.poll(fromEnd).toBeLessThanOrEqual(1);
    for (const viewport of [ON_SIDE, UPRIGHT]) {
      await drag();
      await turn(viewport);
      expect(await fromEnd(), `at ${String(viewport.width)}px`).toBeLessThanOrEqual(1);
    }
  });

  test('keeps the picture being looked at where it was', async ({ page }) => {
    const { scroller, drag, turn, place } = await openTurningFeed(page);
    await scroller.evaluate((element) => { element.scrollTop = element.scrollHeight * 0.5; });
    await page.waitForTimeout(400);
    // The second of a pair, which has its neighbour before it on its side.
    await scroller.evaluate((element) => {
      const second = Array.from(element.querySelectorAll<HTMLElement>('[data-feed-tile]')).find((node) => node.dataset.feedTile?.endsWith('-2') && node.getBoundingClientRect().bottom > 200);
      if (second) element.scrollTop += second.getBoundingClientRect().top - element.getBoundingClientRect().top + 100;
    });
    await page.waitForTimeout(400);
    const before = await place();
    expect(before.id).toMatch(/-2$/);
    for (const viewport of [ON_SIDE, UPRIGHT]) {
      await drag();
      await turn(viewport);
      expect((await place(before.id)).past, `at ${String(viewport.width)}px`).toBeCloseTo(before.past, 1);
      // The library's own scrolls between turns, as when an older page loads,
      // do not make its neighbour the picture being looked at.
      await scroller.dispatchEvent('scroll');
      await page.waitForTimeout(100);
    }
  });

  test('gives way to the reader', async ({ page }) => {
    const { scroller, turn, fromEnd } = await openTurningFeed(page);
    await scroller.evaluate((element) => { element.scrollTop = element.scrollHeight * 0.3; });
    await page.waitForTimeout(400);
    await page.setViewportSize(ON_SIDE);
    await page.getByRole('button', { name: /latest/i }).dispatchEvent('click');
    await expect.poll(fromEnd).toBeLessThanOrEqual(1);
    await page.waitForTimeout(1200);
    expect(await fromEnd(), 'the place before the turn is not brought back').toBeLessThanOrEqual(1);
    await turn(UPRIGHT);
    expect(await fromEnd()).toBeLessThanOrEqual(1);
  });
});
