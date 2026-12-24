import { expect, test, type Page } from '@playwright/test';
import type { useAtelierStore as Store } from '../../src/store/atelier';

const strip = (page: Page) => page.locator('[data-strip]');
const front = (page: Page) => strip(page).locator('[data-front]');
const generated = (page: Page) => page.evaluate(() => (window as Window & { __studioGenerated?: number }).__studioGenerated);
const newest = 'studio-tile-4-2';
const art = '<svg xmlns="http://www.w3.org/2000/svg" width="360" height="360"><circle cx="180" cy="180" r="160" fill="#78949b"/></svg>';

test.beforeEach(async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.addInitScript(() => { localStorage.setItem('atelier.ui', 'zoetrope'); });
});

async function start(page: Page, params = '') {
  await page.goto('/e2e/studio/index.html?modalMotion=1&writable=1&writeDelay=40' + params);
  await expect(strip(page)).toHaveAttribute('data-rest', newest);
}

async function insert(page: Page, ahead?: number) {
  await page.evaluate(ahead => { window.__studioMotion?.insert('working', ahead); }, ahead);
  await page.getByRole('button', { name: 'Newer pictures' }).click();
  await expect(strip(page)).toHaveAttribute('data-rest', 'working-tile');
}

async function neighbours(page: Page) {
  return strip(page).locator('[data-tile]:not([data-tile="working-tile"])').evaluateAll(nodes => nodes.map(node => {
    const { x, y, width, height } = node.getBoundingClientRect();
    return { id: node.getAttribute('data-tile'), x, y, width, height };
  }));
}

test('queued picture shows its place and cancellation removes it without losing keyboard focus', async ({ page }) => {
  await page.setViewportSize({ width: 360, height: 740 });
  await start(page);
  await insert(page, 2);
  await expect(front(page)).toContainText('Queued, 2 ahead');
  const cancel = front(page).getByRole('button', { name: 'Cancel generation' });
  const box = await cancel.boundingBox();
  expect(box?.width).toBeGreaterThanOrEqual(44);
  expect(box?.height).toBeGreaterThanOrEqual(44);
  await cancel.click();
  await expect(strip(page)).toHaveAttribute('data-rest', newest);
  await expect(strip(page).getByRole('button', { name: /^Open picture/i })).toBeFocused();
  await expect(strip(page).locator('[data-tile="working-tile"]')).toHaveCount(0);
});

test('refinement widens a partial and holds it through a slow decode, with fixed neighbours', async ({ page }) => {
  const ready = Promise.withResolvers<undefined>();
  await page.route('**/final.svg', async route => {
    await ready.promise;
    await route.fulfill({ contentType: 'image/svg+xml', body: art });
  });
  await start(page);
  await insert(page);
  const before = await neighbours(page);
  await expect(front(page)).toContainText(/Rendering\d+s/);
  const bars = front(page).locator('[data-preview]');
  const frame = await page.evaluateHandle(async () => {
    const path = '/src/store/atelier.ts';
    const { useAtelierStore } = await import(/* @vite-ignore */ path) as { useAtelierStore: typeof Store };
    const state = useAtelierStore.getState();
    const url = document.querySelector<HTMLImageElement>('[data-tile="studio-tile-4-1"] img')?.src;
    if (!url) throw new Error('Missing fixture picture');
    const id = 'working-tile';
    state.setTilePreview(id, { url, index: 1 });
    const origin = Date.now();
    const advance = (step: number) => {
      state.setTileProgress(id, { pass: 2, passCount: 2, step, totalSteps: 8, progress: 0.5 + step / 16 }, origin + step * 400);
    };
    advance(1);
    return { advance };
  });
  await expect(front(page)).toContainText('Refine 1 of 8');
  const opening = () => bars.evaluate(node => Number(getComputedStyle(node).getPropertyValue('--opening')));
  const first = await opening();
  await frame.evaluate(({ advance }) => { advance(2); advance(3); advance(4); });
  await expect(front(page).getByRole('progressbar')).toHaveAttribute('aria-valuenow', '75');
  await expect(front(page)).toContainText(/Refine 4 of 8~/);
  await expect.poll(opening).toBeGreaterThan(first);
  await frame.evaluate(({ advance }) => { advance(8); });
  await expect(front(page)).toContainText('Finishing');
  await page.evaluate(() => { window.__studioMotion?.complete('working', { url: '/final.svg' }); });
  const finalImage = front(page).locator('img[src="/final.svg"]');
  try {
    await expect(finalImage).toBeAttached();
    await expect(finalImage).toHaveCSS('opacity', '0');
    await expect(front(page).locator('[data-partial]')).toBeVisible();
    expect(await neighbours(page)).toEqual(before);
  } finally {
    ready.resolve(undefined);
  }
  await expect(finalImage).toHaveCSS('opacity', '1');
  await expect(front(page).locator('[data-partial]')).toHaveCount(0);
  expect(await neighbours(page)).toEqual(before);
});

