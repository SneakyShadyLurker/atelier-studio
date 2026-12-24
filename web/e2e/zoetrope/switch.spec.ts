import { expect, test, type Page } from '@playwright/test';
import type { useAtelierStore as Store } from '../../src/store/atelier';

const studio = '/e2e/studio/index.html';
const classic = 'Try the new look';
const zoetrope = 'Back to the old look';

test('a held sidebar press waits for activation to yield the empty Composer and keeps a draft open', async ({ page }) => {
  await page.setViewportSize({ width: 1024, height: 768 });
  await page.goto(studio + '?batches=6');
  const collapse = page.getByRole('button', { name: 'Collapse sidebar' });
  const expand = page.getByRole('button', { name: 'Expand sidebar' });
  const prompt = page.getByRole('textbox', { name: 'Prompt', exact: true });
  await expect(prompt).toBeVisible();
  await collapse.hover();
  await page.mouse.down();
  // Hold through the dock's transition. A yield on pointerdown would
  // finish moving the feed before the sidebar even starts moving.
  await page.waitForTimeout(240);
  await expect(prompt).toBeVisible();
  await expect(collapse).toBeVisible();
  await page.mouse.up();
  await expect(expand).toBeVisible();
  await expect(page.getByRole('button', { name: 'Expand composer', exact: true })).toBeVisible();
  await expand.click();
  await page.getByRole('button', { name: 'Expand composer', exact: true }).click();
  await prompt.fill('A copper observatory at dusk');
  await collapse.click({ delay: 140 });
  await expect(expand).toBeVisible();
  await expect(prompt).toBeVisible();
  await expect(prompt).toHaveValue('A copper observatory at dusk');
});

async function draft(page: Page, seed = false) {
  return page.evaluate(async setup => {
    const path = '/src/store/atelier.ts';
    const { useAtelierStore } = await import(/* @vite-ignore */ path) as { useAtelierStore: typeof Store };
    if (setup) {
      useAtelierStore.getState().setDraft({
        prompt: 'A lighthouse in morning mist',
        rollQueue: [{ id: 'one', seed: 12, source: 'composer', text: 'A lighthouse after dark' }],
      });
    }
    const { view, q, draft: { prompt, rollQueue } } = useAtelierStore.getState();
    return { view, q, prompt, rollQueue };
  }, seed);
}

// WebKit can return adjacent milliseconds for two timeOrigin reads in
// one document. Keep the actual document and reject even a round trip
// through the back/forward cache. A reload also destroys this JS handle.
async function watchDocument(page: Page) {
  return page.evaluateHandle(() => {
    const original = document;
    let left = false;
    window.addEventListener('pagehide', () => { left = true; }, { once: true });
    return () => document === original && !left;
  });
}

async function change(page: Page, destination: 'classic' | 'zoetrope') {
  const name = destination === 'zoetrope' ? classic : zoetrope;
  const control = page.getByRole('button', { name, exact: true }).or(page.getByRole('menuitem', { name, exact: true }));
  if (!await control.isVisible()) await page.getByRole('button', { name: 'Open menu', exact: true }).click();
  await control.click();
  await expect(page.locator('html')).toHaveAttribute('data-ui', destination);
  await expect(page.getByTestId('canvas-scroller')).toBeVisible();
  expect(await page.evaluate(() => localStorage.getItem('atelier.ui'))).toBe(destination);
}

test('switches at the newest end keep following four-up work and the next generation', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto(studio + '?batches=20&fourUp=1&generate=1&generateDelay=80');
  const scroller = page.getByTestId('canvas-scroller');
  const expectEnd = async () => {
    await expect.poll(() => scroller.evaluate(async el => {
      await document.fonts.ready;
      await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
      return Math.abs(el.scrollHeight - el.clientHeight - el.scrollTop);
    })).toBeLessThanOrEqual(1);
  };
  await expect(scroller.locator('section[data-batch-id="studio-batch-4"] [data-feed-tile]')).toHaveCount(4);
  await page.getByRole('textbox', { name: 'Prompt', exact: true }).fill('A brass lamp');
  await expectEnd();
  await change(page, 'zoetrope');
  await expect(page.locator('[data-strip]')).toHaveAttribute('data-rest', 'studio-tile-4-2-extra');
  await page.getByRole('button', { name: 'Line up', exact: true }).click();
  await expectEnd();
  await page.getByRole('button', { name: 'Generate', exact: true }).click();
  const newest = scroller.locator('section[data-batch-id="studio-generated-1"]');
  await expect(newest).toBeInViewport();
  await expectEnd();
  await change(page, 'classic');
  await expect(newest).toBeInViewport();
  await expectEnd();
});

