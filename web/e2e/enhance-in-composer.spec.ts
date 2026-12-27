import { devices, expect, test, type Page } from '@playwright/test';

/*
 * Enhance without generating (Settings, Text models): the rewrite lands in the
 * Composer, Undo brings the prompt back and nothing is sent to the image model.
 */

const STUDIO = '/e2e/studio/index.html?textModels=1&generate=1';
const REWRITE = 'A weathered stone lighthouse stands on a basalt headland at dusk, its lamp just lit and throwing a warm cone through thin sea mist. Low waves break white along the rocks below, two small fishing boats head home on slate-blue water, and the last band of apricot light sits under heavy violet cloud. Shot from the cliff path at eye level, deep focus, fine natural grain, cool shadows against the amber of the lamp, wet grass in the near foreground bending in the wind.';

/** Answers the writer over the studio's offline fetch: after `delay` ms, or once `finishRewrite` is called. */
async function withWriter(page: Page, delay: number | 'held'): Promise<void> {
  await page.addInitScript(({ text, wait }) => {
    let inner = window.fetch.bind(window);
    const answer = `event: delta\ndata: ${JSON.stringify({ text })}\n\nevent: done\ndata: {}\n\n`;
    const withEnhance = (input: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
      const url = new URL(input instanceof Request ? input.url : String(input), location.origin);
      if (url.pathname !== '/api/enhance-prompt') return inner(input, init);
      return new Promise((resolve) => {
        const finish = () => { resolve(new Response(answer, { headers: { 'Content-Type': 'text/event-stream' } })); };
        if (wait === 'held') (window as Window & { __finishRewrite?: () => void }).__finishRewrite = finish;
        else setTimeout(finish, wait);
      });
    };
    Object.defineProperty(window, 'fetch', { configurable: true, get: () => withEnhance, set: (value: typeof fetch) => { inner = value; } });
  }, { text: REWRITE, wait: delay });
}

const finishRewrite = (page: Page) => page.evaluate(() => { (window as Window & { __finishRewrite?: () => void }).__finishRewrite?.(); });
const generated = (page: Page) => page.evaluate(() => (window as Window & { __studioGenerated?: number }).__studioGenerated ?? 0);
const composer = (page: Page) => page.getByTestId('composer-drop-surface');
const field = (page: Page) => page.getByRole('textbox', { name: 'Prompt', exact: true });
const enhance = (page: Page) => composer(page).getByRole('button', { name: 'Enhance prompt', exact: true });
const undo = (page: Page) => composer(page).getByRole('button', { name: 'Undo Enhance', exact: true });

/** Turns the setting on where a person does, then goes back to the feed. */
async function turnOn(page: Page): Promise<void> {
  await page.goto(`${STUDIO}&view=settings&section=text-models`);
  await page.getByRole('switch', { name: 'Enhance without generating', exact: true }).click();
  await page.getByRole('button', { name: 'Back to Unsorted' }).click();
}

test('the rewrite glides into the Composer, Undo restores the prompt, and the buttons stay put', async ({ page }) => {
  await withWriter(page, 'held');
  await turnOn(page);
  await field(page).fill('a lighthouse at dusk');
  await expect(undo(page)).toHaveAttribute('aria-disabled', 'true');
  const bottoms = async () => Promise.all([enhance(page), undo(page)].map(async (button) => {
    const box = await button.boundingBox();
    if (!box) throw new Error('missing button');
    return [box.x, box.y + box.height, box.width].map(Math.round);
  }));
  const before = await bottoms();
  const short = (await field(page).boundingBox())?.height ?? 0;

  await enhance(page).click();
  await expect(enhance(page)).toHaveAttribute('aria-busy', 'true');
  await expect(field(page)).toHaveValue('a lighthouse at dusk');
  await finishRewrite(page);
  await expect(field(page)).toHaveValue(REWRITE);
  await expect(undo(page)).not.toHaveAttribute('aria-disabled', 'true');
  await expect.poll(async () => (await field(page).boundingBox())?.height ?? 0).toBeGreaterThan(short + 40);
  await expect.poll(() => field(page).evaluate((el) => el.getAnimations().length)).toBe(0);
  expect(await field(page).evaluate((el) => el.scrollTop)).toBe(0);
  expect(await bottoms()).toEqual(before);

  // By keyboard: Safari does not focus a clicked button.
  await undo(page).focus();
  await page.keyboard.press('Enter');
  await expect(field(page)).toHaveValue('a lighthouse at dusk');
  await expect(undo(page)).toBeFocused();
  await expect.poll(async () => (await field(page).boundingBox())?.height).toBe(short);
  expect(await generated(page)).toBe(0);
});

test('a rewrite waiting to be read keeps the Composer open while images generate', async ({ page }) => {
  await page.clock.install();
  await withWriter(page, 100);
  await turnOn(page);
  await field(page).fill('a lighthouse at dusk');
  await page.getByRole('button', { name: 'Generate', exact: true }).click();
  await expect.poll(() => generated(page)).toBe(1);
  const expand = page.getByRole('button', { name: 'Expand composer', exact: true });
  if (await expand.isVisible()) await expand.click();
  await enhance(page).click();
  await page.clock.runFor(500);
  await expect(field(page)).toHaveValue(REWRITE);
  await enhance(page).evaluate((button: HTMLElement) => { button.blur(); });
  await page.mouse.move(5, 5);
  await page.clock.runFor(20_000);
  await expect(expand).toBeHidden();
  // The prompt already sent has nothing left to read: the same wait yields.
  await undo(page).click();
  await undo(page).evaluate((button: HTMLElement) => { button.blur(); });
  await page.mouse.move(5, 5);
  await page.clock.runFor(20_000);
  await expect(expand).toBeVisible();
});

