import { expect, test, type Page } from '@playwright/test';

const action = (page: Page, name: string | RegExp) => page.getByRole('button', { name, exact: true });
const route = (page: Page, name: string) => page.locator('[data-text-feature="' + name + '"]');
const url = '/e2e/studio/index.html?view=text-models&textModels=1';

test.beforeEach(async ({ page }) => {
  await page.addInitScript(() => { localStorage.setItem('atelier.ui', 'zoetrope'); });
});

for (const width of [360, 768, 1440]) {
  test('routing words name inherited picks and save real effort values at ' + String(width), async ({ page }, info) => {
    await page.setViewportSize({ width, height: 900 });
    await page.goto(url + '&textAdmin=1');
    const motion = route(page, 'Motion writer');
    await expect(motion).toContainText('Inherited from Default model, Atlas');
    await expect(motion.getByRole('button', { name: /Reasoning effort/ })).toHaveCount(0);
    await expect(route(page, 'Enhance')).toContainText('Effort fixed by the model');
    await expect(route(page, 'Test Alpha')).toContainText('Low effort');
    const active = action(page, /^Reasoning effort for Default model,/);
    await active.click();
    const menu = page.getByRole('listbox', { name: /^Reasoning effort for Default model,/ });
    await expect(menu.getByRole('option')).toHaveText(['Default effort', 'Low', 'Medium', 'High']);
    await menu.getByRole('option', { name: 'Medium', exact: true }).click();
    await expect(active).toHaveAccessibleName('Reasoning effort for Default model, currently Medium effort');
    await expect.poll(() => page.evaluate(() => (window as Window & { __studioTextWrites?: unknown[] }).__studioTextWrites))
      .toEqual([{ path: '/api/text-routing/defaults/default', body: { modelId: 'text-model-atlas', effort: 'medium' } }]);
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(width);
    await info.attach('Shared setup', { body: await page.screenshot(), contentType: 'image/png' });
    await page.getByRole('tab', { name: 'Your picks' }).click();
    await expect(route(page, 'Story planner')).toContainText('Quill');
    await expect(route(page, 'Motion writer')).toContainText('Inherited from shared setup, Atlas');
    await info.attach('Your picks', { body: await page.screenshot(), contentType: 'image/png' });
  });
}

test('the personal view keeps the provider inventory private', async ({ page }) => {
  await page.goto(url);
  await expect(route(page, 'Story planner')).toContainText('Quill');
  await expect(page.getByRole('tab')).toHaveCount(0);
  await expect(action(page, 'Add provider')).toHaveCount(0);
});

for (const width of [390, 1440]) {
  test('all four provider dialogs have a reachable title and working Escape at ' + String(width), async ({ page }, info) => {
    await page.setViewportSize({ width, height: 844 });
    await page.goto(url + '&textAdmin=1');
    await page.getByRole('tab', { name: 'Providers', exact: true }).click();
    const visit = async (label: string, title: string) => {
      if (label === 'Edit') {
        await action(page, 'More actions for Atlas').click();
        await page.getByRole('menuitem', { name: 'Edit', exact: true }).click();
      } else await action(page, label).click();
      const dialog = page.getByRole('dialog', { name: title, exact: true });
      await expect(dialog).toBeVisible();
      await expect(dialog.getByRole('heading', { name: title })).toBeInViewport({ ratio: 1 });
      await info.attach(title, { body: await page.screenshot(), contentType: 'image/png' });
      await page.keyboard.press('Escape');
      await expect(dialog).toHaveCount(0);
    };
    await visit('Add provider', 'Add a provider');
    await visit('Edit Preview provider', 'Edit Preview provider');
    await visit('Add models', 'Add models from Preview provider');
    await visit('Edit', 'Edit model');
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(width);
  });
}
