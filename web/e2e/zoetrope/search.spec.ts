import { expect, test, type Page } from '@playwright/test';
import { button, desk, prompt, strip } from './deskPage';

const start = async (page: Page, params = '') => {
  await page.goto('/e2e/studio/index.html?batches=4' + params);
  await expect(strip(page)).toBeVisible();
  await expect(desk(page)).toBeVisible();
};

const search = (page: Page) => page.getByRole('searchbox', { name: 'Search prompts' });
const open = (page: Page) => page.getByRole('button', { name: 'Search prompts' }).click();
const target = (page: Page) => page.locator('[data-strip-target]');

test.beforeEach(async ({ page }) => {
  await page.addInitScript(() => { localStorage.setItem('atelier.ui', 'zoetrope'); });
  await page.setViewportSize({ width: 1440, height: 900 });
});

test('filtering keeps the matching front, falls back to the newest match and restores on clear', async ({ page }) => {
  await start(page);
  await target(page).press('ArrowLeft');
  await expect(strip(page)).toHaveAttribute('data-rest', 'studio-tile-4-1');
  await open(page);
  await search(page).fill('courtyard');
  await expect(strip(page).locator('[data-tile^="studio-extra"]')).toHaveCount(0);
  await expect(strip(page)).toHaveAttribute('data-rest', 'studio-tile-4-1');
  await expect(search(page)).toBeFocused();
  await search(page).fill('harbour');
  await expect(strip(page)).toHaveAttribute('data-rest', 'studio-extra-tile-4-2');
  await expect(page).toHaveURL(/\?q=harbour$/);
  await search(page).fill('harbour with snow');
  await expect(page.getByText('No pictures match “harbour with snow”.')).toBeVisible();
  await expect(search(page)).toBeFocused();
  await search(page).press('Escape');
  await expect(strip(page)).toHaveAttribute('data-rest', 'studio-tile-4-1');
  await expect(page).not.toHaveURL(/q=/);
  await expect(page.getByRole('button', { name: 'Search prompts' })).toBeFocused();
});

test('no URL or query for unfinished input, then one search on commit', async ({ page }) => {
  await start(page);
  await open(page);
  await search(page).dispatchEvent('compositionstart');
  await search(page).fill('har');
  // Wait beyond the store debounce, then exercise the input method's Escape.
  await page.waitForTimeout(330);
  await search(page).press('Escape');
  await expect(search(page)).toBeFocused();
  await expect(page).not.toHaveURL(/q=/);
  await expect(strip(page)).toHaveAttribute('data-rest', 'studio-tile-4-2');
  await search(page).fill('harbour');
  await search(page).dispatchEvent('compositionend', { data: 'harbour' });
  await search(page).press('Enter');
  await expect(page).toHaveURL(/\?q=harbour$/);
  await expect(strip(page)).toHaveAttribute('data-rest', 'studio-extra-tile-4-2');
  await expect(search(page)).toBeFocused();
});

for (const [params, copy] of [
  ['&firstRun=1', 'Write a sentence to make your first picture.'],
  ['&emptyHistory=1', 'Nothing in Unsorted yet.'],
  ['&emptyHistory=1&c=campaign', 'Nothing in Campaign studies yet.'],
  ['&emptyHistory=1&view=pinned', 'Pictures you pin show up here.'],
  ['&q=lantern&view=pinned', 'No pictures in Pinned match “lantern”.'],
] as const) {
  test(copy + ' The draft is available.', async ({ page }) => {
    await start(page, params);
    await expect(page.getByText(copy, { exact: true })).toBeVisible();
    await expect(strip(page)).toHaveAttribute('data-rest', ':draft');
    await button(page, 'Expand composer').click();
    await prompt(page).fill('Sea mist');
    await expect(prompt(page)).toHaveValue('Sea mist');
  });
}

test('the first read can fail, retry and keep an unsent sentence', async ({ page }) => {
  await start(page, '&historyDown=1');
  const retry = page.getByRole('button', { name: 'Retry', exact: true });
  await expect(retry).toBeVisible();
  await button(page, 'Expand composer').click();
  await prompt(page).fill('White cliffs');
  await page.evaluate(() => { window.dispatchEvent(new Event('studio:history-available')); });
  await retry.click();
  await expect(strip(page).locator('[data-tile="studio-tile-4-2"]')).toBeAttached();
  await expect(retry).toHaveCount(0);
  await expect(desk(page)).toContainText('White cliffs');
});

