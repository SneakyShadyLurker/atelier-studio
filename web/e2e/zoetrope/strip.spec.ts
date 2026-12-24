import { expect, test, type Page } from '@playwright/test';
import type { useAtelierStore as Store } from '../../src/store/atelier';

const studio = '/e2e/studio/index.html?modalMotion=1&batches=140';
const strip = (page: Page) => page.locator('[data-strip]');
const front = (page: Page) => strip(page).locator('[data-front]');
const focus = (page: Page) => strip(page).getByRole('button', { name: /^(Open picture|New picture|Loading older|Retry older)/i });
const newest = 'studio-tile-4-2';
const prior = 'studio-tile-4-1';
const older = 'studio-extra-tile-140-2';

async function start(page: Page, params = '') {
  await page.addInitScript(() => { localStorage.setItem('atelier.ui', 'zoetrope'); });
  await page.goto(studio + params);
  await atRest(page, newest);
}

async function atRest(page: Page, id: string) {
  await expect(strip(page)).toHaveAttribute('data-rest', id);
  await expect(front(page)).toHaveAttribute('data-tile', id);
  await expect(front(page)).toBeInViewport();
}

async function box(page: Page) {
  return front(page).evaluate(node => {
    const { x, y, width, height } = node.getBoundingClientRect();
    return { x, y, width, height };
  });
}

test.beforeEach(async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
});

test('one keyboard target survives steps, off-window navigation and a removal', async ({ page }) => {
  await start(page);
  const target = focus(page);
  await target.focus();
  await expect(target).toHaveAccessibleName(/picture 2 of 2, Modernist courtyard/i);
  await expect(strip(page).locator('[data-tile]')).toHaveCount(60);
  await expect(strip(page).locator('[data-tile][data-open]')).toHaveCount(2);
  await expect(strip(page).locator('[data-tile="' + older + '"]')).toHaveCSS('filter', /^grayscale\(1\)/);
  await page.keyboard.press('ArrowLeft');
  await atRest(page, prior);
  await expect(target).toBeFocused();
  await page.keyboard.press('ArrowLeft');
  await atRest(page, older);
  await expect(target).toHaveAccessibleName(/picture 2 of 2, Archive study 140/i);
  await page.keyboard.press('Home');
  await atRest(page, 'studio-extra-tile-1-1');
  await expect(target).toBeFocused();
  await expect(strip(page).locator('[data-tile="' + newest + '"]')).toHaveCount(0);
  await page.keyboard.press('End');
  await atRest(page, ':draft');
  await page.keyboard.press('ArrowLeft');
  await atRest(page, newest);
  await page.evaluate(() => { window.__studioMotion?.remove('studio-batch-4'); });
  await atRest(page, older);
  await expect(target).toBeFocused();
  await page.keyboard.press('Enter');
  const close = page.getByRole('button', { name: 'Close lightbox' });
  await expect(close).toBeVisible();
  await expect(close).toBeFocused();
  // Initial focus must leave the viewer's first Escape free, even after paint.
  await expect(close).toHaveAttribute('data-tip-dismissed', '');
  await page.keyboard.press('Escape');
  await expect(close).toHaveCount(0);
  await atRest(page, older);
  await expect(target).toBeFocused();
});

test('remote arrivals, their completions and generic feed highlights never pull the reader', async ({ page }) => {
  await start(page);
  const before = await box(page);
  await page.evaluate(async () => {
    window.__studioMotion?.insert('other-tab');
    const path = '/src/store/atelier.ts';
    const { useAtelierStore } = await import(/* @vite-ignore */ path) as { useAtelierStore: typeof Store };
    useAtelierStore.getState().followBatch('other-tab');
  });
  const button = page.getByRole('button', { name: 'Newer pictures' });
  await expect(button).toBeVisible();
  await expect(strip(page).locator('[data-tile="other-tab-tile"]')).toHaveCount(1);
  await atRest(page, newest);
  expect(await box(page)).toEqual(before);
  await page.evaluate(() => { window.__studioMotion?.complete('other-tab'); });
  await expect(strip(page).locator('[data-tile="other-tab-tile"] img')).toHaveCount(1);
  await atRest(page, newest);
  expect(await box(page)).toEqual(before);
  await button.click();
  await atRest(page, 'other-tab-tile');
  await expect(button).toHaveCount(0);
  await expect(focus(page)).toBeFocused();
});

