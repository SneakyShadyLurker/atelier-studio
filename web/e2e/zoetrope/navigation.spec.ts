import { expect, test, type Page } from '@playwright/test';

const studio = '/e2e/studio/index.html?';
const bar = (page: Page) => page.getByRole('navigation', { name: 'Studio' });
const menu = (page: Page) => bar(page).getByRole('button', { name: 'Open menu' });
const scope = (page: Page) => bar(page).getByRole('button', { name: /^Scope,/ });
const action = (page: Page, name: string) => bar(page).getByRole('button', { name, exact: true });
const row = (page: Page, name: string | RegExp) => page.getByRole('menuitemradio', { name });

async function view(page: Page, name: string) {
  const button = action(page, name);
  if (await button.isVisible()) await button.click();
  else {
    await menu(page).click();
    await row(page, name).click();
  }
  await expect(page.getByRole('main').getByRole('heading', { name, exact: true }).first()).toBeVisible();
  await expect(page.getByRole('link', { name: 'Skip to content' })).toBeAttached();
}

test.beforeEach(async ({ page }) => {
  await page.addInitScript(() => {
    localStorage.setItem('atelier.ui', 'zoetrope');
    localStorage.setItem('atelier.theme', 'dark');
  });
});

for (const width of [1440, 390]) {
  test('scopes, managed views and browser history at ' + String(width), async ({ page }) => {
    await page.setViewportSize({ width, height: 900 });
    await page.goto(studio + 'textModels=1');
    await expect(scope(page)).toHaveAccessibleName('Scope, Unsorted');
    await expect(page.getByRole('heading', { level: 1, name: 'Atelier' })).toHaveCount(1);
    await expect(page.locator('#atelier-sidebar')).toHaveCount(0);
    await scope(page).click();
    await expect(row(page, 'Unsorted 1')).toBeChecked();
    await expect(row(page, 'Unsorted 1')).toBeFocused();
    await page.keyboard.press('ArrowDown');
    await expect(row(page, 'Pinned 1')).toBeFocused();
    await page.keyboard.press('Enter');
    await expect(page).toHaveURL(/\?view=pinned$/);
    await expect(scope(page)).toHaveAccessibleName('Scope, Pinned');
    await scope(page).click();
    await row(page, 'Campaign studies 2').click();
    await expect(page).toHaveURL(/\?c=campaign$/);
    await expect(scope(page)).toHaveAccessibleName('Scope, Campaign studies');
    await view(page, 'Prompt Library');
    await expect(page).toHaveURL(/\?view=prompts$/);
    await expect(scope(page)).toHaveAccessibleName('Scope, Campaign studies');
    await scope(page).click();
    await expect(page.getByRole('menuitemradio', { checked: true })).toHaveCount(0);
    await page.keyboard.press('Escape');
    await expect(scope(page)).toBeFocused();
    await page.goBack();
    await expect(page).toHaveURL(/\?c=campaign$/);
    await expect(page.getByTestId('canvas-scroller')).toBeVisible();
    await page.goForward();
    await expect(page).toHaveURL(/\?view=prompts$/);
    await expect(page.getByRole('main').getByRole('heading', { name: 'Prompt Library' }).first()).toBeVisible();
    await view(page, 'Text models');
    await expect(page).toHaveURL(/\?view=text-models$/);
    await view(page, 'Archive');
    await scope(page).click();
    await expect(row(page, 'Everything archived 0')).toBeChecked();
    await expect(row(page, /Campaign studies/)).toHaveCount(0);
    await row(page, 'Unsorted 0').click();
    await expect(page).toHaveURL(/\?view=archive&archive=unsorted$/);
    await expect(scope(page)).toHaveAccessibleName('Scope, Archive, unsorted');
    await action(page, 'Atelier').click();
    await expect(page.getByTestId('canvas-scroller')).toBeVisible();
    await expect(scope(page)).toHaveAccessibleName('Scope, Unsorted');
  });

  test('keyboard, search, room and API keys at ' + String(width), async ({ page }) => {
    await page.setViewportSize({ width, height: 900 });
    await page.goto(studio);
    await expect(scope(page)).toBeVisible();
    const skip = page.getByRole('link', { name: 'Skip to composer' });
    await skip.focus();
    await page.keyboard.press(page.context().browser()?.browserType().name() === 'webkit' ? 'Alt+Tab' : 'Tab');
    await expect(action(page, 'Atelier')).toBeFocused();
    const search = action(page, 'Search prompts');
    await search.click();
    const field = page.getByRole('searchbox', { name: 'Search prompts' });
    await expect(field).toBeFocused();
    await field.fill('harbour');
    await expect(page).toHaveURL(/\?q=harbour$/);
    await page.keyboard.press('Escape');
    await expect(search).toBeFocused();
    await expect(page).toHaveURL(/index\.html$/);
    await (width === 390 ? menu(page) : action(page, 'Room')).click();
    await expect(row(page, 'Always black')).toBeChecked();
    await row(page, 'Always white').click();
    await expect(page.locator('html')).toHaveAttribute('data-theme', 'light');
    expect(await page.evaluate(() => [localStorage.getItem('atelier.theme'), localStorage.getItem('atelier.room')]))
      .toEqual(['dark', 'white']);
    await menu(page).click();
    await page.getByRole('menuitem', { name: 'API keys' }).click();
    await expect(page.getByRole('dialog', { name: /Google API key/ })).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(page.getByRole('dialog')).toHaveCount(0);
    await skip.focus();
    await page.keyboard.press('Enter');
    await expect(page.locator('#atelier-composer textarea').first()).toBeFocused();
  });
}

