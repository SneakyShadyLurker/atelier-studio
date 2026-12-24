import { expect, test } from '@playwright/test';
import { button, desk, editDraft, prompt, requests, strip } from './deskPage';

test('a fresh desk identifies the roll, collection, model inventory and backends', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto('/e2e/studio/index.html?defaultLook=1&reopen=editorial&video=1');
  await expect(strip(page)).toHaveAttribute('data-rest', 'studio-tile-4-2');
  await expect(desk(page).getByText('Rolled from Editorial portrait, seed 2921', { exact: true })).toBeVisible();
  await page.getByRole('button', { name: 'Open menu' }).click();
  await expect(page.getByText('3 models', { exact: true })).toBeVisible();
  await expect(page.getByText('2 backends', { exact: true })).toBeVisible();
  await expect(page.getByRole('menuitem', { name: 'API keys' })).toBeVisible();
  await page.keyboard.press('Escape');
  await page.getByRole('button', { name: 'Scope, Unsorted' }).click();
  await page.getByRole('menuitemradio', { name: /^Campaign studies/ }).click();
  await expect(strip(page)).toHaveAttribute('data-rest', 'studio-tile-2-2');
  await expect(desk(page).getByText('Campaign studies', { exact: true }).filter({ visible: true })).toHaveCount(2);
  await expect(desk(page).getByText('Campaign studies', { exact: true }).first()).toBeInViewport();
  await expect(desk(page).getByText(/^Rolled from/)).toHaveCount(0);
});

test('the phone shows the reference limit and replaces only the last upload', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto('/e2e/studio/index.html?defaultLook=1&generate=1&handoffs=1&generateFinish=90');
  await button(page, 'Attach').click();
  const dialog = page.getByRole('dialog', { name: 'References' });
  await expect(dialog.getByText('Maximum 4 reference images', { exact: true })).toBeVisible();
  const upload = dialog.getByLabel('Reference image upload');
  const file = (index: number) => ({
    name: 'still-' + String(index) + '.png', mimeType: 'image/png',
    buffer: Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVQIW2P4////fwAJ+wP+qf7hNQAAAABJRU5ErkJggg==', 'base64'),
  });
  await upload.setInputFiles([1, 2, 3, 4, 5].map(file));
  await expect(dialog.getByRole('button', { name: /^Remove reference image/ })).toHaveCount(4);
  await expect(dialog.getByText('Uploading')).toHaveCount(0);
  await expect(dialog.getByRole('button', { name: 'Replace last reference' })).toBeVisible();
  await upload.setInputFiles(file(6));
  await expect(dialog.getByText('Uploading')).toHaveCount(0);
  await expect(dialog.getByRole('button', { name: /^Remove reference image/ })).toHaveCount(4);
  await dialog.getByRole('button', { name: 'Done' }).click();
  await button(page, 'Generate').click();
  await expect.poll(async () => (await requests(page))[0]?.refImageIds).toEqual([
    'desk-upload-1', 'desk-upload-2', 'desk-upload-3', 'desk-upload-5',
  ]);
});

test('the editor keeps a long prompt editable and submits exactly the limit', async ({ page }) => {
  await page.goto('/e2e/studio/index.html?defaultLook=1&generate=1&generateFinish=90');
  const limit = 'wood '.repeat(1199) + 'house';
  await editDraft(page, limit + '!');
  await expect(desk(page).getByText('6001 / 6000 characters', { exact: true })).toBeVisible();
  await prompt(page).press('Control+Enter');
  await expect(page.getByText(/Prompt is too long/).first()).toBeVisible();
  await expect(prompt(page)).toHaveValue(limit + '!');
  expect(await requests(page)).toEqual([]);
  await prompt(page).fill(limit);
  await expect(desk(page).getByText(/6001 \/ 6000 characters/)).toHaveCount(0);
  await prompt(page).press('Control+Enter');
  await expect.poll(async () => (await requests(page)).map(r => r.prompt)).toEqual([limit]);
});

test('the locked writer and saved provider and model tests work on the fresh look', async ({ page }) => {
  await page.goto('/e2e/studio/index.html?view=text-models&defaultLook=1&textModels=1&textAdmin=1');
  const modes = page.getByRole('radiogroup', { name: 'When Test Alpha uses Atlas', exact: true });
  await expect(modes.getByRole('radio', { name: 'Always', exact: true })).toBeChecked();
  await expect(modes.getByRole('radio', { name: 'Unless someone picked their own' })).not.toBeChecked();
  await page.evaluate(() => {
    const original = window.fetch.bind(window);
    window.fetch = Object.assign((...args: Parameters<typeof fetch>) => {
      const url = args[0] instanceof Request ? args[0].url : String(args[0]);
      const provider = '/api/text-providers/provider-preview';
      if (args[1]?.method === 'POST' && url.endsWith(provider + '/test')) {
        if (args[1].body !== JSON.stringify({ probeModelId: 'atlas' })) throw new Error('Wrong probe');
        return Promise.resolve(Response.json({
          ok: true, checks: [{ id: 'chat', status: 'pass', message: 'Provider answered using Atlas.' }],
        }));
      }
      if (args[1]?.method === 'POST' && url.endsWith(provider + '/models/text-model-atlas/test')) {
        return Promise.resolve(Response.json({
          checks: [{ id: 'chat', status: 'pass', message: 'Atlas returned a reply.' }],
          proposed: {}, advertised: {}, wireNotes: [],
        }));
      }
      return original(...args);
    }, original);
  });
  await page.getByRole('tab', { name: 'Providers', exact: true }).click();
  await page.getByRole('button', { name: 'Edit Preview provider' }).click();
  const dialog = page.getByRole('dialog');
  await dialog.getByRole('button', { name: 'Test connection', exact: true }).click();
  const probe = dialog.getByRole('textbox', { name: 'Model to test with' });
  await expect(probe).toHaveAttribute('aria-invalid', 'true');
  await probe.fill('atlas');
  await dialog.getByRole('button', { name: 'Test connection', exact: true }).click();
  await expect(dialog.getByText('Provider answered using Atlas.')).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(dialog).toHaveCount(0);
  await page.getByRole('button', { name: 'More actions for Atlas' }).click();
  await page.getByRole('menuitem', { name: 'Test', exact: true }).click();
  await expect(dialog.getByText(/Atlas returned a reply/)).toBeVisible();
});
