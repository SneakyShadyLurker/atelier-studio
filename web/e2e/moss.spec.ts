import { expect, test, type Locator, type Page, type TestInfo } from '@playwright/test';
import { modelId, plan, posts, prompt, studio } from './studio/compositionFixture';

async function composer(page: Page) {
  const panel = page.locator('#atelier-composer');
  const expand = panel.getByRole('button', { name: 'Expand composer' });
  await expect(expand.or(panel.getByRole('textbox', { name: 'Prompt', exact: true }))).toBeVisible();
  if (await expand.isVisible()) await expand.click();
  return panel;
}

async function capture(page: Page, info: TestInfo, name: string) {
  const path = info.outputPath(`${name}.png`);
  await page.screenshot({ path, animations: 'disabled' });
  console.log(path);
}

async function drag(page: Page, target: Locator, dx: number) {
  await target.hover();
  await page.mouse.down();
  const box = await target.boundingBox();
  if (!box) throw new Error('Missing box geometry');
  await page.mouse.move(box.x + box.width / 2 + dx, box.y + box.height / 2, { steps: 4 });
  await page.mouse.up();
}

for (const phone of [false, true]) {
  test.describe(phone ? 'Ideogram phone' : 'Ideogram desktop', () => {
    test.use({ viewport: phone ? { width: 390, height: 844 } : { width: 1440, height: 960 }, isMobile: phone, hasTouch: phone });
    test.beforeEach(async ({ page }) => { await studio(page, true); });
    test('edit a shared identity, switch boxes and submit a preview', async ({ page }, info) => {
      const panel = await composer(page);
      await panel.getByRole('textbox', { name: 'Prompt', exact: true }).fill(prompt);
      await panel.getByRole('button', { name: 'Ideogram / Auto' }).click();
      const dialog = page.getByRole('dialog', { name: 'Ideogram composition' });
      await dialog.getByLabel('Photographic treatment').selectOption('studio');
      await dialog.getByRole('button', { name: 'Layout', exact: true }).click();
      await expect(dialog.getByLabel('Send box coordinates')).toBeChecked();
      await dialog.getByRole('button', { name: 'Front and back' }).click();
      await expect(dialog.getByLabel('Send box coordinates')).not.toBeChecked();
      await dialog.getByLabel('Send box coordinates').check();
      await dialog.getByRole('button', { name: 'Preview prompt' }).click();
      await expect(dialog.getByRole('button', { name: 'Box 2, A' })).toBeVisible();
      await dialog.getByLabel('Subject A in every view').fill('Violinist in a blue coat');
      await dialog.getByRole('spinbutton', { name: 'Top' }).fill('65');
      await dialog.getByLabel('Send box coordinates').uncheck();
      await capture(page, info, 'ideogram-layout');
      await dialog.getByRole('button', { name: 'Apply layout' }).click();
      await expect(dialog).toBeHidden();
      await panel.getByRole('button', { name: 'Generate', exact: true }).click();
      await expect.poll(() => posts(page, '/api/generate')).toMatchObject([{ prompt, modelId: 'ideogram-4-6', ideogram: {
        mode: 'diptych', profile: 'studio', boxes: false, plan: { scene: {
          subjects: [{ id: 'A', description: 'Violinist in a blue coat' }],
          items: [{ bbox: [25, 65, 425, 970] }, plan.items[1]],
        } },
      } }]);
    });
    test('review a completed Ideogram scene and regenerate one candidate', async ({ page }, info) => {
      const original = page.locator('section[data-batch-id="studio-batch-4"]');
      await original.getByRole('button', { name: 'More actions' }).click();
      await page.getByRole('menuitem', { name: 'Review Ideogram images' }).click();
      const dialog = page.getByRole('dialog', { name: 'Review Ideogram images' });
      await dialog.getByText('Prompt and generation details').click();
      await expect(dialog.getByText('Original caption')).toBeVisible();
      await dialog.getByLabel('Review criteria').selectOption('identity');
      await dialog.getByRole('button', { name: 'Send for review' }).click();
      await dialog.getByRole('button', { name: 'Select flagged images (1)' }).click();
      await capture(page, info, 'ideogram-review');
      await dialog.getByRole('button', { name: 'Generate 1 again' }).click();
      await expect.poll(() => posts(page, '/api/generate')).toMatchObject([{ prompt, count: 1, ideogram: {
        mode: 'diptych', boxes: true, plan: { scene: plan },
      } }]);
    });
  });
  test.describe(phone ? 'MOSS phone' : 'MOSS desktop', () => {
    test.use({ viewport: phone ? { width: 390, height: 844 } : { width: 1440, height: 960 }, isMobile: phone, hasTouch: phone });
    test.beforeEach(async ({ page }) => { await studio(page); });

    test('preview, move, resize and submit an edited diptych', async ({ page }, info) => {
      const panel = await composer(page);
      await panel.getByRole('textbox', { name: 'Prompt', exact: true }).fill(prompt);
      await panel.getByRole('button', { name: 'MOSS / Auto' }).click();
      const dialog = page.getByRole('dialog', { name: 'MOSS composition' });
      await dialog.getByRole('button', { name: 'Front and back' }).click();
      await dialog.getByRole('button', { name: 'Preview prompt' }).click();
      const box = dialog.getByRole('button', { name: 'Box 1, A' });
      await expect(box).toBeVisible();
      await expect(dialog.getByRole('button', { name: 'Box 2, A' })).toBeVisible();
      await expect.poll(() => posts(page, '/api/moss/preview')).toEqual([{ prompt, modelId, ratio: '1:1', mode: 'diptych' }]);
      const edge = (name: string) => dialog.getByRole('spinbutton', { name, exact: true });
      await drag(page, box, 12);
      const left = Number(await edge('Left').inputValue());
      expect(left).toBeGreaterThan(25);
      await drag(page, box.locator('[data-resize]'), -15);
      const right = Number(await edge('Right').inputValue());
      expect(right - left).toBeLessThan(400);
      await expect(edge('Left')).toHaveValue(String(left));
      await capture(page, info, 'layout');
      await edge('Top').fill('65');
      await dialog.getByLabel('Subject A in every view').fill('Violinist in a blue coat');
      await dialog.getByLabel('Box description').fill('Facing the camera');
      await capture(page, info, 'edits');
      await dialog.getByRole('button', { name: 'Apply layout' }).click();
      await expect(panel.getByRole('button', { name: 'MOSS / Boxes' })).toBeVisible();
      await panel.getByRole('button', { name: 'Generate', exact: true }).click();
      await expect.poll(() => posts(page, '/api/generate')).toMatchObject([{ prompt, modelId, moss: { mode: 'diptych', plan: {
        ...plan, subjects: [{ id: 'A', description: 'Violinist in a blue coat' }],
        items: [{ ...plan.items[0], caption: 'Facing the camera', bbox: [left, 65, right, 970] }, plan.items[1]],
      } } }]);
    });

    test('Brainstorm requests a diptych only by explicit choice', async ({ page }, info) => {
      await (await composer(page)).getByRole('button', { name: 'Templates', exact: true }).click();
      await page.getByRole('button', { name: 'Brainstorm', exact: true }).click();
      const toggle = page.getByRole('checkbox', { name: 'Front and back in one diptych' });
      await expect(toggle).not.toBeChecked();
      await toggle.check();
      const count = page.getByRole('spinbutton', { name: 'Count' });
      await count.fill('1');
      await count.blur();
      await capture(page, info, 'brainstorm');
      await page.getByRole('button', { name: 'Generate 1', exact: true }).click();
      await expect.poll(() => posts(page, '/api/prompts/characters/brainstorm')).toMatchObject([{ modelId, count: 1, layout: 'diptych' }]);
    });

    test('manual selection stays local, ranked review regenerates only flagged images', async ({ page }, info) => {
      const original = page.locator('section[data-batch-id="studio-batch-4"]');
      const images = original.getByRole('button', { name: /^Open image / });
      await expect(images).toHaveCount(2);
      await original.getByRole('button', { name: 'More actions' }).click();
      await page.getByRole('menuitem', { name: 'Review MOSS images' }).click();
      const review = page.getByRole('dialog', { name: 'Review MOSS images' });
      const choices = review.getByRole('checkbox');
      await choices.nth(1).check();
      await review.getByLabel('Review criteria').selectOption('diptych');
      await expect(review).toContainText('provider may be external');
      expect(await posts(page, '/api/moss/curate')).toEqual([]);
      await review.getByRole('button', { name: 'Send for review' }).click();
      await expect(choices.first()).toHaveAccessibleName(/Image 2.*#1.*97\/100.*Matching coat/);
      await expect(choices.last()).toHaveAccessibleName(/Image 1.*#2.*42\/100.*Different coats.*Continuity/);
      expect(await posts(page, '/api/moss/curate')).toEqual([{ batchId: 'studio-batch-4', mode: 'diptych' }]);
      await review.getByRole('button', { name: 'Select flagged images (1)' }).click();
      await expect(choices.first()).not.toBeChecked();
      await expect(choices.last()).toBeChecked();
      await capture(page, info, 'ranked');
      await review.getByRole('button', { name: 'Generate 1 again' }).click();
      await expect(page.locator('section[data-batch-id="studio-generated-1"]')).toBeVisible();
      expect(await posts(page, '/api/generate')).toMatchObject([{ prompt, modelId, count: 1, moss: { mode: 'diptych', plan } }]);
      await expect(images).toHaveCount(2);
      await expect(original).toContainText(prompt);
    });
  });
}