test('an offline failure recovers on reconnect, without asking the reader to retry', async ({ page }) => {
  await page.addInitScript(() => {
    Object.defineProperty(navigator, 'onLine', { configurable: true, value: false });
  });
  await start(page, '&historyDown=1');
  await expect(page.getByText("You're offline. Pictures will load when you're back.")).toBeVisible();
  await page.evaluate(() => {
    Object.defineProperty(navigator, 'onLine', { configurable: true, value: true });
    window.dispatchEvent(new Event('studio:history-available'));
    window.dispatchEvent(new Event('online'));
  });
  await expect(strip(page).locator('[data-tile="studio-tile-4-2"]')).toBeAttached();
  await expect(page.getByText("You're offline.", { exact: false })).toHaveCount(0);
});

test('a paused search leaves the draft available until the browser reconnects', async ({ page, context }) => {
  await start(page);
  await expect(strip(page)).toHaveAttribute('data-rest', 'studio-tile-4-2');
  await context.setOffline(true);
  await open(page);
  await search(page).fill('harbour');
  await search(page).press('Enter');
  await expect(page.getByText("You're offline. Pictures will load when you're back.")).toBeVisible();
  await expect(button(page, 'Archive batch')).toHaveCount(0);
  await button(page, 'Expand composer').click();
  await prompt(page).fill('An unfinished portrait');
  await context.setOffline(false);
  await expect(strip(page).locator('[data-tile="studio-extra-tile-4-2"]')).toBeAttached();
  await expect(prompt(page)).toBeFocused();
  await expect(prompt(page)).toHaveValue('An unfinished portrait');
  await expect(page.getByText("You're offline.", { exact: false })).toHaveCount(0);
});

test('a failed search carries the matching front and keyboard focus through Retry', async ({ page }) => {
  await start(page, '&readBlocked=search');
  await target(page).press('ArrowLeft');
  await expect(strip(page)).toHaveAttribute('data-rest', 'studio-tile-4-1');
  await open(page);
  await search(page).fill('courtyard');
  await search(page).press('Enter');
  const retry = page.getByRole('button', { name: 'Retry', exact: true });
  await expect(retry).toBeVisible();
  await page.evaluate(() => window.dispatchEvent(new Event('studio:allow-read')));
  await retry.press('Enter');
  await expect(target(page)).toBeFocused();
  await expect(strip(page)).toHaveAttribute('data-rest', 'studio-tile-4-1');
  await expect(target(page)).toBeFocused();
});

test('Close search clears the phone filter and returns focus to the opener', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await start(page);
  await target(page).press('ArrowLeft');
  await expect(strip(page)).toHaveAttribute('data-rest', 'studio-tile-4-1');
  await open(page);
  await search(page).fill('harbour');
  await expect(strip(page)).toHaveAttribute('data-rest', 'studio-extra-tile-4-2');
  const close = page.getByRole('button', { name: 'Close search' });
  const box = await close.boundingBox();
  expect(box?.width).toBeGreaterThanOrEqual(44);
  expect(box?.height).toBeGreaterThanOrEqual(44);
  await close.click();
  await expect(page.getByRole('button', { name: 'Search prompts' })).toBeFocused();
  await expect(page).not.toHaveURL(/[?&]q=/);
  await expect(strip(page)).toHaveAttribute('data-rest', 'studio-tile-4-1');
});

test('a paused follow-up search restores the last step within the previous results', async ({ page, context }) => {
  await start(page);
  await target(page).press('ArrowLeft');
  await expect(strip(page)).toHaveAttribute('data-rest', 'studio-tile-4-1');
  await open(page);
  await search(page).fill('courtyard');
  await search(page).press('Enter');
  await expect(strip(page).locator('[data-tile^="studio-extra"]')).toHaveCount(0);
  await expect(strip(page)).toHaveAttribute('data-rest', 'studio-tile-4-1');
  await target(page).press('ArrowRight');
  await expect(strip(page)).toHaveAttribute('data-rest', 'studio-tile-4-2');
  await context.setOffline(true);
  await search(page).fill('harbour');
  await search(page).press('Enter');
  await expect(page.getByText(/You're offline/)).toBeVisible();
  await search(page).fill('courtyard');
  await search(page).press('Enter');
  await expect(strip(page)).toHaveAttribute('data-rest', 'studio-tile-4-2');
  await context.setOffline(false);
});
