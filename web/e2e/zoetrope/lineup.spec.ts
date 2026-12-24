import { expect, test, type Page } from '@playwright/test';

const studio = '/e2e/studio/index.html?';
const toggle = (page: Page) => page.getByRole('button', { name: 'Line up', exact: true });
const canvas = (page: Page) => page.getByTestId('canvas-scroller');
const strip = (page: Page) => page.locator('[data-strip]');
const target = (page: Page) => page.locator('[data-strip-target]');
const newest = (page: Page) => page.locator('section[data-batch-id="studio-batch-4"]');
const frame = (page: Page, id: string) => page.locator(`[data-feed-tile="${id}"] [data-choose-picture]`);

async function start(page: Page, params = '', width = 1440) {
  await page.setViewportSize({ width, height: width < 768 ? 844 : 900 });
  await page.addInitScript(() => { localStorage.setItem('atelier.ui', 'zoetrope'); });
  await page.goto(studio + params);
  await page.evaluate(async () => { await document.fonts.ready; });
}

async function end(page: Page) {
  await expect(newest(page)).toBeInViewport();
  await expect.poll(() => canvas(page).evaluate(node => Math.abs(node.scrollHeight - node.clientHeight - node.scrollTop))).toBeLessThanOrEqual(1);
}

test('Line up opens at the newest end, keeps the old strip position and retains batch actions', async ({ page }) => {
  await start(page, 'batches=140&fourUp=1&writable=1');
  await expect(strip(page)).toHaveAttribute('data-rest', 'studio-tile-4-2-extra');
  await target(page).press('Home');
  await expect(strip(page)).toHaveAttribute('data-rest', 'studio-extra-tile-1-1');
  await toggle(page).click();
  await expect(toggle(page)).toHaveAttribute('aria-pressed', 'true');
  await expect(page).toHaveURL(/\?layout=lines$/);
  await end(page);
  await expect(strip(page)).toHaveCount(0);
  expect(await canvas(page).locator('section[data-batch-id]').count()).toBeLessThan(30);
  const row = newest(page);
  await row.getByRole('button', { name: 'More actions' }).click();
  await page.getByRole('menuitem', { name: 'Pin batch' }).click();
  await expect(row.getByRole('button', { name: 'Unpin batch' })).toBeVisible();
  await row.getByRole('button', { name: 'Unpin batch' }).click();
  await expect(row.getByRole('button', { name: 'Unpin batch' })).toHaveCount(0);
  await row.getByRole('button', { name: 'More actions' }).click();
  await expect(page.getByRole('menuitem', { name: 'Pin batch' })).toBeEnabled();
  await page.keyboard.press('Escape');
  await expect(row.getByRole('button', { name: 'Copy prompt' })).toBeEnabled();
  await expect(row.getByRole('button', { name: 'Re-roll' })).toBeEnabled();
  await expect(row.getByRole('button', { name: 'Move to collection' })).toBeEnabled();
  await expect(row.getByRole('button', { name: 'Archive batch' })).toBeEnabled();
  const expand = row.getByRole('button', { name: 'Expand tile 3' });
  await expand.focus();
  await expand.press('Enter');
  await expect(page.getByRole('button', { name: 'Close lightbox' })).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(expand).toBeFocused();
  await expect(toggle(page)).toHaveAttribute('aria-pressed', 'true');
  await toggle(page).click();
  await expect(page).toHaveURL(/index\.html$/);
  await expect(strip(page)).toHaveAttribute('data-rest', 'studio-extra-tile-1-1');
});

test('keyboard choice from older pages, Back and Forward retain the exact sibling and query', async ({ page }) => {
  test.setTimeout(60_000);
  await start(page, 'layout=lines&batches=140&paged=1&q=harbour');
  const id = 'studio-extra-tile-1-2';
  await expect(canvas(page).locator('[data-index]').first()).toBeAttached();
  await canvas(page).hover();
  await page.mouse.wheel(0, -180);
  await expect(async () => {
    await canvas(page).evaluate(element => { element.scrollTop = 0; });
    await expect(frame(page, id)).toBeInViewport({ ratio: 0.6, timeout: 500 });
  }).toPass({ timeout: 25000 });
  await frame(page, id).press('Space');
  await expect(strip(page)).toHaveAttribute('data-rest', id);
  await expect(target(page)).toBeFocused();
  await expect(page).toHaveURL(/\?q=harbour$/);
  await page.goBack();
  await expect(page).toHaveURL(/\?q=harbour&layout=lines$/);
  await expect(frame(page, id)).toBeInViewport({ ratio: 0.6 });
  await expect(frame(page, id)).toBeFocused();
  await page.goForward();
  await expect(strip(page)).toHaveAttribute('data-rest', id);
  await expect(page.getByRole('dialog')).toHaveCount(0);
});

