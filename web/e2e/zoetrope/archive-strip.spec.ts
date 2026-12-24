import { expect, test, type Page } from '@playwright/test';
import { studioCaption } from '../studio/fixture';

const strip = (page: Page) => page.locator('[data-strip]');
const target = (page: Page) => page.locator('[data-strip-target]');
const action = (page: Page, name: string) => page.getByRole('button', { name, exact: true });
const modal = (page: Page) => page.getByRole('dialog');
const first = 'studio-tile-1-1';
const last = 'studio-tile-4-2';

test.beforeEach(async ({ page }) => {
  await page.addInitScript(() => { localStorage.setItem('atelier.ui', 'zoetrope'); });
});

async function start(page: Page, extra = '') {
  await page.goto('/e2e/studio/index.html?view=archive&archiveDemo=1' + extra);
  await expect(strip(page)).toHaveAttribute('data-rest', last);
  await expect(strip(page).locator('[data-tile=":draft"]')).toHaveCount(0);
}

test('archive follows event time, keeps sibling order and preserves the exact caption', async ({ page }) => {
  // Observe the exact instant of archiving, before the first full day ticks down.
  await page.clock.setFixedTime(new Date('2026-01-15T12:00:00Z'));
  await start(page, '&desk=caption');
  const desk = page.locator('[data-archive-desk]');
  await expect(desk).toContainText('30 days left');
  await expect(desk).toContainText('A solitary traveler');
  const poster = strip(page).locator('[data-front] img');
  await expect(poster).toHaveCSS('opacity', '0.92');
  await action(page, 'Show full prompt').click();
  await expect(modal(page)).toHaveAccessibleName('Full prompt');
  expect(await modal(page).locator('p').textContent()).toBe(studioCaption);
  await page.keyboard.press('Escape');
  await expect(action(page, 'Show full prompt')).toBeFocused();
  await target(page).press('Home');
  await expect(strip(page)).toHaveAttribute('data-rest', first);
  await expect(desk).toContainText('Less than an hour left');
  await expect.poll(() => poster.evaluate(node => Number(getComputedStyle(node).opacity))).toBeLessThan(0.52);
  expect(await poster.evaluate(node => Number(getComputedStyle(node).opacity))).toBeGreaterThanOrEqual(0.45);
  await target(page).press('Enter');
  await expect(action(page, 'Close lightbox')).toBeVisible();
  await page.keyboard.press('ArrowRight');
  await page.keyboard.press('Escape');
  await expect(strip(page)).toHaveAttribute('data-rest', 'studio-tile-1-2');
  await expect(target(page)).toBeFocused();
});

test('restore and delete preserve the next picture and never leave focus on another destructive action', async ({ page }) => {
  await start(page);
  await target(page).press('ArrowLeft');
  await expect(strip(page)).toHaveAttribute('data-rest', 'studio-tile-4-1');
  await action(page, 'Restore').click();
  await expect(strip(page)).toHaveAttribute('data-rest', last);
  await expect(target(page)).toBeFocused();
  await action(page, 'Delete').click();
  await expect(modal(page).getByRole('button', { name: 'Cancel' })).toBeFocused();
  await page.keyboard.press('Escape');
  await expect(modal(page)).toHaveCount(0);
  await expect(action(page, 'Delete')).toBeFocused();
  await expect(strip(page)).toHaveAttribute('data-rest', last);
  await action(page, 'Delete').click();
  await modal(page).getByRole('button', { name: 'Delete', exact: true }).click();
  await expect(strip(page)).toHaveAttribute('data-rest', 'studio-tile-3-2');
  await expect(target(page)).toBeFocused();
  await action(page, 'Atelier').click();
  await expect(strip(page)).toHaveAttribute('data-rest', 'studio-tile-4-1');
  await expect(strip(page).locator('[data-tile="' + last + '"]')).toHaveCount(0);
});

test('the archive has its own pinned scope and Empty archive names its full reach', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await start(page);
  await action(page, 'Scope, Archive').click();
  await page.getByRole('menuitemradio', { name: 'Pinned 2' }).click();
  await expect(strip(page)).toHaveAttribute('data-rest', 'studio-tile-1-2');
  await expect(strip(page).locator('[data-tile]')).toHaveCount(2);
  await expect(page).toHaveURL(/archive=pinned/);
  await expect(action(page, 'Search prompts')).toHaveCount(0);
  for (const name of ['Restore', 'Delete', 'Show full prompt', 'Empty archive']) {
    const button = action(page, name);
    await expect(button).toBeInViewport({ ratio: 1 });
    const rect = await button.boundingBox();
    expect(rect?.height).toBeGreaterThanOrEqual(44);
    expect(rect?.width).toBeGreaterThanOrEqual(44);
  }
  await action(page, 'Empty archive').click();
  await expect(modal(page)).toHaveAccessibleName('Empty the whole archive?');
  await expect(modal(page)).toContainText('all scopes');
  await expect(modal(page)).toContainText('all 8 archived pictures');
  await expect(modal(page).getByRole('button', { name: 'Cancel' })).toBeFocused();
  await modal(page).getByRole('button', { name: 'Delete all' }).click();
  await expect(page.getByText('Nothing archived in this scope.')).toBeFocused();
  await expect(page.getByRole('heading', { name: 'Nothing archived in this scope.', exact: true })).toBeVisible();
  await page.goBack();
  await expect(page.getByText('Nothing archived.', { exact: true })).toBeVisible();
  await expect(action(page, 'Empty archive')).toHaveCount(0);
});

