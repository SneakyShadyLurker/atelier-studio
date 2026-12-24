import { expect, test, type Page } from '@playwright/test';

const word = (page: Page) => page.getByRole('spinbutton', { name: 'lighting' });
const path = '/e2e/zoetrope/words.html';

async function withinDesk(page: Page, selector: string) {
  const edges = await page.locator(selector).evaluate(node => {
    const rect = node.getBoundingClientRect();
    const bottom = document.querySelector('[data-picture]')?.getBoundingClientRect().bottom ?? Infinity;
    return { top: rect.top - bottom, right: innerWidth - rect.right, left: rect.left, base: innerHeight - rect.bottom };
  });
  for (const gap of Object.values(edges)) expect(gap).toBeGreaterThanOrEqual(-0.5);
}

test('hover, wheel, drag and keys keep previews inside the desk and skip blocked values', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto(path);
  const light = word(page);
  await expect(light).toHaveText('soft window light 0');
  await page.evaluate(() => document.fonts.ready.then(() => undefined));
  await light.hover();
  const preview = page.locator('[data-word-preview]');
  await expect(preview).toContainText('overcast light 2');
  await expect(preview).toContainText('warm dusk light 10');
  await withinDesk(page, '[data-word-preview]');
  await light.focus();
  await page.mouse.wheel(0, 76);
  await expect(light).toHaveText('overcast light 2');
  await light.press('ArrowUp');
  await expect(light).toHaveText('soft window light 0');
  await light.press('Space');
  await expect(light).toHaveAttribute('aria-valuetext', /unlocked$/);
  const rect = await light.boundingBox();
  if (!rect) throw new Error('Missing opening word');
  await page.mouse.move(rect.x + 12, rect.y + rect.height / 2);
  await page.mouse.down();
  await page.mouse.move(rect.x + 12, rect.y + rect.height / 2 - 25, { steps: 4 });
  await page.mouse.up();
  await expect(light).toHaveText('overcast light 2');
  await expect(light).toHaveAttribute('aria-valuetext', /, locked$/);
  await expect(page.getByRole('dialog')).toHaveCount(0);
  await light.press('ArrowRight');
  await expect(page.getByRole('spinbutton', { name: 'mood' })).toBeFocused();
});

for (const touch of [false, true]) {
  test.describe(touch ? 'touch' : 'keyboard', () => {
    test.use({ hasTouch: touch, viewport: touch ? { width: 360, height: 640 } : { width: 1024, height: 768 } });
    test('filter, read the reason, lock and confirm the exact sweep', async ({ page }) => {
      await page.goto(path);
      const light = word(page);
      const open = async () => { if (touch) await light.tap(); else await light.press('Enter'); };
      await open();
      const panel = page.getByRole('dialog');
      const filter = panel.getByRole('textbox');
      await expect(panel).toBeVisible();
      await withinDesk(page, '[data-axis-menu][role=dialog]');
      if (touch) {
        expect((await light.boundingBox())?.height).toBeGreaterThanOrEqual(44);
        await expect(filter).not.toBeFocused();
      } else await expect(filter).toBeFocused();
      const blocked = panel.getByRole('button', { name: /warm dusk light 1excluded|warm dusk light 1 excluded/ });
      await expect(blocked).toBeDisabled();
      await expect(blocked).toContainText('quiet');
      await filter.fill('light 8');
      await expect(blocked).toHaveCount(0);
      await panel.getByRole('button', { name: 'overcast light 8', exact: true }).click();
      await expect(light).toHaveText('overcast light 8');
      await expect(light).toHaveAttribute('aria-valuetext', /, locked$/);
      await open();
      await panel.getByRole('button', { name: 'Unlock' }).click();
      await expect(light).toHaveText('overcast light 8');
      await expect(light).toHaveAttribute('aria-valuetext', /unlocked$/);
      await open();
      await panel.getByRole('button', { name: 'Queue one of each (10)' }).click();
      await expect(page.locator('output')).toHaveText('0');
      await panel.getByRole('button', { name: 'Queue 10 prompts' }).click();
      await expect(panel).toHaveCount(0);
      await expect(page.locator('output')).toHaveText('10');
      await expect(light).toBeFocused();
    });
  });
}
