import { expect, test, type Page } from '@playwright/test';

const strip = (page: Page) => page.locator('[data-strip]');
const target = (page: Page) => page.locator('[data-strip-target]');
const newest = 'studio-tile-4-2';
const neighbour = 'studio-extra-tile-140-2';

test.beforeEach(async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.addInitScript(() => { localStorage.setItem('atelier.ui', 'zoetrope'); });
  await page.goto('/e2e/studio/index.html?batches=140&modalMotion=1&video=1&handoffs=1&noTextModels=1');
  await expect(strip(page)).toHaveAttribute('data-rest', newest);
  await page.evaluate(async () => { await document.fonts.ready; });
});

for (const drag of [false, true]) {
  test('the arrows still work after a mouse ' + (drag ? 'drag' : 'click'), async ({ page }) => {
    await target(page).focus();
    if (drag) {
      const area = await strip(page).locator('[data-front]').boundingBox();
      if (!area) throw new Error('Missing front picture');
      const x = area.x + area.width / 2;
      const y = area.y + area.height / 2;
      await page.mouse.move(x, y);
      await page.mouse.down();
      await page.mouse.move(x + 190, y, { steps: 6 });
      await page.mouse.up();
      await expect(strip(page)).toHaveAttribute('data-rest', /.+/);
    } else {
      await strip(page).locator('[data-tile="' + neighbour + '"]').click();
      await expect(strip(page)).toHaveAttribute('data-rest', neighbour);
    }
    await expect(target(page)).toBeFocused();
    const before = await strip(page).getAttribute('data-rest');
    await page.keyboard.press(before === newest ? 'ArrowLeft' : 'ArrowRight');
    await expect(strip(page)).toHaveAttribute('data-rest', /.+/);
    expect(await strip(page).getAttribute('data-rest')).not.toBe(before);
  });
}

test('releasing over a removed neighbour leaves the current desk usable', async ({ page }) => {
  const slit = strip(page).locator('[data-tile="' + neighbour + '"]');
  await slit.hover();
  await page.mouse.down();
  await page.evaluate(() => { window.__studioMotion?.remove('studio-extra-140'); });
  await expect(slit).toHaveCount(0);
  await page.mouse.up();
  await expect(strip(page)).toHaveAttribute('data-rest', newest);
  await expect(page.getByRole('button', { name: 'Copy prompt', exact: true })).toBeVisible();
  await expect(page.locator('[data-desk]')).not.toHaveAttribute('inert');
});

test('dragging over the text model note does not move the strip', async ({ page }) => {
  await target(page).press('ArrowDown');
  await page.getByRole('button', { name: 'Tell story from image 2', exact: true }).press('Enter');
  const note = page.getByRole('dialog', { name: 'Tell Story needs a text model.' });
  const sentence = note.getByText('Tell Story needs a text model.', { exact: true });
  await expect(sentence).toBeVisible();
  // The note opens like a slot. Until then the strip is still in reach there.
  await note.evaluate(node => Promise.all(node.getAnimations().map(animation => animation.finished)).then(() => undefined));
  const box = await sentence.boundingBox();
  if (!box) throw new Error('Missing text model note');
  await page.mouse.move(box.x + 5, box.y + box.height / 2);
  await page.mouse.down();
  await page.mouse.move(box.x + box.width - 5, box.y + box.height / 2, { steps: 8 });
  await expect(strip(page)).toHaveAttribute('data-rest', newest);
  await page.mouse.up();
  await expect(note).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(strip(page)).toHaveAttribute('data-rest', newest);
});