test('a failed restore leaves the picture and its controls available', async ({ page }) => {
  await start(page, '&archiveWriteError=1');
  await action(page, 'Restore').click();
  await expect(page.getByText('Could not change archive', { exact: true }).first()).toBeVisible();
  await expect(strip(page)).toHaveAttribute('data-rest', last);
  await expect(action(page, 'Restore')).toBeEnabled();
  await expect(target(page)).toBeFocused();
});

test('an offline archive scope never reports an empty result before reconnecting', async ({ page, context }) => {
  await start(page);
  await context.setOffline(true);
  await action(page, 'Scope, Archive').click();
  await page.getByRole('menuitemradio', { name: 'Pinned 2' }).click();
  await expect(page).toHaveURL(/archive=pinned/);
  await expect(page.getByText(/Nothing archived/)).toHaveCount(0);
  await expect(page.getByText(/You're offline/)).toBeVisible();
  await context.setOffline(false);
  await expect(strip(page)).toHaveAttribute('data-rest', 'studio-tile-1-2');
  await expect(page.getByText(/You're offline/)).toHaveCount(0);
});

test('archive Retry hands keyboard focus to the first picture', async ({ page }) => {
  await page.goto('/e2e/studio/index.html?view=archive&archiveDemo=1&readBlocked=archive');
  const retry = action(page, 'Retry');
  await expect(retry).toBeVisible();
  await page.evaluate(() => window.dispatchEvent(new Event('studio:allow-read')));
  await retry.press('Enter');
  await expect(strip(page)).toHaveAttribute('data-rest', last);
  await expect(target(page)).toBeFocused();
});

for (const [command, confirm] of [['Delete', 'Delete'], ['Empty archive', 'Delete all']] as const) {
  test('failed ' + command + ' returns focus to the same picture', async ({ page }) => {
    await start(page, '&archiveWriteError=1');
    await action(page, command).press('Enter');
    await modal(page).getByRole('button', { name: confirm, exact: true }).press('Enter');
    await expect(page.getByText('Could not change archive', { exact: true }).first()).toBeVisible();
    await expect(modal(page)).toHaveCount(0);
    await expect(strip(page)).toHaveAttribute('data-rest', last);
    await expect(action(page, command)).toBeEnabled();
    await expect(target(page)).toBeFocused();
  });
}

test('permanent deletion in the viewer waits for confirmation and returns to a surviving picture', async ({ page }) => {
  await start(page);
  const deleted = await page.evaluateHandle(() => {
    const calls: string[] = [];
    const original = window.fetch.bind(window);
    window.fetch = Object.assign((...args: Parameters<typeof fetch>) => {
      if (args[1]?.method === 'DELETE') {
        const url = args[0] instanceof Request ? args[0].url : String(args[0]);
        calls.push(new URL(url, location.href).pathname);
      }
      return original(...args);
    }, original);
    return calls;
  });
  await target(page).press('Enter');
  await action(page, 'Delete expanded image permanently').press('Enter');
  const confirm = page.getByRole('dialog', { name: 'Delete permanently?', exact: true });
  await expect(confirm.getByRole('button', { name: 'Cancel' })).toBeFocused();
  expect(await deleted.jsonValue()).toEqual([]);
  await confirm.getByRole('button', { name: 'Delete', exact: true }).press('Enter');
  await expect.poll(() => deleted.jsonValue()).toEqual(['/api/archive/' + last]);
  await expect(modal(page)).toHaveCount(0);
  await expect(strip(page)).toHaveAttribute('data-rest', 'studio-tile-4-1');
  await expect(target(page)).toBeFocused();
});

test('viewer Next follows the strip across separate archive dates', async ({ page }) => {
  await page.goto('/e2e/studio/index.html?view=archive&archiveDemo=1&splitDates');
  await expect(strip(page)).toHaveAttribute('data-rest', 'studio-tile-4-1');
  await target(page).press('ArrowLeft');
  await expect(strip(page)).toHaveAttribute('data-rest', last);
  await target(page).press('Enter');
  await modal(page).getByRole('button', { name: 'Next image' }).click();
  await expect(strip(page)).toHaveAttribute('data-rest', 'studio-tile-4-1');
  await page.keyboard.press('Escape');
  await expect(modal(page)).toHaveCount(0);
  await expect(target(page)).toBeFocused();
});

test('older archive pages keep a 60 picture window and omit the draft', async ({ page }) => {
  await start(page, '&batches=140');
  await target(page).press('Home');
  await expect(strip(page).locator('[data-tile="studio-extra-tile-110-1"]')).toHaveCount(1);
  await expect(strip(page).locator('[data-tile]')).toHaveCount(60);
  await expect(strip(page).locator('[data-tile=":draft"]')).toHaveCount(0);
});

test('a wheel step from an archive command keeps keyboard focus in the reader', async ({ page }) => {
  await start(page);
  await action(page, 'Show full prompt').click();
  await page.keyboard.press('Escape');
  await expect(action(page, 'Show full prompt')).toBeFocused();
  await strip(page).locator('[data-front]').hover();
  await page.mouse.wheel(-100, 1);
  await expect(strip(page)).toHaveAttribute('data-rest', 'studio-tile-4-1');
  await expect(target(page)).toBeFocused();
});
