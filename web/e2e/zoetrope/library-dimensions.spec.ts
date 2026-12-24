import { expect, test, type Page } from '@playwright/test';

const action = (page: Page, name: string | RegExp) => page.getByRole('button', { name });
const tab = (page: Page, name: string) => page.getByRole('tab', { name: new RegExp(name, 'i') });

for (const width of [360, 768, 1440]) {
  test('tags convey all three states, editable weights and dimensions at ' + String(width), async ({ page }, info) => {
    await page.setViewportSize({ width, height: width === 360 ? 740 : 900 });
    await page.addInitScript(() => { localStorage.setItem('atelier.ui', 'zoetrope'); });
    await page.goto('/e2e/studio/index.html?view=prompts&textModels=1');
    await tab(page, 'Variable lists').click();
    const first = page.getByRole('textbox', { name: /^Option 1/ });
    await expect(first).toHaveValue('soft window light');
    await expect(first).toHaveCSS('font-weight', '353');
    if (width < 768) {
      await action(page, /More.*soft window light/).click();
      await page.getByRole('menuitem', { name: /Show tags/ }).click();
    } else await action(page, /Show tags for soft window light/).click();
    const off = action(page, 'Quiet: not set');
    await off.press('Enter');
    const required = action(page, 'Quiet: required');
    await expect(required).toHaveCSS('text-decoration-line', 'underline');
    await required.press('Space');
    const excluded = action(page, 'Quiet: excluded');
    await expect(excluded).toHaveCSS('text-decoration-line', 'line-through');
    await expect(excluded).toBeFocused();
    await info.attach('Tags and weights', { body: await page.screenshot(), contentType: 'image/png' });
    await excluded.press('Enter');
    await expect(off).toHaveCSS('text-decoration-line', 'none');
    await tab(page, 'Dimensions').click();
    await expect(page.getByRole('textbox', { name: 'Dimension description' })).toHaveValue('The visual mood of the scene');
    await expect(page.getByRole('textbox', { name: /Tag 1: Quiet/ })).toHaveValue('Quiet');
    await expect(page.getByRole('combobox', { name: 'Parent of Quiet' })).toBeVisible();
    await info.attach('Dimensions', { body: await page.screenshot(), contentType: 'image/png' });
    await action(page, 'How the Prompt Library works').click();
    await expect(page.getByRole('dialog')).toBeVisible();
    await expect(page.getByRole('dialog')).toContainText('Use prompt');
    await expect(page.getByRole('dialog')).not.toContainText('Templates picker');
    await page.keyboard.press('Escape');
    await expect(action(page, 'How the Prompt Library works')).toBeFocused();
    await tab(page, 'Settings').click();
    await expect(page.getByRole('tabpanel', { name: /Settings/ })).toBeVisible();
    await expect(page.getByRole('tabpanel')).not.toBeEmpty();
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(width);
  });
}
