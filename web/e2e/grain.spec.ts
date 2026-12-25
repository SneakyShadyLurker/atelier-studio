import { expect, test, type Locator, type Page } from '@playwright/test';

/*
 * Grain (docs/web-conventions.md): the creatures of the empty states are drawn
 * on a canvas, a tile being made is moving colour grain, and a picture that
 * arrives on that tile resolves out of it. happy-dom paints nothing and runs no
 * animation, so what each engine really shows is pinned here.
 */

async function setTheme(page: Page, theme: 'light' | 'dark'): Promise<void> {
  await page.evaluate((value) => { document.documentElement.dataset.theme = value; }, theme);
}

/** Share of the canvas a drawing covers, and a digest that changes with any pixel. */
function readCanvas(art: Locator): Promise<{ cover: number; digest: string }> {
  return art.evaluate((element) => {
    if (!(element instanceof HTMLCanvasElement)) throw new Error('Not a canvas');
    const pixels = element.getContext('2d')?.getImageData(0, 0, element.width, element.height).data ?? new Uint8ClampedArray();
    let inked = 0;
    let hash = 0;
    for (let at = 0; at < pixels.length; at += 4) {
      if ((pixels[at + 3] ?? 0) > 40) inked += 1;
      hash = (Math.imul(hash, 31) + (pixels[at] ?? 0) + (pixels[at + 3] ?? 0)) | 0;
    }
    return { cover: inked / (pixels.length / 4), digest: String(hash) };
  });
}

/** Waits for the gathering to end: two readings a beat apart are the same. */
async function settled(page: Page, art: Locator): Promise<{ cover: number; digest: string }> {
  await expect(art).toHaveAttribute('data-drawn', 'true');
  let before = await readCanvas(art);
  await expect.poll(async () => {
    await page.waitForTimeout(160);
    const now = await readCanvas(art);
    const same = now.digest === before.digest && now.cover > 0;
    before = now;
    return same;
  }, { timeout: 8000 }).toBe(true);
  return before;
}

for (const theme of ['light', 'dark'] as const) {
  test(`the first-run canvas gathers its creature and then stands still (${theme})`, async ({ page }) => {
    await page.emulateMedia({ reducedMotion: 'no-preference' });
    await page.goto('/e2e/harness/index.html?case=grain');
    await setTheme(page, theme);
    await expect(page.getByRole('heading', { name: 'What would you like to make?' })).toBeVisible();
    const art = page.locator('[data-grain-art="empty-canvas"]');
    await expect(art).toHaveAttribute('aria-hidden', 'true');
    const box = await art.boundingBox();
    expect(box?.width ?? 0).toBeGreaterThan(200);
    if (box) expect(box.width / box.height).toBeCloseTo(742 / 490, 1);
    const picture = await settled(page, art);
    expect(picture.cover).toBeGreaterThan(0.12);
    expect(picture.cover).toBeLessThan(0.7);
  });
}

test('the creature is repainted for the theme, parts around the pointer and comes home', async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'no-preference' });
  await page.goto('/e2e/harness/index.html?case=grain');
  const art = page.locator('[data-grain-art="empty-canvas"]');
  await setTheme(page, 'light');
  const light = await settled(page, art);
  await setTheme(page, 'dark');
  await expect.poll(async () => (await readCanvas(art)).digest).not.toBe(light.digest);
  await setTheme(page, 'light');
  await expect.poll(async () => (await readCanvas(art)).digest).toBe(light.digest);

  const box = await art.boundingBox();
  if (!box) throw new Error('No artwork');
  await page.mouse.move(box.x + box.width * 0.6, box.y + box.height * 0.45, { steps: 4 });
  await expect.poll(async () => (await readCanvas(art)).digest).not.toBe(light.digest);
  await page.mouse.move(box.x - 60, box.y - 60);
  const home = await settled(page, art);
  expect(home.cover).toBeCloseTo(light.cover, 2);
});

test('reduced motion shows the finished creature at once', async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.goto('/e2e/harness/index.html?case=grain');
  const art = page.locator('[data-grain-art="empty-canvas"]');
  await expect(art).toHaveAttribute('data-drawn', 'true');
  const first = await readCanvas(art);
  await page.waitForTimeout(400);
  expect((await readCanvas(art)).digest).toBe(first.digest);
  expect(first.cover).toBeGreaterThan(0.12);
});