test('direct links keep the same scope or managed page in Classic', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  for (const [query, name] of [
    ['q=harbour', 'Unsorted'], ['c=campaign', 'Campaign studies'], ['view=pinned', 'Pinned'],
    ['view=prompts', 'Prompt Library'], ['view=text-models', 'Text models'],
    ['view=archive', 'Archive'], ['view=archive&archive=pinned', 'Archive'],
    ['view=archive&archive=unsorted', 'Archive'], ['view=archive&c=campaign', 'Archive'],
  ] as const) {
    await page.goto(studio + query);
    const heading = page.getByRole('main').getByRole('heading', { name, exact: true }).first();
    await expect(heading).toBeAttached();
    await expect(page).toHaveURL(studio + query);
    await action(page, 'Back to the old look').click();
    await expect(page.locator('html')).toHaveAttribute('data-ui', 'classic');
    await expect(heading).toBeVisible();
    await expect(page).toHaveURL(studio + query);
  }
});

test('gated library falls back, text entry follows admin and inventory', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto(studio + 'view=prompts&libraryGated=1&noTextModels=1');
  await expect(scope(page)).toHaveAccessibleName('Scope, Unsorted');
  await expect(page).toHaveURL(/index\.html$/);
  await expect(action(page, 'Prompt Library')).toHaveCount(0);
  await expect(action(page, 'Text models')).toHaveCount(0);
  await page.goto(studio + 'noTextModels=1&textAdmin=1');
  await expect(action(page, 'Text models')).toBeVisible();
  await page.goto(studio + 'textModels=1');
  await expect(action(page, 'Text models')).toBeVisible();
});

test('64 character scope, compact actions and focus across resizes', async ({ page }, info) => {
  const name = 'W'.repeat(64);
  await page.goto(studio + 'textModels=1&longCollection=1&c=campaign');
  await expect(scope(page)).toHaveAccessibleName('Scope, ' + name);
  await page.evaluate(() => document.fonts.ready.then(() => undefined));
  for (const width of [1440, 1280, 1024, 768, 390, 360]) {
    await page.setViewportSize({ width, height: 900 });
    await expect(action(page, 'Room')).toHaveCount(width >= 1280 ? 1 : 0);
    await expect(action(page, 'Text models')).toHaveCount(width >= 1024 ? 1 : 0);
    await expect(action(page, 'Back to the old look')).toHaveCount(width >= 768 ? 1 : 0);
    const controls = await bar(page).getByRole('button').evaluateAll(nodes => nodes.map(node => {
      const { left, right, height } = node.getBoundingClientRect();
      return { left, right, height };
    }));
    for (const [index, control] of controls.entries()) {
      expect(control.height).toBeGreaterThanOrEqual(44);
      expect(control.left).toBeGreaterThanOrEqual(controls[index - 1]?.right ?? 0);
      expect(control.right).toBeLessThanOrEqual(width);
    }
    await scope(page).click();
    const selected = row(page, name);
    await expect(selected).toBeChecked();
    await expect(selected).toBeInViewport({ ratio: 0.99 });
    expect(await selected.evaluate(node => [...node.children].every(child => child.scrollWidth <= child.clientWidth))).toBe(true);
    await page.screenshot({ path: info.outputPath('scope-' + String(width) + '.png'), animations: 'disabled' });
    await page.keyboard.press('Escape');
    await expect(scope(page)).toBeFocused();
    await action(page, 'Search prompts').click();
    await expect(bar(page).getByRole('searchbox')).toBeFocused();
    expect(await bar(page).evaluate(node => node.scrollWidth <= node.clientWidth)).toBe(true);
    await action(page, 'Close search').click();
    await expect(action(page, 'Search prompts')).toBeFocused();
  }
  await page.setViewportSize({ width: 1440, height: 900 });
  await action(page, 'Room').click();
  await expect(row(page, 'Always black')).toBeFocused();
  await page.setViewportSize({ width: 1024, height: 900 });
  await expect(page.getByRole('menu', { name: 'Studio menu' })).toBeVisible();
  await expect(row(page, 'Always black')).toBeChecked();
  await page.keyboard.press('Escape');
  await expect(menu(page)).toBeFocused();
  await page.setViewportSize({ width: 1440, height: 900 });
  await expect(action(page, 'Room')).toHaveAttribute('aria-expanded', 'false');
});
