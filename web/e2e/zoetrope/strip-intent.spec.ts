import { expect, test, type Page } from '@playwright/test';
import type { useAtelierStore as Store } from '../../src/store/atelier';
import { batches, studioCaption } from '../studio/fixture';

const strip = (page: Page) => page.locator('[data-strip]');
const action = (page: Page, name: string) => page.getByRole('button', { name, exact: true });
const newest = 'studio-tile-4-2';
const prior = 'studio-tile-4-1';
const generated = 'studio-generated-1-tile';

test.beforeEach(async ({ page }) => {
  await page.addInitScript(() => { localStorage.setItem('atelier.ui', 'zoetrope'); });
  await page.setViewportSize({ width: 1440, height: 900 });
});

async function start(page: Page, params = '') {
  await page.goto('/e2e/studio/index.html?modalMotion=1&batches=4&writable=1&generate=1&generateDelay=0&generateFinish=90' + params);
  await expect(strip(page)).toHaveAttribute('data-rest', newest);
}

async function edit(page: Page) {
  await action(page, 'Expand composer').click();
  const field = page.getByRole('textbox', { name: 'Prompt', exact: true });
  await field.fill('Paper lantern');
  return field;
}

for (const origin of ['Unsorted', 'Pinned', 'Pinned in a collection']) {
  const pinned = origin !== 'Unsorted';
  test((pinned ? 'Re-roll from ' + origin : 'Generate from Unsorted') + ' follows a fast acceptance across clearing a search', async ({ page }) => {
    await start(page, origin === 'Pinned' ? '&pinnedUnsorted' : '');
    await page.locator('[data-strip-target]').press('ArrowLeft');
    await expect(strip(page)).toHaveAttribute('data-rest', prior);
    if (pinned) {
      await action(page, 'Scope, Unsorted').click();
      await page.getByRole('menuitemradio', { name: 'Pinned 1' }).click();
      await expect(strip(page)).toHaveAttribute('data-rest', 'studio-tile-1-2');
    }
    await action(page, 'Search prompts').click();
    await page.getByRole('searchbox').fill(pinned ? 'coastal' : 'courtyard');
    await expect(page).toHaveURL(/q=(coastal|courtyard)/);
    if (pinned) {
      await action(page, 'Re-roll').click();
    } else {
      await expect(strip(page).locator('[data-tile="studio-extra-tile-4-2"]')).toHaveCount(0);
      await edit(page);
      await action(page, 'Generate').click();
    }
    if (origin === 'Pinned in a collection') await expect(action(page, 'Scope, Campaign studies')).toBeVisible();
    else await expect(action(page, 'Scope, Unsorted')).toBeVisible();
    await expect(page).not.toHaveURL(/q=/);
    await expect(strip(page)).toHaveAttribute('data-rest', generated);
    await expect(strip(page).locator('[data-front] img')).toBeVisible();
    await expect(action(page, 'Newer pictures')).toHaveCount(0);
  });
}

test('hover on a sibling leaves an active prompt and its caret alone', async ({ page }) => {
  await start(page);
  const field = await edit(page);
  await field.press('End');
  await strip(page).locator('[data-tile="' + prior + '"]').hover();
  // Let the real 120 ms dwell and the next paint pass without another pointer event.
  await page.evaluate(() => new Promise<void>(resolve => {
    setTimeout(() => { requestAnimationFrame(() => { resolve(); }); }, 180);
  }));
  await page.keyboard.type(' in snow');
  await expect(field).toBeFocused();
  await expect(field).toHaveValue('Paper lantern in snow');
  await expect(strip(page)).toHaveAttribute('data-rest', newest);
});

test('accepting the next local roll preserves Move and its return target', async ({ page }) => {
  await start(page);
  await edit(page);
  await action(page, 'Generate').click();
  await expect(strip(page)).toHaveAttribute('data-rest', generated);
  await expect(strip(page).locator('[data-front] img')).toBeVisible();
  const move = page.locator('[data-desk-batch="studio-generated-1"]').getByRole('button', { name: 'Move to collection' });
  await move.click();
  const dialog = page.getByRole('dialog');
  await expect(dialog).toBeVisible();
  await page.evaluate(async () => {
    const path = '/src/store/atelier.ts';
    const { useAtelierStore } = await import(/* @vite-ignore */ path) as { useAtelierStore: typeof Store };
    window.__studioMotion?.insert('next-local');
    useAtelierStore.getState().noteSubmission('next-local');
  });
  await expect(strip(page).locator('[data-tile="next-local-tile"]')).toHaveCount(1);
  await expect(strip(page)).toHaveAttribute('data-rest', generated);
  await expect(dialog).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(dialog).toHaveCount(0);
  await expect(move).toBeFocused();
  await expect(strip(page)).toHaveAttribute('data-rest', generated);
  await expect(action(page, 'Newer pictures')).toBeVisible();
});

for (const width of [390, 430]) {
  test('a refused landscape picture explains the refusal once at ' + String(width), async ({ page }) => {
    await page.setViewportSize({ width, height: width === 390 ? 844 : 932 });
    await start(page);
    await page.evaluate(() => {
      window.__studioMotion?.insert('wide', undefined, { ratio: '16:9' });
      window.__studioMotion?.fail('wide', true);
    });
    await action(page, 'Newer pictures').click();
    await expect(strip(page)).toHaveAttribute('data-rest', 'wide-tile');
    const message = page.getByText(/refused/i).filter({ visible: true });
    await expect(message).toHaveCount(1);
    await expect(message).toBeInViewport({ ratio: 1 });
    await expect(action(page, 'Retry failed tile')).toHaveCount(0);
    await expect(action(page, 'Dismiss failed tile')).toBeVisible();
    await page.setViewportSize({ width: 1440, height: 900 });
    await expect(strip(page).locator('[data-front]').getByText(/refused/i)).toBeVisible();
    await expect(message).toHaveCount(1);
  });
}

test('Line up displays the caption and opens its exact stored text', async ({ page }) => {
  await start(page, '&desk=caption');
  await action(page, 'Line up').click();
  const row = page.locator('section[data-batch-id="studio-batch-4"]');
  await expect(row.locator('header > div:first-child')).toHaveText(batches[2]?.prompt ?? '');
  await row.getByRole('button', { name: 'More actions' }).click();
  await page.getByRole('menuitem', { name: 'Show full prompt' }).click();
  const full = page.getByRole('dialog', { name: 'Full prompt' });
  await expect(full).toBeVisible();
  expect(await full.textContent()).toBe(studioCaption);
});

test('Line up offers no empty full prompt while preparing a queued roll', async ({ page }) => {
  await start(page);
  await page.evaluate(() => { window.__studioMotion?.insert('pending', 2, { prompt: '' }); });
  await action(page, 'Line up').click();
  const row = page.locator('section[data-batch-id="pending"]');
  await expect(row.locator('header')).toContainText('Preparing prompt…');
  await row.getByRole('button', { name: 'More actions' }).click();
  await expect(page.getByRole('menu', { name: 'Batch actions' })).toBeVisible();
  await expect(page.getByRole('menuitem', { name: 'Show full prompt' })).toHaveCount(0);
});
