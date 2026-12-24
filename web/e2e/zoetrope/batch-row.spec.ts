import { expect, test, type Page } from '@playwright/test';
import { batches, studioCaption, studioLongPrompt } from '../studio/fixture';

const strip = (page: Page) => page.locator('[data-strip]');
const target = (page: Page) => strip(page).getByRole('button', { name: /^(Open picture|New picture)/i });
const desk = (page: Page) => page.locator('[data-desk-batch]');
const sentence = (page: Page) => page.locator('[data-sentence]');
const action = (page: Page, name: string) => desk(page).getByRole('button', { name, exact: true });
const full = (page: Page) => page.getByRole('dialog', { name: 'Full prompt' });
const newest = 'studio-tile-4-2';

test.beforeEach(async ({ page }) => {
  await page.addInitScript(() => {
    localStorage.setItem('atelier.ui', 'zoetrope');
    Object.defineProperty(navigator, 'clipboard', { configurable: true, value: {
      writeText: (value: string) => { sessionStorage.setItem('copied', value); return Promise.resolve(); },
    } });
  });
});

async function start(page: Page, params = '', width = 1440, height = 900) {
  await page.setViewportSize({ width, height });
  await page.goto('/e2e/studio/index.html?writable=1&writeDelay=60' + params);
  await expect(strip(page)).toHaveAttribute('data-rest', newest);
  await expect(desk(page)).toHaveAttribute('data-desk-batch', 'studio-batch-4');
  await page.evaluate(async () => { await document.fonts.ready; });
}

test('show and copy use the exact stored caption even when the description fits', async ({ page }) => {
  await start(page, '&desk=caption');
  await expect(sentence(page)).toHaveText(batches[2]?.prompt ?? '');
  await sentence(page).hover();
  await sentence(page).click();
  await expect(full(page)).toHaveCount(0);
  await action(page, 'Copy prompt').click();
  await expect.poll(() => page.evaluate(() => sessionStorage.getItem('copied'))).toBe(studioCaption);
  const show = action(page, 'Show full prompt');
  await show.focus();
  await expect(full(page)).toHaveCount(0);
  await show.press('Enter');
  await expect(full(page)).toBeFocused();
  expect(await full(page).textContent()).toBe(studioCaption);
  await page.keyboard.press('Escape');
  await expect(show).toBeFocused();
  await action(page, 'More actions').click();
  await page.getByRole('menuitem', { name: 'Show full prompt' }).click();
  expect(await full(page).textContent()).toBe(studioCaption);
  await page.keyboard.press('Escape');
  await expect(action(page, 'More actions')).toBeFocused();
});

test('the default prompt fits, pin toggles in place, and the menu has no duplicate pin or copy', async ({ page }) => {
  await start(page);
  await expect(action(page, 'Show full prompt')).toHaveCount(0);
  await action(page, 'Pin batch').click();
  const unpin = action(page, 'Unpin batch');
  await expect(unpin).toHaveAttribute('aria-pressed', 'true');
  await unpin.click();
  await expect(action(page, 'Pin batch')).toHaveAttribute('aria-pressed', 'false');
  await action(page, 'More actions').click();
  await expect(page.getByRole('menuitem', { name: 'Save to templates' })).toBeVisible();
  await expect(page.getByRole('menuitem', { name: /Pin|Copy prompt|Show full prompt/ })).toHaveCount(0);
  await page.getByRole('menuitem', { name: 'Save to templates' }).click();
  await expect(page.getByRole('dialog', { name: /template/i })).toBeVisible();
});

