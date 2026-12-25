import { expect, test, type Locator, type Page } from '@playwright/test';

/*
 * Silk (docs/design.md, "The wait"): what hangs where a picture will be, and
 * how it is drawn off once the picture is there. happy-dom has no WebGL, so
 * what each engine really draws is pinned here.
 */

interface Reading { light: number; cover: number; digest: number }

/** Mean brightness and coverage of a silk canvas, and a digest that changes with any pixel. */
function read(silk: Locator): Promise<Reading> {
  return silk.evaluate((element) => {
    if (!(element instanceof HTMLCanvasElement)) throw new Error('Not a canvas');
    const pixels = element.getContext('2d')?.getImageData(0, 0, element.width, element.height).data ?? new Uint8ClampedArray();
    let light = 0;
    let cover = 0;
    let digest = 0;
    for (let at = 0; at < pixels.length; at += 4) {
      light += (pixels[at] ?? 0) + (pixels[at + 1] ?? 0) + (pixels[at + 2] ?? 0);
      cover += pixels[at + 3] ?? 0;
      digest = (Math.imul(digest, 31) + (pixels[at] ?? 0)) | 0;
    }
    const count = pixels.length / 4;
    return { light: light / count / 3, cover: cover / count / 255, digest };
  });
}

const feedSilk = (page: Page, state: string) => page.locator(`[data-feed-tile] canvas[data-silk="${state}"]`);

for (const reducedMotion of ['no-preference', 'reduce'] as const) {
  test(`the silk of a tile being made moves, that of a queued one hangs still (${reducedMotion})`, async ({ page }) => {
    await page.emulateMedia({ reducedMotion });
    await page.goto('/e2e/harness/index.html?case=grain&tiles=loading');
    const making = feedSilk(page, 'awake');
    const resting = feedSilk(page, 'rest');
    for (const silk of [making, resting]) {
      await expect(silk).toHaveCount(1);
      await expect(silk).toHaveAttribute('data-drawn', 'true');
      await expect(silk).toHaveAttribute('aria-hidden', 'true');
      // Covers its tile from the first frame; the page never shows through.
      expect((await read(silk)).cover).toBeCloseTo(1, 2);
    }
    // Past the moment in which the light comes up.
    await page.waitForTimeout(reducedMotion === 'reduce' ? 200 : 600);
    const before = [await read(making), await read(resting)];
    await page.waitForTimeout(400);
    const after = [await read(making), await read(resting)];
    expect(after[0]?.digest === before[0]?.digest).toBe(reducedMotion === 'reduce');
    expect(after[1]?.digest).toBe(before[1]?.digest);
  });
}

test('the light behind the silk comes up with real progress', async ({ page }) => {
  // Reduced motion holds the cloth still, so only the light can differ.
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.goto('/e2e/harness/index.html?case=grain&tiles=loading');
  await page.evaluate(() => { document.documentElement.dataset.theme = 'dark'; });
  const making = feedSilk(page, 'awake');
  await expect(making).toHaveAttribute('data-drawn', 'true');
  await page.waitForTimeout(200);
  const start = await read(making);
  await page.evaluate(async () => {
    const path = '/src/store/atelier.ts';
    const { useAtelierStore } = await import(path) as { useAtelierStore: { setState: (state: object) => void } };
    useAtelierStore.setState({ tileProgress: { 'tile-grain-running': { progress: 0.9, msPerUnit: 20_000, lastDelta: 0.04, observations: 1, lastAt: Date.now() } } });
  });
  await expect.poll(async () => (await read(making)).light).toBeGreaterThan(start.light * 1.15);
});

test('silk is repainted for the theme, at rest too', async ({ page }) => {
  await page.goto('/e2e/harness/index.html?case=grain&tiles=loading');
  await page.evaluate(() => { document.documentElement.dataset.theme = 'dark'; });
  const resting = feedSilk(page, 'rest');
  await expect.poll(async () => (await read(resting)).light).toBeLessThan(90);
  await page.evaluate(() => { document.documentElement.dataset.theme = 'light'; });
  await expect.poll(async () => (await read(resting)).light).toBeGreaterThan(150);
});