test('a picture survives a scope change and a round trip through Classic', async ({ page }) => {
  await start(page);
  await focus(page).focus();
  await page.keyboard.press('Home');
  const first = 'studio-extra-tile-1-1';
  await atRest(page, first);
  await page.getByRole('button', { name: 'Scope, Unsorted' }).click();
  await page.getByRole('menuitemradio', { name: 'Campaign studies 2' }).click();
  await atRest(page, 'studio-tile-2-2');
  await page.goBack();
  await atRest(page, first);
  await page.getByRole('button', { name: 'Open menu' }).click();
  await page.getByRole('menuitem', { name: 'Back to the old look' }).click();
  const classic = page.getByTestId('canvas-scroller');
  await expect(classic.locator('[data-feed-tile="' + first + '"]')).toBeInViewport({ ratio: 0.6 });
  await page.getByRole('button', { name: 'Try the new look' }).click();
  await atRest(page, first);
  await page.getByRole('button', { name: 'Open menu' }).click();
  await page.getByRole('menuitem', { name: 'Back to the old look' }).click();
  await expect(strip(page)).toHaveCount(0);
  await classic.evaluate(node => { node.scrollTop = node.scrollHeight; });
  await expect(classic.locator('[data-feed-tile="' + newest + '"]')).toBeInViewport();
  await page.getByRole('button', { name: 'Try the new look' }).click();
  await atRest(page, newest);
});

test('a real Composer acceptance follows the first picture, another tab cannot steal the selection', async ({ page }) => {
  await start(page, '&generate=1&generateDelay=80&generateFinish=240');
  await focus(page).focus();
  await page.keyboard.press('Home');
  await atRest(page, 'studio-extra-tile-1-1');
  await page.getByRole('button', { name: 'Expand composer', exact: true }).click();
  await page.getByRole('textbox', { name: 'Prompt', exact: true }).fill('A brass lamp');
  await page.getByRole('button', { name: 'Generate', exact: true }).click();
  await atRest(page, 'studio-generated-1-tile');
  await expect(front(page).locator('img')).toHaveCount(1);
  await page.evaluate(() => { window.__studioMotion?.insert('other-tab'); });
  await expect(page.getByRole('button', { name: 'Newer pictures' })).toBeVisible();
  await atRest(page, 'studio-generated-1-tile');
});

test('arrivals during a drag keep both neighbours in place until the finger releases', async ({ page }) => {
  await start(page);
  const initial = await box(page);
  const x = initial.x + initial.width / 2;
  const y = initial.y + initial.height / 2;
  await page.mouse.move(x, y);
  await page.mouse.down();
  await page.mouse.move(x - 45, y);
  await expect(strip(page)).not.toHaveAttribute('data-rest', newest);
  await expect.poll(async () => (await box(page)).width).toBeLessThan(initial.width);
  const during = await box(page);
  await page.evaluate(() => {
    window.__studioMotion?.insert('other-tab');
    window.__studioMotion?.remove('studio-extra-139');
  });
  await expect(strip(page).locator('[data-tile="studio-extra-tile-139-1"]')).toHaveCount(0);
  await expect(strip(page).locator('[data-tile="other-tab-tile"]')).toHaveCount(0);
  await expect(front(page)).toHaveAttribute('data-tile', newest);
  expect(await box(page)).toEqual(during);
  // Release after the 80 ms fling threshold, so this is a held drag.
  await page.waitForTimeout(100);
  await page.mouse.up();
  await atRest(page, newest);
  await expect(strip(page).locator('[data-tile="other-tab-tile"]')).toHaveCount(1);
});