test('re-roll sends a fresh batch for the front picture without replacing the draft', async ({ page }) => {
  await start(page, '&generate=1&generateFinish=100');
  await page.getByRole('button', { name: 'Expand composer', exact: true }).click();
  const prompt = page.getByRole('textbox', { name: 'Prompt', exact: true });
  await prompt.fill('A copper lantern');
  await target(page).press('ArrowLeft');
  await expect(strip(page)).toHaveAttribute('data-rest', 'studio-tile-4-1');
  await expect(page.getByRole('button', { name: 'Expand composer', exact: true })).toBeVisible();
  await action(page, 'Re-roll').click();
  await expect(strip(page)).toHaveAttribute('data-rest', 'studio-generated-1-tile');
  await expect(sentence(page)).toHaveText(batches[3]?.prompt ?? '');
  await page.getByRole('button', { name: 'Expand composer', exact: true }).click();
  await expect(prompt).toHaveValue('A copper lantern');
});

test('move out of Unsorted hands focus to the previous batch', async ({ page }) => {
  await start(page, '&batches=4');
  await action(page, 'Move to collection').click();
  await page.getByRole('dialog').getByRole('button', { name: /Campaign studies/ }).click();
  await expect(strip(page)).toHaveAttribute('data-rest', 'studio-extra-tile-4-2');
  await expect(target(page)).toBeFocused();
  await expect(desk(page)).toHaveAttribute('data-desk-batch', 'studio-extra-4');
});

test('archive a middle batch, focus its successor, then undo to the exact original picture', async ({ page }) => {
  await start(page, '&batches=8');
  await target(page).focus();
  for (let i = 0; i < 4; i++) await page.keyboard.press('ArrowLeft');
  await expect(strip(page)).toHaveAttribute('data-rest', 'studio-extra-tile-7-2');
  await action(page, 'Archive batch').click();
  await expect(strip(page)).toHaveAttribute('data-rest', 'studio-extra-tile-8-1');
  await expect(target(page)).toBeFocused();
  await page.getByRole('button', { name: 'Undo' }).click();
  await expect(strip(page)).toHaveAttribute('data-rest', 'studio-extra-tile-7-2');
  await expect(target(page)).toBeFocused();
});

test('archive the final batch into the empty frame and restore it from Undo', async ({ page }) => {
  await start(page);
  await action(page, 'Archive batch').click();
  await expect(strip(page)).toHaveAttribute('data-rest', ':draft');
  await expect(target(page)).toBeFocused();
  await expect(sentence(page)).toHaveText('Describe a picture');
  await expect(desk(page)).toHaveCount(0);
  await page.getByRole('button', { name: 'Undo' }).click();
  await expect(strip(page)).toHaveAttribute('data-rest', newest);
  await expect(target(page)).toBeFocused();
});

for (const [width, height] of [[1440, 900], [1024, 768], [768, 1024], [844, 390], [390, 844], [360, 740]] as const) {
  test('the long sentence, six actions and collapsed dock fit ' + String(width) + ' by ' + String(height), async ({ page }) => {
    await start(page, '&desk=long', width, height);
    const buttons = desk(page).getByRole('group', { name: 'Batch actions' }).getByRole('button');
    await expect(buttons).toHaveCount(6);
    const show = action(page, 'Show full prompt');
    await expect(show).toBeInViewport({ ratio: 1 });
    const dock = await page.getByRole('button', { name: 'Expand composer', exact: true }).boundingBox();
    if (!dock) throw new Error('Missing collapsed dock');
    const boxes = await buttons.evaluateAll(nodes => nodes.map(node => {
      const { x, y, width, height } = node.getBoundingClientRect();
      return { x, y, width, height };
    }));
    expect(boxes.every(box => box.width >= 44 && box.height >= 44 && box.x >= 0
      && box.x + box.width <= width
      // On a wide window they stand on the floor, right of the slab.
      && (box.y + box.height <= dock.y || (width >= 1024 && box.x >= dock.x + dock.width)))).toBe(true);
    for (const locator of [show, sentence(page)]) {
      const box = await locator.boundingBox();
      if (!box) throw new Error('Missing text');
      expect(box.y + box.height).toBeLessThanOrEqual(dock.y);
    }
    await show.click();
    await expect(full(page)).toBeVisible();
    expect(await full(page).textContent()).toBe(studioLongPrompt);
    await page.keyboard.press('Escape');
    await expect(show).toBeFocused();
  });
}