for (const reducedMotion of ['no-preference', 'reduce'] as const) {
  test(`silk is drawn off a finished picture once, and history never wears it (${reducedMotion})`, async ({ page }) => {
    await page.emulateMedia({ reducedMotion });
    await page.setViewportSize({ width: 1024, height: 768 });
    await page.goto('/e2e/studio/index.html?generate=1&generateDelay=100&generateFinish=900&generateTiles=2');
    const history = page.locator('section[data-batch-id="studio-batch-4"]');
    await expect(history.getByRole('button', { name: /^Open image 1/ })).toBeVisible();
    await expect(page.locator('[data-silk]')).toHaveCount(0);
    // Every canvas that starts to open, counted by tile.
    await page.evaluate(() => {
      const seen = new Set<Node>();
      const opened: string[] = [];
      Object.assign(window, { opened });
      new MutationObserver((records) => {
        for (const record of records) {
          const canvases = record.type === 'attributes' ? [record.target] : [...record.addedNodes].flatMap((node) => node instanceof Element ? [...node.querySelectorAll('[data-silk="opening"]')] : []);
          for (const canvas of canvases) {
            if (!(canvas instanceof HTMLElement) || canvas.dataset.silk !== 'opening' || seen.has(canvas)) continue;
            seen.add(canvas);
            opened.push(canvas.closest<HTMLElement>('[data-feed-tile]')?.dataset.feedTile ?? 'rail');
          }
        }
      }).observe(document.body, { subtree: true, childList: true, attributeFilter: ['data-silk'] });
    });
    await page.getByRole('textbox', { name: 'Prompt' }).fill('a brass lamp');
    await page.getByRole('button', { name: 'Generate', exact: true }).click();
    const made = page.locator('section[data-batch-id="studio-generated-1"]');
    await expect(made.locator('canvas[data-silk="awake"]')).toHaveCount(2);
    await expect(made.getByRole('button', { name: /^Open image/ })).toHaveCount(2, { timeout: 5000 });
    await expect(made.locator('img[alt^="Generated image"]').first()).toBeVisible();
    // The canvas leaves with its last thread, so nothing keeps drawing under it.
    await expect(page.locator('[data-silk]')).toHaveCount(0, { timeout: 4000 });
    await expect(made.locator('img[alt^="Generated image"]').first()).toHaveCSS('filter', 'none');
    expect(await page.evaluate(() => [...(window as unknown as { opened: string[] }).opened].sort())).toEqual(['rail', 'studio-generated-1-tile', 'studio-generated-1-tile-1']);
  });
}

test('without WebGL a plain sheet waits, and still gives way to the picture', async ({ page }) => {
  await page.addInitScript(() => {
    HTMLCanvasElement.prototype.getContext = new Proxy(Reflect.get(HTMLCanvasElement.prototype, 'getContext'), {
      apply: (target, canvas, args: unknown[]) => args[0] === 'webgl2' ? null : Reflect.apply(target, canvas, args) as unknown,
    });
  });
  await page.goto('/e2e/studio/index.html?generate=1&generateDelay=100&generateFinish=900');
  await page.getByRole('textbox', { name: 'Prompt' }).fill('a brass lamp');
  await page.getByRole('button', { name: 'Generate', exact: true }).click();
  const silk = page.locator('section[data-batch-id="studio-generated-1"] canvas[data-silk="awake"]');
  await expect(silk).toHaveAttribute('data-flat', 'true');
  expect(await silk.evaluate((element) => getComputedStyle(element).backgroundImage)).toContain('gradient');
  await expect(page.locator('[data-silk]')).toHaveCount(0, { timeout: 5000 });
});

/** Holds a finished picture's thumbnail back: the wait between done and decoded. */
async function handoff(page: Page, query = ''): Promise<{ complete: () => Promise<void>; release: () => Promise<void> }> {
  await page.goto(`/e2e/studio/index.html?modalMotion=1${query}`);
  await expect(page.locator('section[data-batch-id="studio-batch-4"]')).toBeVisible();
  await page.evaluate(async () => {
    const path = '/e2e/studio/fixture.ts';
    const { batches } = await import(path) as { batches: { tiles: { thumbUrl?: string }[] }[] };
    const still = batches[3]?.tiles[0];
    if (!still) throw new Error('Missing Studio still');
    still.thumbUrl = '/e2e/handoff.svg';
    const pending = Promise.withResolvers<Response>();
    const original = window.fetch.bind(window);
    window.fetch = Object.assign((...args: Parameters<typeof fetch>) => args[0] === '/e2e/handoff.svg' ? pending.promise.then((response) => response.clone()) : original(...args), original);
    Object.assign(window, { release: () => {
      pending.resolve(new Response('<svg xmlns="http://www.w3.org/2000/svg" width="64" height="64"><rect width="64" height="64" fill="blue"/></svg>', { headers: { 'Content-Type': 'image/svg+xml' } }));
    } });
    window.__studioMotion?.insert('handoff');
  });
  return {
    complete: () => page.evaluate(() => { window.__studioMotion?.complete('handoff'); }),
    release: () => page.evaluate(() => { (window as unknown as { release: () => void }).release(); }),
  };
}