test('wheel follows its dominant axis and hovering a sibling changes the front', async ({ page }) => {
  await start(page);
  await strip(page).locator('[data-tile="' + prior + '"]').hover();
  await atRest(page, prior);
  await page.mouse.wheel(-1, 100);
  await atRest(page, newest);
  await page.mouse.wheel(-100, 1);
  await atRest(page, prior);
  await front(page).click();
  await expect(page.getByRole('button', { name: 'Close lightbox' })).toBeVisible();
});

test.describe('phone input', () => {
  test.use({ hasTouch: true });
  for (const width of [360, 390]) {
    test('three touch areas at ' + String(width), async ({ page }) => {
      await page.setViewportSize({ width, height: width === 360 ? 740 : 844 });
      await start(page);
      const initial = await box(page);
      const y = await strip(page).evaluate(node => node.getBoundingClientRect().top + 8);
      expect(initial.x).toBeGreaterThanOrEqual(44);
      expect(width - initial.x - initial.width).toBeGreaterThanOrEqual(44);
      await page.touchscreen.tap(8, y);
      await atRest(page, prior);
      await page.touchscreen.tap(width - 8, y);
      await atRest(page, newest);
      await page.touchscreen.tap(initial.x + initial.width / 2, y);
      await expect(page.getByRole('button', { name: 'Close lightbox' })).toBeVisible();
    });
  }
});

test('a failed page leaves the loaded row in place and Retry prepends without a jump', async ({ page }) => {
  await start(page, '&paged=1');
  const held = await page.evaluateHandle(() => {
    const first = Promise.withResolvers<undefined>();
    const original = window.fetch.bind(window);
    const cursors: string[] = [];
    let fail = true;
    window.fetch = Object.assign(async (...args: Parameters<typeof fetch>) => {
      const input = args[0];
      const url = new URL(input instanceof Request ? input.url : String(input), location.href);
      const cursor = url.searchParams.get('cursor');
      if (url.pathname === '/api/history' && cursor) {
        cursors.push(cursor);
        if (fail) {
          await first.promise;
          return Response.json({ error: 'Page unavailable' }, { status: 400 });
        }
      }
      return original(...args);
    }, original);
    return {
      cursors,
      rejectPage: () => { first.resolve(undefined); },
      allowRetry: () => { fail = false; },
    };
  });

  // First page has 29 numbered studies from 112 to 140 and the newest
  // studio batch. Approach the oldest loaded picture without reaching it.
  await focus(page).focus();
  for (let i = 0; i < 50; i++) await page.keyboard.press('ArrowLeft');
  await atRest(page, 'studio-extra-tile-116-2');
  await expect.poll(() => held.evaluate(state => state.cursors)).toEqual(['30']);
  const before = await box(page);
  await held.evaluate(state => { state.rejectPage(); });
  const retry = page.getByRole('button', { name: 'Retry older pictures', exact: true });
  await expect(retry).toBeVisible();
  await atRest(page, 'studio-extra-tile-116-2');
  expect(await box(page)).toEqual(before);
  await held.evaluate(state => { state.allowRetry(); });
  await retry.click();
  await expect(strip(page).locator('[data-tile="studio-extra-tile-111-2"]')).toHaveCount(1);
  await expect(retry).toHaveCount(0);
  await expect(focus(page)).toBeFocused();
  expect(await held.evaluate(state => state.cursors)).toEqual(['30', '30']);
  await atRest(page, 'studio-extra-tile-116-2');
  expect(await box(page)).toEqual(before);
});

test('landing on the older cell advances only to the adjoining picture', async ({ page }) => {
  await start(page, '&paged=1&pageDelay=500');
  const target = focus(page);
  await target.focus();
  await page.keyboard.press('Home');
  await atRest(page, 'studio-extra-tile-111-2');
  await expect(target).toBeFocused();
  await page.keyboard.press('ArrowRight');
  await atRest(page, 'studio-extra-tile-112-1');
});
