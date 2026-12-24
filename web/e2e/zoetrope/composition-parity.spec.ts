import { expect, test } from '@playwright/test';
import { plan, posts, prompt, studio } from '../studio/compositionFixture';
import { button, desk, strip } from './deskPage';

for (const family of ['MOSS', 'Ideogram']) {
  const ideogram = family === 'Ideogram';
  const prefix = '/api/' + family.toLowerCase();
  test(family + ' preview keeps the edited box on the desk request', async ({ page }) => {
    await studio(page, ideogram, true);
    await expect(strip(page)).toHaveAttribute('data-rest', 'studio-tile-4-2');
    await desk(page).getByRole('button', { name: /^(Auto|Boxes|Front and back)$/ }).click();
    const dialog = page.getByRole('dialog', { name: family + ' composition' });
    await dialog.getByRole('button', { name: 'Front and back' }).click();
    if (ideogram) await dialog.getByLabel('Send box coordinates').check();
    const preview = dialog.getByRole('button', { name: 'Preview prompt' });
    if (!ideogram) {
      await expect(preview).toBeDisabled();
      await dialog.getByRole('button', { name: 'Clear boxes' }).click();
    }
    await expect(preview).toBeEnabled();
    await preview.click();
    await expect(dialog.getByRole('button', { name: 'Box 2, A' })).toBeVisible();
    await expect.poll(() => posts(page, prefix + '/preview')).toHaveLength(1);
    await dialog.getByRole('spinbutton', { name: 'Top' }).fill('65');
    await dialog.getByLabel('Subject A in every view').fill('Violinist in a blue coat');
    await dialog.getByRole('button', { name: 'Apply layout' }).click();
    await expect(dialog).toBeHidden();
    await button(page, 'Generate').click();
    const edited = { subjects: [{ id: 'A', description: 'Violinist in a blue coat' }],
      items: [{ bbox: [25, 65, 425, 970] }, plan.items[1]] };
    await expect.poll(() => posts(page, '/api/generate')).toMatchObject([{ prompt, ...(ideogram
      ? { ideogram: { mode: 'diptych', boxes: true, plan: { scene: edited } } }
      : { moss: { mode: 'diptych', plan: edited } }) }]);
  });

  test(family + ' review sends only a flagged candidate back for generation', async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await studio(page, ideogram, true);
    await button(page, 'More actions').click();
    const name = 'Review ' + family + ' images';
    await page.getByRole('menuitem', { name }).click();
    const dialog = page.getByRole('dialog', { name });
    await dialog.getByLabel('Review criteria').selectOption(ideogram ? 'identity' : 'diptych');
    expect(await posts(page, prefix + '/curate')).toEqual([]);
    await dialog.getByRole('button', { name: 'Send for review' }).click();
    await dialog.getByRole('button', { name: 'Select flagged images (1)' }).click();
    const choices = dialog.getByRole('checkbox');
    await expect(choices.first()).not.toBeChecked();
    await expect(choices.last()).toBeChecked();
    await dialog.getByRole('button', { name: 'Generate 1 again' }).click();
    await expect.poll(() => posts(page, '/api/generate')).toMatchObject([{ prompt, count: 1, ...(ideogram
      ? { ideogram: { mode: 'diptych', boxes: true, plan: { scene: plan } } }
      : { moss: { mode: 'diptych', plan } }) }]);
  });
}