for (const width of [1440, 390]) {
  test(`switching both ways keeps a draft, queue and older search result at ${width} px`, async ({ page }) => {
    test.setTimeout(60_000);
    await page.setViewportSize({ width, height: width === 390 ? 844 : 900 });
    await page.goto(studio + '?paged=1&batches=140&q=harbour');
    const scroller = page.getByTestId('canvas-scroller');
    await expect(scroller.locator('[data-feed-tile]').first()).toBeVisible();
    await expect(page.locator('html')).toHaveAttribute('data-ui', 'classic');
    const sameDocument = await watchDocument(page);
    const before = await draft(page, true);
    expect(before.view).toEqual({ kind: 'unsorted' });
    expect(before.q).toBe('harbour');
    expect(before.rollQueue).toHaveLength(1);
    const tile = scroller.locator(`[data-feed-tile="studio-extra-tile-1-${width === 390 ? '2' : '1'}"]`);
    await expect(tile).toHaveCount(0);
    // Take over the bottom landing with a real wheel gesture and load through
    // five pages. Reaching the oldest row requires keeping more than three.
    await page.mouse.move(width / 2, 220);
    await page.mouse.wheel(0, -180);
    await expect(async () => {
      await scroller.evaluate(el => { el.scrollTop = 0; });
      await expect(tile).toBeAttached({ timeout: 500 });
    }).toPass({ timeout: 25_000 });
    await tile.evaluate(el => { el.scrollIntoView({ block: 'start' }); });
    await expect(tile).toBeInViewport({ ratio: 0.6 });
    for (const to of ['zoetrope', 'classic'] as const) {
      await change(page, to);
      await expect(tile).toBeInViewport({ ratio: 0.6 });
      await expect(scroller.locator('[data-batch-id="studio-extra-1"]').first()).toBeVisible();
      expect(await sameDocument.evaluate(check => check())).toBe(true);
      expect(await draft(page)).toEqual(before);
      expect(new URL(page.url()).searchParams.get('q')).toBe('harbour');
      const focus = width === 390 ? 'Open menu' : to === 'classic' ? classic : zoetrope;
      await expect(page.getByRole('button', { name: focus, exact: true })).toBeFocused();
    }
  });
}

test('the selected scope survives the swap and the look survives a reload', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto(studio + '?view=pinned');
  await expect(page.getByTestId('canvas-scroller')).toBeVisible();
  await change(page, 'zoetrope');
  expect((await draft(page)).view).toEqual({ kind: 'pinned' });
  await page.reload();
  await expect(page.getByRole('button', { name: zoetrope })).toBeVisible();
  await expect(page.locator('html')).toHaveAttribute('data-ui', 'zoetrope');
  await change(page, 'classic');
  expect((await draft(page)).view).toEqual({ kind: 'pinned' });
});

test('clearing an inherited search keeps the field focused for a replacement', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.addInitScript(() => { localStorage.setItem('atelier.ui', 'zoetrope'); });
  await page.goto(studio + '?batches=20&q=harbour');
  const field = page.getByRole('searchbox', { name: 'Search prompts' });
  await expect(field).toHaveValue('harbour');
  await field.fill('');
  await expect(field).toBeFocused();
  await page.keyboard.type('garden');
  await expect(field).toHaveValue('garden');
  await page.keyboard.press('Escape');
  await expect(page.getByRole('button', { name: 'Search prompts' })).toBeFocused();
});

test('a failed shell download keeps the older picture and draft when going back', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.route('**/src/zoetrope/Shell.tsx*', route => route.abort());
  await page.goto(studio + '?batches=20');
  const scroller = page.getByTestId('canvas-scroller');
  await expect(scroller.locator('[data-feed-tile]').first()).toBeVisible();
  const sameDocument = await watchDocument(page);
  const before = await draft(page, true);
  await page.mouse.move(700, 220);
  await page.mouse.wheel(0, -180);
  const tile = scroller.locator('[data-feed-tile="studio-extra-tile-1-1"]');
  await expect(async () => {
    await scroller.evaluate(el => { el.scrollTop = 0; });
    await expect(tile).toBeInViewport({ ratio: 0.6, timeout: 500 });
  }).toPass({ timeout: 10_000 });
  await page.getByRole('button', { name: classic, exact: true }).click();
  await expect(scroller).toHaveCount(0);
  await page.getByRole('button', { name: zoetrope, exact: true }).click();
  await expect(page.locator('html')).toHaveAttribute('data-ui', 'classic');
  await expect(tile).toBeInViewport({ ratio: 0.6 });
  expect(await sameDocument.evaluate(check => check())).toBe(true);
  expect(await draft(page)).toEqual(before);
});