test('a state whose artwork cannot be fetched keeps its words', async ({ page }) => {
  await page.route(/hummingbird\.bin/, (route) => route.abort());
  await page.goto('/e2e/harness/index.html?case=grain');
  await expect(page.getByRole('heading', { name: 'What would you like to make?' })).toBeVisible();
  await expect(page.locator('[data-grain-art="empty-canvas"]')).not.toHaveAttribute('data-drawn', 'true');
});

for (const reducedMotion of ['no-preference', 'reduce'] as const) {
  test(`a tile being made is moving grain, a queued one grain at rest (${reducedMotion})`, async ({ page }) => {
    await page.emulateMedia({ reducedMotion });
    await page.goto('/e2e/harness/index.html?case=grain&tiles=loading');
    await expect(page.getByRole('button', { name: 'Cancel generation' })).toHaveCount(2);
    const layers = await page.evaluate(() => Array.from(document.querySelectorAll('[data-feed-tile]')).map((tile) => {
      const layer = Array.from(tile.querySelectorAll<HTMLElement>('[data-visible="true"] *')).find((element) => getComputedStyle(element, '::after').backgroundImage.includes('colour-grain'));
      if (!layer) return null;
      const light = getComputedStyle(layer, '::before');
      const grain = getComputedStyle(layer, '::after');
      return { light: light.backgroundImage.includes('radial-gradient'), animated: [light.animationName, grain.animationName].filter((name) => name !== 'none').length };
    }));
    expect(layers).toHaveLength(2);
    const making = layers.filter((layer) => layer?.light === true);
    const resting = layers.filter((layer) => layer?.light === false);
    expect(making).toHaveLength(1);
    expect(resting).toHaveLength(1);
    expect(making[0]?.animated).toBe(reducedMotion === 'reduce' ? 0 : 2);
    expect(resting[0]?.animated).toBe(0);
  });
}

test('a finished picture resolves out of its grain once, and history never does', async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'no-preference' });
  await page.setViewportSize({ width: 1024, height: 768 });
  await page.goto('/e2e/studio/index.html?generate=1&generateDelay=100&generateFinish=900');
  const history = page.locator('section[data-batch-id="studio-batch-4"]');
  await expect(history.getByRole('button', { name: /^Open image 1/ })).toBeVisible();
  await expect(page.locator('[data-mat="grain"]')).toHaveCount(0);
  await page.evaluate(() => {
    document.body.dataset.dissolves = '0';
    document.addEventListener('animationstart', (event) => {
      if (event.animationName.includes('dissolve')) document.body.dataset.dissolves = String(Number(document.body.dataset.dissolves) + 1);
    });
  });
  await page.getByRole('textbox', { name: 'Prompt' }).fill('a brass lamp');
  await page.getByRole('button', { name: 'Generate', exact: true }).click();
  const made = page.locator('section[data-batch-id="studio-generated-1"]');
  const tiles = made.getByRole('button', { name: /^Open image/ });
  await expect(tiles.first()).toBeVisible({ timeout: 5000 });
  const count = await tiles.count();
  await expect(page.locator('body')).toHaveAttribute('data-dissolves', String(count));
  // The layer leaves with its last grain, so nothing keeps animating under it.
  await expect(made.locator('[data-mat]')).toHaveCount(0, { timeout: 3000 });
  await expect(made.locator('img[alt^="Generated image"]').first()).toHaveCSS('filter', 'none');
  await expect(page.locator('body')).toHaveAttribute('data-dissolves', String(count));
});

for (const theme of ['light', 'dark'] as const) {
  for (const viewport of [{ width: 1280, height: 800 }, { width: 390, height: 844 }]) {
    test(`a batch has no card and a failed tile is flat and tinted (${theme}, ${viewport.width}px)`, async ({ page }) => {
      await page.setViewportSize(viewport);
      await page.goto('/e2e/harness/index.html?case=phone-feed&seed=4&failed=1');
      await setTheme(page, theme);
      const retry = page.getByRole('button', { name: 'Retry failed tile' });
      await retry.scrollIntoViewIfNeeded();
      await expect(retry).toBeVisible();
      const read = await page.evaluate(() => {
        const batches = Array.from(document.querySelectorAll<HTMLElement>('section[data-batch-id]')).map((batch) => {
          const style = getComputedStyle(batch);
          return { background: style.backgroundColor, shadow: style.boxShadow, border: style.borderTopWidth };
        });
        const failed = document.querySelector('[aria-label="Retry failed tile"]')?.closest('[data-feed-tile]');
        const body = failed?.firstElementChild?.firstElementChild;
        return { batches, light: failed ? getComputedStyle(failed).getPropertyValue('--picture-light') : '', fill: body ? getComputedStyle(body).backgroundColor : '', image: body ? getComputedStyle(body).backgroundImage : '' };
      });
      expect(read.batches.length).toBeGreaterThan(0);
      for (const batch of read.batches) expect(batch).toEqual({ background: 'rgba(0, 0, 0, 0)', shadow: 'none', border: '0px' });
      expect(read.light).toBe('rgba(0, 0, 0, 0)');
      expect(read.image).toBe('none');
      expect(read.fill).not.toBe('rgba(0, 0, 0, 0)');
    });
  }
}