test('without a partial the blind drifts, respects reduced motion and can finish as a slit', async ({ page }) => {
  await start(page);
  await insert(page);
  const motion = () => front(page).evaluate(node => node.getAnimations({ subtree: true })
    .some(a => a.effect?.getTiming().iterations === Infinity));
  await expect.poll(motion).toBe(true);
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await expect.poll(motion).toBe(false);
  await page.keyboard.press('ArrowLeft');
  await expect(strip(page)).toHaveAttribute('data-rest', newest);
  const before = await neighbours(page);
  await page.evaluate(() => { window.__studioMotion?.complete('working'); });
  await expect(strip(page).locator('[data-tile="working-tile"] [data-ready]')).toHaveCount(1);
  expect(await neighbours(page)).toEqual(before);
  await expect(strip(page).getByRole('button', { name: 'Cancel generation' })).toHaveCount(0);
});

test('a failed render keeps retry explicit and dismiss hands the strip to a surviving picture', async ({ page }) => {
  await start(page);
  await insert(page);
  await page.evaluate(() => { window.__studioMotion?.fail('working'); });
  await expect(front(page)).toContainText('connection');
  await expect(front(page).getByRole('button', { name: 'Retry failed tile' })).toBeVisible();
  await front(page).getByText('Didn’t render').click();
  await expect(strip(page)).toHaveAttribute('data-rest', 'working-tile');
  await front(page).getByRole('button', { name: 'Dismiss failed tile' }).click();
  await expect(strip(page)).toHaveAttribute('data-rest', newest);
  await expect(strip(page).getByRole('button', { name: /^Open picture/i })).toBeFocused();
});

test('an explicit Retry starts one fresh render and follows its acceptance', async ({ page }) => {
  await start(page, '&generate=1&generateFinish=90');
  await insert(page);
  await page.evaluate(() => { window.__studioMotion?.fail('working'); });
  const button = front(page).getByRole('button', { name: 'Retry failed tile' });
  await expect(button).toBeVisible();
  expect(await generated(page)).toBe(0);
  await button.click();
  await expect(strip(page)).toHaveAttribute('data-rest', 'studio-generated-1-tile');
  await expect(front(page).locator('[data-ready]')).toHaveCount(1);
  expect(await generated(page)).toBe(1);
});

test('a refused picture requires a new prompt and has no retry', async ({ page }) => {
  await start(page);
  await insert(page);
  await page.evaluate(() => { window.__studioMotion?.fail('working', true); });
  await expect(front(page)).toContainText('refused');
  await expect(front(page).getByRole('button', { name: /Retry/ })).toHaveCount(0);
  await expect(front(page).getByRole('button', { name: 'Dismiss failed tile' })).toBeVisible();
});