test('a held frame press survives the Composer yielding and lands on the strip', async ({ page }) => {
  await start(page, 'layout=lines', 1280);
  const first = frame(page, 'studio-tile-4-1');
  await expect(page.getByRole('button', { name: 'Minimize composer' })).toBeVisible();
  await first.hover({ position: { x: 25, y: 25 } });
  await page.mouse.down();
  await expect(page.getByRole('button', { name: 'Expand composer', exact: true })).toBeVisible();
  await expect.poll(() => page.locator('#atelier-composer').evaluate(node => node.getAnimations({ subtree: true })
    .filter(animation => animation.playState === 'running' && animation.effect?.getComputedTiming().iterations !== Infinity).length)).toBe(0);
  await page.mouse.up();
  await expect(strip(page)).toHaveAttribute('data-rest', 'studio-tile-4-1');
  await expect(target(page)).toBeFocused();
  await expect(page.getByRole('dialog')).toHaveCount(0);
});

test('Line up stays across scopes and search, and a managed route never inherits it', async ({ page }) => {
  await start(page, 'layout=lines&batches=4');
  await end(page);
  await page.getByRole('button', { name: 'Scope, Unsorted' }).click();
  await page.getByRole('menuitemradio', { name: /Campaign studies/ }).click();
  await expect(page).toHaveURL(/\?c=campaign&layout=lines$/);
  await page.getByRole('button', { name: 'Search prompts' }).click();
  await page.getByRole('searchbox').fill('coastal');
  await expect(page).toHaveURL(/\?c=campaign&q=coastal&layout=lines$/);
  await expect(page.locator('[data-lineup]')).toHaveCount(1);
  await page.getByRole('button', { name: 'Collections', exact: true }).click();
  await expect(page).toHaveURL(/\?view=collections$/);
  await expect(toggle(page)).toHaveCount(0);
  await page.goBack();
  await expect(page).toHaveURL(/\?c=campaign&q=coastal&layout=lines$/);
  await expect(toggle(page)).toHaveAttribute('aria-pressed', 'true');
  await expect(page.locator('[data-lineup]')).toHaveCount(1);
});

for (const width of [768, 1024, 1280, 1440, 1680]) {
  test(`aligned prompts and balanced quartets at ${width}px`, async ({ page }) => {
    await start(page, 'layout=lines&fourUp=1&batches=8&textModels=1', width);
    await end(page);
    const geometry = await page.evaluate(() => {
      const brand = document.querySelector('h1 button')?.getBoundingClientRect().left;
      if (brand === undefined) throw new Error('Missing brand');
      const rows = [...document.querySelectorAll('[data-lineup]')].map(grid => {
        const prompt = grid.querySelector('header > div:first-child')?.getBoundingClientRect();
        const pictures = [...grid.querySelectorAll('[data-feed-tile]')].map(tile => tile.getBoundingClientRect());
        const first = pictures[0];
        const facts = grid.querySelector('header ul')?.getBoundingClientRect();
        if (!prompt || !first || !facts) throw new Error('Missing row content');
        return {
          offset: Math.abs(brand - prompt.left), left: first.left, gap: first.left - prompt.right,
          columns: pictures.filter(rect => Math.abs(first.top - rect.top) < 1).length,
          min: Math.min(...pictures.map(rect => rect.width)),
          factsGap: innerWidth >= 1280 ? facts.left - Math.max(...pictures.map(rect => rect.right)) : first.left - facts.right,
          order: grid.closest('[data-index]')?.getAttribute('data-index'),
        };
      });
      return { overflow: document.documentElement.scrollWidth - innerWidth, rows };
    });
    expect(geometry.overflow).toBe(0);
    expect(geometry.rows.length).toBeGreaterThan(1);
    expect(new Set(geometry.rows.map(row => row.left)).size).toBe(1);
    const order = geometry.rows.map(row => Number(row.order));
    expect(order).toEqual([...order].sort((a, b) => a - b));
    for (const row of geometry.rows) {
      expect(row.offset).toBeLessThan(1);
      expect(row.gap).toBeGreaterThanOrEqual(23);
      expect(row.factsGap).toBeGreaterThanOrEqual(23);
      expect(row.min).toBeGreaterThanOrEqual(210);
      expect(row.columns).toBe(width >= 1680 ? 4 : 2);
    }
  });
}

test.describe('phone Line up', () => {
  test.use({ hasTouch: true, isMobile: true });
  test('the menu switches layout and a tap selects the picture without opening the viewer', async ({ page }) => {
    await start(page, 'writable=1&video=1&handoffs=1', 360);
    await expect(strip(page)).toHaveAttribute('data-rest', 'studio-tile-4-2');
    await expect(toggle(page)).toHaveCount(0);
    await page.getByRole('button', { name: 'Open menu' }).tap();
    const choice = page.getByRole('menuitemradio', { name: 'Line up' });
    await expect(choice).not.toBeChecked();
    await choice.tap();
    await expect(newest(page)).toBeVisible();
    await expect(page).toHaveURL(/\?layout=lines$/);
    const tile = frame(page, 'studio-tile-4-1');
    await tile.scrollIntoViewIfNeeded();
    const geometry = await newest(page).evaluate(row => {
      const gallery = row.querySelector('[data-testid="lineup-pictures"]')?.getBoundingClientRect();
      const action = row.querySelector('[aria-label="Archive batch"]')?.getBoundingClientRect();
      if (!gallery || !action) throw new Error('Missing gallery or actions');
      return {
        gap: action.top - gallery.bottom,
        small: [...row.querySelectorAll('button')].filter(button => {
          const box = button.getBoundingClientRect();
          return box.width < 44 || box.height < 44;
        }).map(button => button.getAttribute('aria-label')),
      };
    });
    expect(geometry.small).toEqual([]);
    expect(geometry.gap).toBeGreaterThanOrEqual(0);
    await tile.tap({ position: { x: 40, y: 45 } });
    await expect(strip(page)).toHaveAttribute('data-rest', 'studio-tile-4-1');
    await expect(page.getByRole('dialog')).toHaveCount(0);
    await expect(target(page)).toBeFocused();
  });
});