test('a picture throws its own colour, and the viewer takes the same light', async ({ page }) => {
  await page.goto('/e2e/studio/index.html');
  const tile = page.locator('section[data-batch-id="studio-batch-4"] [data-feed-tile]').first();
  await expect.poll(() => tile.evaluate((element) => element.style.getPropertyValue('--picture-light')), { timeout: 5000 }).toMatch(/^oklch\(/);
  const light = await tile.evaluate((element) => getComputedStyle(element).getPropertyValue('--picture-light'));
  await tile.getByRole('button', { name: /^Open image/ }).click();
  const dialog = page.getByRole('dialog', { name: /Image preview/ });
  await expect(dialog).toBeVisible();
  await expect.poll(() => dialog.evaluate((element) => {
    const lit = Array.from(element.querySelectorAll<HTMLElement>('[aria-hidden="true"]')).find((node) => node.style.getPropertyValue('--picture-light') !== '');
    return lit ? getComputedStyle(lit).getPropertyValue('--picture-light') : '';
  })).toBe(light);
});

/* State-view placement: the state centres in the space its container owns
   instead of sitting against the container's top edge. */
async function verticalSlack(page: Page, heading: string, regionTop: number, regionBottom: number): Promise<{ above: number; below: number }> {
  const state = page.getByRole('heading', { name: heading }).locator('..');
  const rect = await state.evaluate((element) => {
    // The visible content: first child (artwork) to last child.
    const first = element.firstElementChild?.getBoundingClientRect();
    const last = element.lastElementChild?.getBoundingClientRect();
    return { top: first?.top ?? 0, bottom: last?.bottom ?? 0 };
  });
  return { above: rect.top - regionTop, below: regionBottom - rect.bottom };
}

test('the first-run canvas centres its state above the floating composer', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 900 });
  await page.goto('/e2e/studio/index.html?emptyHistory=1');
  await expect(page.getByRole('heading', { name: 'What would you like to make?' })).toBeVisible();
  const canvasTop = await page.getByTestId('canvas-scroller').evaluate((element) => element.getBoundingClientRect().top);
  const composerTop = await page.locator('#atelier-composer').evaluate((element) => element.getBoundingClientRect().top);
  const slack = await verticalSlack(page, 'What would you like to make?', canvasTop, composerTop);
  expect(slack.above).toBeGreaterThan(60);
  expect(Math.abs(slack.above - slack.below)).toBeLessThan(48);
});

test('an empty Archive centres its state below the header', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 900 });
  await page.goto('/e2e/harness/archive.html?count=0');
  await expect(page.getByRole('heading', { name: 'Nothing archived' })).toBeVisible();
  const headerBottom = await page.getByRole('button', { name: 'Back to Unsorted' }).evaluate((element) =>
    element.closest('header')?.getBoundingClientRect().bottom ?? element.getBoundingClientRect().bottom);
  const slack = await verticalSlack(page, 'Nothing archived', headerBottom, 900);
  expect(slack.above).toBeGreaterThan(60);
  expect(Math.abs(slack.above - slack.below)).toBeLessThan(80);
});

test('the loading state is grain gathering, no glyph', async ({ page }) => {
  await page.goto('/e2e/harness/archive.html?loading=1');
  const status = page.getByRole('status').filter({ hasText: 'Loading archive' });
  await expect(status).toBeVisible();
  await expect(status.locator('svg')).toHaveCount(0);
  const gather = await status.locator('[aria-hidden="true"]').first().evaluate((element) => {
    const style = getComputedStyle(element);
    return { mask: style.maskImage, width: element.getBoundingClientRect().width };
  });
  expect(gather.mask).toContain('radial-gradient');
  expect(gather.width).toBe(44);
});