test('while a finished picture still loads, its actions stay above the silk', async ({ page }) => {
  const { complete, release } = await handoff(page);
  const batch = page.locator('section[data-batch-id="handoff"]');
  await expect(batch.locator('canvas[data-silk="awake"]')).toHaveCount(1);
  await complete();
  const archive = batch.getByRole('button', { name: 'Archive tile' });
  await archive.hover();
  await expect(batch.locator('canvas[data-silk="awake"]')).toHaveCount(1);
  // The canvas takes no pointer, so hit testing cannot see it above: make it
  // take one, and what is painted on top is what is hit.
  await batch.locator('canvas').evaluate((canvas) => { canvas.style.pointerEvents = 'auto'; });
  expect(await archive.evaluate((button) => {
    const box = button.getBoundingClientRect();
    return button.contains(document.elementFromPoint(box.x + box.width / 2, box.y + box.height / 2));
  })).toBe(true);
  await release();
  await expect(batch.locator('canvas')).toHaveCount(0, { timeout: 4000 });
});

test('with reduced motion the light holds from the loading tile to the finished one', async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'reduce' });
  const { complete, release } = await handoff(page);
  const feed = page.locator('section[data-batch-id="handoff"] canvas');
  const rail = page.getByTestId('sidebar-feed').locator('canvas');
  const report = (progress: number | null) => page.evaluate(async (value) => {
    const path = '/src/store/atelier.ts';
    const { useAtelierStore } = await import(path) as { useAtelierStore: { setState: (state: object) => void } };
    useAtelierStore.setState({ tileProgress: value === null ? {} : { 'handoff-tile': { progress: value, msPerUnit: 20_000, lastDelta: 0.04, observations: 1, lastAt: Date.now() } } });
  }, progress);
  await expect(feed).toHaveAttribute('data-drawn', 'true');
  await expect(rail).toHaveAttribute('data-drawn', 'true');
  await page.waitForTimeout(200);
  const dark = await read(feed);
  await report(0.6);
  await expect.poll(async () => (await read(feed)).digest).not.toBe(dark.digest);
  await page.waitForTimeout(200);
  const lit = [(await read(feed)).light, (await read(rail)).light];
  // The last report is cleared some frames before the finished tile renders.
  await report(null);
  await page.waitForTimeout(200);
  expect([(await read(feed)).light, (await read(rail)).light]).toEqual(lit);
  await complete();
  await expect(page.locator('section[data-batch-id="handoff"]').getByRole('button', { name: /^Open image 1/ })).toBeVisible();
  await page.waitForTimeout(200);
  expect((await read(feed)).light).toBeCloseTo(lit[0] ?? 0, 0);
  expect((await read(rail)).light).toBeCloseTo(lit[1] ?? 0, 0);
  await release();
  await expect(feed).toHaveCount(0, { timeout: 4000 });
  await expect(rail).toHaveCount(0, { timeout: 4000 });
});

for (const phone of [false, true]) {
  test(`the rail keeps its silk until its own picture is there (${phone ? 'phone drawer' : 'desktop'})`, async ({ page }) => {
    if (phone) await page.setViewportSize({ width: 390, height: 844 });
    const { complete, release } = await handoff(page);
    const rail = page.getByTestId('sidebar-feed');
    if (phone) {
      // Behind the closed drawer nothing is drawn, history included.
      await expect(rail.locator('canvas')).toHaveCount(0);
      await page.getByRole('button', { name: 'Open menu' }).click();
    }
    // The new batch is the rail's last row; history rows wear no silk.
    const silk = rail.locator('canvas');
    await expect(silk).toHaveCount(1);
    const picture = rail.locator('img').last();
    const before = await rail.locator('img').count();
    await complete();
    await expect(rail.locator('img')).toHaveCount(before + 1);
    await page.waitForTimeout(300);
    await expect(silk).toHaveAttribute('data-silk', 'awake');
    await release();
    await expect(silk).toHaveCount(0, { timeout: 4000 });
    await expect(picture).toBeVisible();
    // Its own picture: the held one is 64 px, which no history still is.
    await expect(picture).toHaveJSProperty('naturalWidth', 64);
  });
}

test('silk that changed out of view is redrawn when it comes back, even at rest', async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.goto('/e2e/harness/index.html?case=grain&tiles=loading');
  await page.evaluate(() => { document.documentElement.dataset.theme = 'dark'; });
  const making = feedSilk(page, 'awake');
  await expect(making).toHaveAttribute('data-drawn', 'true');
  await page.waitForTimeout(200);
  const start = await read(making);
  const away = (hidden: boolean) => making.evaluate((canvas, value) => { canvas.style.translate = value ? '0 -9000px' : ''; }, hidden);
  await away(true);
  await page.waitForTimeout(200);
  await page.evaluate(async () => {
    const path = '/src/store/atelier.ts';
    const { useAtelierStore } = await import(path) as { useAtelierStore: { setState: (state: object) => void } };
    useAtelierStore.setState({ tileProgress: { 'tile-grain-running': { progress: 0.9, msPerUnit: 20_000, lastDelta: 0.04, observations: 1, lastAt: Date.now() } } });
  });
  await page.waitForTimeout(200);
  expect((await read(making)).digest).toBe(start.digest);
  await away(false);
  await expect.poll(async () => (await read(making)).light).toBeGreaterThan(start.light * 1.15);
});