for (const width of [768, 1024, 1279, 1280]) {
  test(`newest quartet keeps its description and controls in sight with search and dock open at ${width}px`, async ({ page }) => {
    await start(page, 'layout=lines&batches=140&fourUp=1&textModels=1&q=harbour', width);
    await page.setViewportSize({ width, height: 800 });
    const row = page.locator('section[data-batch-id="studio-extra-140"]');
    await expect(row).toBeInViewport();
    await expect(page.getByRole('textbox', { name: 'Prompt', exact: true })).toBeVisible();
    await expect.poll(() => page.evaluate(() => {
      const feed = document.querySelector('[data-testid="canvas-scroller"]');
      const scope = document.querySelector('[aria-label="Scope, Unsorted"] span');
      const dock = document.querySelector('#atelier-composer');
      const row = document.querySelector('section[data-batch-id="studio-extra-140"]');
      const prompt = row?.querySelector('header > div:first-child');
      const actions = row?.querySelector('[aria-label="More actions"]');
      if (!feed || !scope || !dock || !prompt || !actions) return null;
      const exposed = (element: Element) => {
        const rect = element.getBoundingClientRect();
        return rect.top >= feed.getBoundingClientRect().top && rect.bottom <= dock.getBoundingClientRect().top;
      };
      return {
        label: scope.scrollWidth <= scope.clientWidth,
        prompt: exposed(prompt),
        actions: exposed(actions),
        end: Math.abs(feed.scrollHeight - feed.scrollTop - feed.clientHeight) <= 1,
      };
    })).toEqual({ label: true, prompt: true, actions: true, end: true });
    await row.getByRole('button', { name: 'More actions' }).click();
    await expect(page.getByRole('menuitem', { name: 'Pin batch' })).toBeVisible();
  });
}

test('long descriptions, a single survivor and Undo stay in the same measured row', async ({ page }) => {
  await start(page, 'layout=lines&desk=long&writable=1&writeDelay=40&batches=8', 1024);
  await end(page);
  const row = newest(page);
  await row.getByRole('button', { name: 'More actions' }).click();
  await page.getByRole('menuitem', { name: 'Show full prompt' }).click();
  const full = page.getByRole('dialog', { name: 'Full prompt' });
  await expect(full).toBeVisible();
  expect((await full.innerText()).length).toBeGreaterThan(5000);
  await page.keyboard.press('Escape');
  await expect(full).toHaveCount(0);
  const first = row.locator('[data-feed-tile]').first();
  await first.hover();
  await first.getByRole('button', { name: 'Archive tile' }).click();
  await expect(row.locator('[data-feed-tile]')).toHaveCount(1);
  await expect(frame(page, 'studio-tile-4-2')).toBeInViewport();
  const size = await first.boundingBox();
  if (!size) throw new Error('No survivor after archive');
  expect(size.height).toBeLessThanOrEqual(422);
  expect(size.width).toBeLessThanOrEqual(640);
  await page.getByRole('button', { name: 'Undo' }).click();
  await expect(row.locator('[data-feed-tile]')).toHaveCount(2);
  await expect(toggle(page)).toHaveAttribute('aria-pressed', 'true');
  await expect(page.getByRole('dialog')).toHaveCount(0);
});

test('each side column stays inside its own row throughout a scroll across quartets', async ({ page }) => {
  await start(page, 'layout=lines&batches=20&fourUp=1', 1280);
  await end(page);
  const checked = await canvas(page).evaluate(async node => {
    const bottom = node.scrollTop;
    let comparisons = 0;
    for (let distance = 0; distance <= 1050; distance += 50) {
      node.scrollTop = bottom - distance;
      await new Promise(resolve => requestAnimationFrame(() => { requestAnimationFrame(resolve); }));
      for (const row of node.querySelectorAll('[data-lineup]')) {
        const bounds = row.getBoundingClientRect();
        if (bounds.bottom < node.getBoundingClientRect().top || bounds.top >= innerHeight) continue;
        for (const side of row.querySelectorAll('header > div')) {
          const box = side.getBoundingClientRect();
          if (box.top < bounds.top - 1 || box.bottom > bounds.bottom + 1) {
            throw new Error('Side column left its own batch');
          }
          comparisons++;
        }
      }
    }
    return comparisons;
  });
  expect(checked).toBeGreaterThan(40);
});
