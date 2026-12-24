import { expect, test, type Locator, type Page } from '@playwright/test';
import { button, desk, openDesk, prompt, requests, strip } from './deskPage';

const focus = (page: Page) => page.locator('[data-strip-target]');

async function activate(page: Page, target: Locator, backwards = false) {
  await expect(target).toHaveCount(1);
  // On macOS, WebKit includes buttons with native Option+Tab navigation.
  const webkit = page.context().browser()?.browserType().name() === 'webkit';
  const tab = backwards ? 'Shift+Tab' : 'Tab';
  for (let press = 0; press < 80; press++) {
    if (await target.evaluateAll(nodes => nodes.length === 1 && nodes[0] === document.activeElement)) break;
    await page.keyboard.press(webkit ? 'Alt+' + tab : tab);
  }
  await expect(target).toBeFocused();
  await page.keyboard.press('Enter');
}

test.beforeEach(async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
});

test('read, open, search, edit and generate from the keyboard', async ({ page }) => {
  await openDesk(page, '&batches=4');
  await page.keyboard.press('ArrowLeft');
  await expect(focus(page)).toBeFocused();
  await expect(strip(page)).toHaveAttribute('data-rest', 'studio-tile-4-1');
  await expect(focus(page)).toHaveAccessibleName(/Open Picture 1 of 2/i);
  await page.keyboard.press('Enter');
  await expect(page.getByRole('button', { name: 'Close lightbox' })).toBeVisible();
  await page.keyboard.press('ArrowRight');
  await page.keyboard.press('Escape');
  await expect(focus(page)).toBeFocused();
  await expect(strip(page)).toHaveAttribute('data-rest', 'studio-tile-4-2');
  await activate(page, page.getByRole('button', { name: 'Search prompts' }), true);
  const search = page.getByRole('searchbox');
  await expect(search).toBeFocused();
  await page.keyboard.type('harbour');
  await expect(strip(page)).toHaveAttribute('data-rest', 'studio-extra-tile-4-2');
  await page.keyboard.press('ArrowLeft');
  await expect(search).toBeFocused();
  await expect(strip(page)).toHaveAttribute('data-rest', 'studio-extra-tile-4-2');
  await page.keyboard.press('Escape');
  await expect(strip(page)).toHaveAttribute('data-rest', 'studio-tile-4-2');
  await activate(page, button(page, 'Expand composer'), true);
  await expect(prompt(page)).toBeFocused();
  await page.keyboard.type('A cold sea');
  await page.keyboard.press('Home');
  await page.keyboard.press('ArrowRight');
  await expect(strip(page)).toHaveAttribute('data-rest', 'studio-tile-4-2');
  await page.keyboard.press('Control+Enter');
  await expect.poll(async () => (await requests(page))[0]?.prompt).toBe('A cold sea');
  await expect(strip(page)).toHaveAttribute('data-rest', 'studio-generated-1-tile');
  await expect(prompt(page)).toBeFocused();
  await activate(page, button(page, 'Done'));
  await expect(button(page, 'Edit prompt')).toBeFocused();
});

test('file, archive and undo keep navigation on the right picture', async ({ page }) => {
  await openDesk(page, '&batches=4&writable=1&writeDelay=40');
  await activate(page, button(page, 'Move to collection'));
  const dialog = page.getByRole('dialog');
  await expect(dialog).toBeVisible();
  await page.keyboard.press('ArrowLeft');
  await expect(strip(page)).toHaveAttribute('data-rest', 'studio-tile-4-2');
  await activate(page, dialog.getByRole('button', { name: /Campaign studies/ }));
  await expect(focus(page)).toBeFocused();
  await expect(strip(page)).toHaveAttribute('data-rest', 'studio-extra-tile-4-2');
  await activate(page, button(page, 'Archive batch'));
  await expect(strip(page)).toHaveAttribute('data-rest', 'studio-extra-tile-3-2');
  await expect(focus(page)).toBeFocused();
  await activate(page, page.getByRole('button', { name: 'Undo', exact: true }));
  await expect(strip(page)).toHaveAttribute('data-rest', 'studio-extra-tile-4-2');
  await expect(focus(page)).toBeFocused();
  await expect(desk(page)).toHaveAttribute('data-desk-batch', 'studio-extra-4');
});

test('Restore moves away from the destructive commands and announces the new picture', async ({ page }) => {
  await page.addInitScript(() => { localStorage.setItem('atelier.ui', 'zoetrope'); });
  await page.goto('/e2e/studio/index.html?view=archive&archiveDemo=1');
  await expect(strip(page)).toHaveAttribute('data-rest', 'studio-tile-4-2');
  await activate(page, page.getByRole('button', { name: 'Restore', exact: true }));
  await expect(focus(page)).toBeFocused();
  await expect(strip(page)).toHaveAttribute('data-rest', 'studio-tile-4-1');
  await expect(page.getByRole('region', { name: 'Pictures' }).getByRole('status').filter({ hasText: 'Picture 1 of 1' })).toHaveCount(1);
});