test('media falls back to original, then the whole frame retries without generating', async ({ page }) => {
  let attempts = 0;
  await page.route('**/original.svg', async route => {
    attempts++;
    if (attempts === 1) await route.fulfill({ status: 404 });
    else await route.fulfill({ contentType: 'image/svg+xml', body: art });
  });
  await start(page);
  await insert(page);
  await page.evaluate(() => {
    window.__studioMotion?.complete('working', { thumbUrl: '/missing-thumb', url: '/original.svg' });
  });
  await expect(front(page)).toContainText('Couldn’t load. Retry');
  await expect(strip(page).getByRole('button', { name: /^Retry loading/ })).toBeFocused();
  expect(attempts).toBe(1);
  await front(page).click();
  await expect(front(page).locator('[data-ready]')).toHaveCount(1);
  expect(attempts).toBe(2);
  await expect(page.getByRole('dialog')).toHaveCount(0);
  await expect(strip(page)).toHaveAttribute('data-rest', 'working-tile');
});

test('crossing unvisited pictures starts no downloads until release', async ({ page }) => {
  const requests = new Set<string>();
  await page.route('**/e2e/motion-image.svg?*', async route => {
    requests.add(route.request().url());
    await route.fulfill({ contentType: 'image/svg+xml', body: art });
  });
  await start(page, '&motionMedia=1&batches=140');
  await expect(strip(page).locator('[data-ready]')).toHaveCount(59);
  expect(requests.size).toBe(59);
  await strip(page).evaluate(node => {
    const fire = (type: string, clientX: number) => node.dispatchEvent(new PointerEvent(type, {
      bubbles: true, pointerId: 7, pointerType: 'mouse', clientX, clientY: 100, buttons: 1,
    }));
    fire('pointerdown', 500);
    fire('pointermove', 500 + 80 * 170);
  });
  await expect(front(page)).toHaveAttribute('data-tile', 'studio-extra-tile-101-2');
  await expect(strip(page).locator('[data-tile="' + newest + '"]')).toHaveCount(0);
  // At this point the newly centred window still shares its last eight
  // pictures with the previous window. They keep their decoded images.
  const held = await strip(page).locator('img').evaluateAll(nodes => nodes.map(n => (n as HTMLImageElement).src));
  expect(held).toHaveLength(8);
  expect(held.every(url => requests.has(url))).toBe(true);
  expect(requests.size).toBe(59);
  await strip(page).dispatchEvent('pointermove', {
    pointerId: 7, pointerType: 'mouse', clientX: 500 + 120 * 170, clientY: 100, buttons: 1,
  });
  await expect(front(page)).toHaveAttribute('data-tile', 'studio-extra-tile-81-2');
  await expect(strip(page).locator('img')).toHaveCount(0);
  expect(requests.size).toBe(59);
  await strip(page).dispatchEvent('pointercancel', { pointerId: 7, pointerType: 'mouse' });
  await expect(strip(page)).toHaveAttribute('data-rest', 'studio-extra-tile-81-2');
  await expect(strip(page).locator('[data-ready]')).toHaveCount(60);
  expect(requests.size).toBe(119);
});

test('only the front clip plays, suspended under the viewer and in a hidden tab', async ({ page }) => {
  await page.goto('/e2e/studio/index.html?stripBench=1');
  const clip = strip(page).locator('video');
  await expect(clip).toHaveCount(1);
  await expect(front(page)).toHaveAttribute('data-tile', '960');
  await expect(clip).toHaveJSProperty('paused', false);
  await strip(page).getByRole('button', { name: /^Open picture/i }).press('Enter');
  const close = page.getByRole('button', { name: 'Close lightbox' });
  await expect(close).toBeVisible();
  await expect(clip).toHaveJSProperty('paused', true);
  await close.click();
  await expect(clip).toHaveJSProperty('paused', false);
  await page.evaluate(() => {
    Object.defineProperty(document, 'visibilityState', { configurable: true, value: 'hidden' });
    document.dispatchEvent(new Event('visibilitychange'));
  });
  await expect(clip).toHaveJSProperty('paused', true);
  await page.evaluate(() => {
    Reflect.deleteProperty(document, 'visibilityState');
    document.dispatchEvent(new Event('visibilitychange'));
  });
  await expect(clip).toHaveJSProperty('paused', false);
  await page.keyboard.press('ArrowRight');
  await expect(strip(page)).toHaveAttribute('data-rest', '961');
  await expect(clip).toHaveCount(0);
});