test('the actual inline script chooses the room before the app loads', async ({ page }) => {
  // Stop the entry at the module boundary. No app script or backend is
  // needed to paint the right room on the first frame.
  await page.route('**/src/main.tsx*', route => route.fulfill({ contentType: 'text/javascript', body: '' }));
  await page.route('**/api/**', route => route.abort());
  await page.goto('/');
  const root = page.locator('html');
  await expect(root).toHaveAttribute('data-ui', 'zoetrope');
  expect(await page.evaluate(() => localStorage.getItem('atelier.ui'))).toBeNull();
  await page.evaluate(() => { localStorage.setItem('atelier.ui', 'classic'); });
  await page.reload();
  await expect(root).toHaveAttribute('data-ui', 'classic');
  for (const [room, tone, expected] of [['follow', 'black', 'black'], ['follow', 'white', 'white'],
    ['white', 'black', 'white'], ['black', 'white', 'black']] as const) {
    await page.evaluate(([picked, previous]) => {
      localStorage.setItem('atelier.ui', 'zoetrope');
      localStorage.setItem('atelier.theme', picked === 'white' ? 'dark' : 'light');
      localStorage.setItem('atelier.room', picked);
      localStorage.setItem('atelier.tone', previous);
    }, [room, tone] as const);
    await page.reload();
    await expect(root).toHaveAttribute('data-ui', 'zoetrope');
    await expect(root).toHaveAttribute('data-theme', expected === 'white' ? 'light' : 'dark');
    await expect(root).toHaveAttribute('data-room', expected);
    await expect(page.locator('#root')).toBeEmpty();
  }
});

test('fresh profiles open the strip and a switch back survives a reload', async ({ page }) => {
  await page.goto(studio + '?defaultLook=1');
  const root = page.locator('html');
  await expect(root).toHaveAttribute('data-ui', 'zoetrope');
  await expect(page.locator('[data-strip][data-rest]')).toBeVisible();
  expect(await page.evaluate(() => localStorage.getItem('atelier.ui'))).toBeNull();
  await page.getByRole('button', { name: zoetrope }).click();
  await expect(root).toHaveAttribute('data-ui', 'classic');
  await page.reload();
  await expect(root).toHaveAttribute('data-ui', 'classic');
  await page.getByRole('button', { name: classic }).click();
  await expect(root).toHaveAttribute('data-ui', 'zoetrope');
  await page.reload();
  await expect(page.locator('[data-strip][data-rest]')).toBeVisible();
});

test('blocked storage keeps Classic operable with feedback', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.addInitScript(() => {
    Object.defineProperty(window, 'localStorage', {
      get() { throw new DOMException('Storage blocked', 'SecurityError'); },
    });
  });
  await page.goto(studio);
  await page.getByRole('button', { name: classic }).click();
  const message = 'Couldn’t save your choice. Using the old look.';
  await expect(page.locator('[aria-hidden="true"]').getByText(message, { exact: true })).toBeVisible();
  await expect(page.getByRole('alert')).toHaveText(message);
  await expect(page.locator('html')).toHaveAttribute('data-ui', 'classic');
  await expect(page.getByTestId('canvas-scroller')).toBeVisible();
});

test('a refused variation keeps its own retry when switching back', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.addInitScript(() => { localStorage.setItem('atelier.ui', 'zoetrope'); });
  await page.goto(studio + '?generate=1&handoffs=1');
  await expect(page.locator('[data-strip-target]')).toBeVisible();
  const id = await page.evaluate(async () => {
    const path = '/src/store/atelier.ts';
    const { useAtelierStore } = await import(/* @vite-ignore */ path) as { useAtelierStore: typeof Store };
    const id = crypto.randomUUID();
    useAtelierStore.getState().setDraft({
      prompt: 'A new sentence',
      rollQueue: [{
        id, seed: 1, source: 'composer', text: 'A lighthouse after dark', heldForRetry: true, resolved: true,
        submission: {
          prepared: true, lockedSeed: 39, wantsMotion: false, motionFields: {},
          request: { modelId: 'gpt-image-2.6-sunburst', ratio: '1:1', count: 1 },
        },
      }],
    });
    return id;
  });
  await change(page, 'classic');
  await page.getByRole('button', { name: 'Roll queue, 1 roll' }).click();
  const retry = page.getByRole('button', { name: 'Try again, A lighthouse after dark' });
  await expect(retry).toBeVisible();
  await retry.press('Enter');
  await expect.poll(async () => (await draft(page)).rollQueue.length).toBe(0);
  await expect.poll(() => page.evaluate(() => (window as Window & { __studioRequests?: unknown[] }).__studioRequests))
    .toEqual([expect.objectContaining({ idempotencyKey: id, prompt: 'A lighthouse after dark', seed: 39 })]);
  expect((await draft(page)).prompt).toBe('A new sentence');
});