test('reloading the page keeps the setting, the rewrite and the prompt behind it', async ({ page }) => {
  await withWriter(page, 50);
  await page.goto('/e2e/studio/session.html');
  await expect(field(page)).toBeVisible();
  await page.evaluate(async (path) => {
    const { useAtelierStore } = await import(path) as { useAtelierStore: { getState: () => { setEnhanceMode: (mode: 'composer') => void } } };
    useAtelierStore.getState().setEnhanceMode('composer');
  }, '/src/store/atelier.ts');
  await field(page).fill('a {{random::red::red}} fox');
  await enhance(page).click();
  await expect(field(page)).toHaveValue(REWRITE);
  await page.reload();
  await expect(field(page)).toHaveValue(REWRITE);
  await expect(enhance(page)).toBeVisible();
  await undo(page).click();
  await expect(field(page)).toHaveValue('a {{random::red::red}} fox');
});

test('on a phone the collapsed bar opens the Composer without the keyboard', async ({ browser }) => {
  const context = await browser.newContext(devices['iPhone 13']);
  try {
    const page = await context.newPage();
    await withWriter(page, 300);
    await turnOn(page);
    await page.getByRole('button', { name: 'Expand composer', exact: true }).tap();
    await field(page).fill('a lighthouse at dusk');
    await page.getByRole('button', { name: 'Collapse composer', exact: true }).tap();
    const bar = page.getByRole('button', { name: 'Expand composer', exact: true });
    await expect(bar).toBeVisible();
    await bar.locator('..').getByRole('button', { name: 'Enhance prompt', exact: true }).tap();
    await expect(field(page)).toHaveValue(REWRITE);
    await expect(enhance(page)).toBeFocused();
    await expect(undo(page)).toBeInViewport();
  } finally {
    await context.close();
  }
});

test('a notice stays on the screen above a Composer that fills it', async ({ browser }) => {
  const context = await browser.newContext({ ...devices['iPhone 13'], viewport: { width: 390, height: 380 } });
  try {
    const page = await context.newPage();
    await withWriter(page, 'held');
    await turnOn(page);
    await page.getByRole('button', { name: 'Expand composer', exact: true }).tap();
    await field(page).fill(REWRITE);
    await enhance(page).tap();
    await expect(enhance(page)).toHaveAttribute('aria-busy', 'true');
    await field(page).fill('mine');
    await field(page).fill(REWRITE);
    // The other copy is the screen readers' live region.
    const notice = page.getByText('Enhance stopped because the Composer changed.').filter({ visible: true }).last();
    await expect(notice).toBeVisible();
    await expect.poll(async () => (await notice.boundingBox())?.y ?? -1).toBeGreaterThanOrEqual(0);
  } finally {
    await context.close();
  }
});

for (const width of [320, 360, 375]) {
  test(`Stop, Enhance${width === 320 ? '' : ', Undo'} and Generate share a ${String(width)}px phone while the queue drains`, async ({ browser }) => {
    const context = await browser.newContext({ ...devices['iPhone 13'], viewport: { width, height: 740 } });
    try {
      const page = await context.newPage();
      await page.goto('/e2e/studio/index.html?textModels=1&generate=1&generateCap=1&generateDelay=50&view=settings&section=text-models');
      await page.getByRole('switch', { name: 'Enhance without generating', exact: true }).tap();
      await page.getByRole('button', { name: 'Back to Unsorted' }).tap();
      const expand = page.getByRole('button', { name: 'Expand composer', exact: true });
      const stop = page.getByRole('button', { name: 'Stop working through the queue', exact: true });
      await expand.tap();
      await field(page).fill('a lighthouse at dusk');
      await expect(async () => {
        if (await expand.isVisible()) await expand.tap();
        await page.getByRole('button', { name: /^Generate/ }).tap();
        await expect(stop).toBeVisible({ timeout: 500 });
      }).toPass({ timeout: 15_000 });
      if (await expand.isVisible()) await expand.tap();
      let right = 0;
      if (width === 320) await expect(undo(page)).toBeHidden();
      for (const button of [stop, enhance(page), ...(width === 320 ? [] : [undo(page)]), page.getByRole('button', { name: /^Generate/ })]) {
        await expect.poll(async () => {
          const box = await button.boundingBox();
          return box !== null && box.x + box.width <= width && box.width >= 43.9 && box.height >= 43.9
            && await button.evaluate((el) => el.scrollWidth <= el.clientWidth + 1);
        }).toBe(true);
        const box = await button.boundingBox();
        expect(box?.x ?? -1, 'in a row, none over another').toBeGreaterThanOrEqual(right);
        right = (box?.x ?? 0) + (box?.width ?? 0);
      }
    } finally {
      await context.close();
    }
  });
}
