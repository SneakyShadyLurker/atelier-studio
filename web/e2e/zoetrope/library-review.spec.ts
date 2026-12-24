import { expect, test } from '@playwright/test';
import { button, openDesk, requests } from './deskPage';

for (const width of [390, 1440]) {
  test('review marks the edit, accepts it and keeps Undo at ' + String(width), async ({ page }, info) => {
    await page.setViewportSize({ width, height: 900 });
    await openDesk(page, '&rollWords=3&textModels=1');
    await button(page, 'Templates').click();
    await page.getByText('Editorial portrait', { exact: true }).click();
    if (width === 390) await page.getByRole('button', { name: 'Edit', exact: true }).click();
    const editor = page.getByRole('form', { name: /Edit template/ });
    const body = editor.getByRole('textbox', { name: 'Body', exact: true });
    await body.fill('A study of blue glass');
    if (width === 390) {
      await editor.getByRole('button', { name: 'More template actions' }).click();
      await page.getByRole('menuitem', { name: /Draft Template/i }).click();
    } else await editor.getByRole('button', { name: /Draft Template/i }).click();
    const dialog = page.getByRole('dialog', { name: 'Rework the template' });
    await dialog.getByRole('textbox', { name: 'Change instructions' }).fill('Use a softer material');
    await dialog.getByRole('button', { name: 'Rework template' }).click();
    const change = editor.getByRole('group', { name: 'Change 1 of 1' });
    await expect(change).toBeFocused();
    await expect(change.locator('ins')).toContainText('silk');
    await expect(change.locator('del')).toContainText('glass');
    await expect(change.locator('ins').locator('..')).toHaveCSS('font-weight', '750');
    await expect(change.locator('del').locator('..')).toHaveCSS('text-decoration-line', 'line-through');
    if (width === 1440) {
      const use = page.getByRole('button', { name: 'Save and use', exact: true });
      await expect(use).toBeDisabled();
      // No light behind it, but still legible.
      await expect(use).toHaveCSS('color', 'rgb(168, 168, 168)');
      await expect(use).toHaveCSS('background-color', 'rgb(17, 17, 17)');
    }
    await page.screenshot({ path: info.outputPath('template-review.png'), animations: 'disabled' });
    await page.keyboard.press('r');
    await expect(change).toHaveAttribute('data-decision', 'rejected');
    await page.keyboard.press('a');
    await expect(change).toHaveAttribute('data-decision', 'accepted');
    await page.keyboard.press('Control+Enter');
    await expect(body).toHaveValue('A study of blue silk');
    await page.getByRole('button', { name: 'Undo', exact: true }).click();
    await expect(change).toBeVisible();
    expect(await requests(page)).toEqual([]);
  });
}
