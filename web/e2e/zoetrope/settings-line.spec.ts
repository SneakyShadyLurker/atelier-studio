import { expect, test, type Page } from '@playwright/test';
import { button, desk, openDesk, requests } from './deskPage';

async function choose(page: Page, name: string, match: RegExp) {
  await button(page, name).click();
  await page.getByRole('option', { name: match }).click();
}

test('the settings sentence offers supported values and changes the next request', async ({ page }) => {
  await openDesk(page, '&settingsLine&video=1');
  const settings = desk(page).getByRole('group', { name: 'Generation settings' });
  await expect(settings).toContainText('one image');
  await expect(button(page, 'Count')).toHaveCount(0);
  await expect(button(page, 'Clip length')).toHaveCount(0);
  await button(page, 'Model').click();
  const list = page.getByRole('listbox', { name: 'Model' });
  await expect(list.getByText('Local', { exact: true })).toBeVisible();
  await expect(list.getByText('Cloud', { exact: true })).toBeVisible();
  await list.getByRole('option', { name: /GPT Image/ }).click();
  await expect(desk(page)).toHaveAttribute('data-source', 'draft');
  await choose(page, 'Count', /4 images/);
  await button(page, 'Ratio').click();
  await expect(page.getByRole('option')).toHaveCount(3);
  await expect(page.getByRole('option', { name: /16:9/ })).toHaveCount(0);
  await page.getByRole('option', { name: /4:5/ }).click();
  await button(page, 'Generate').click();
  await expect.poll(async () => (await requests(page))[0]).toMatchObject({
    count: 4, ratio: '4:5', modelId: 'gpt-image-2.6-sunburst',
  });
});

test('motion shows supported lengths without a count or an unrelated composition', async ({ page }) => {
  await openDesk(page, '&settingsLine&video=1');
  await choose(page, 'Model', /Studio Motion/);
  await expect(button(page, 'Count')).toHaveCount(0);
  await expect(button(page, 'Auto')).toHaveCount(0);
  await button(page, 'Clip length').click();
  await expect(page.getByRole('option')).toHaveCount(2);
  await page.getByRole('option', { name: /10s/ }).click();
  await expect(button(page, 'Clip length')).toHaveText('10s');
  await button(page, 'Back to image generation').click();
  await expect(button(page, 'Clip length')).toHaveCount(0);
  await expect(button(page, 'Generate')).toBeVisible();
});

for (const [name, title] of [['With boxes', 'MOSS'], ['With layout', 'Ideogram']] as const) {
  test(title + ' composition opens in place and leaves the chosen model intact', async ({ page }) => {
    await openDesk(page, '&settingsLine');
    await choose(page, 'Model', new RegExp(name));
    await button(page, 'Auto').click();
    const dialog = page.getByRole('dialog', { name: title + ' composition' });
    await expect(dialog).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(dialog).toHaveCount(0);
    await expect(button(page, 'Model')).toContainText(name);
  });
}

test('an offline choice rechecks the host and a missing key opens its dialog without sending', async ({ page }) => {
  await openDesk(page, '&settingsLine');
  await choose(page, 'Model', /Check connection.*Check again/i);
  await expect(button(page, 'Model')).toContainText('Check connection');
  const menu = page.getByRole('listbox', { name: 'Model' });
  await expect(menu).toBeVisible();
  await menu.getByRole('option', { name: /With key/ }).click();
  await expect(page.getByRole('dialog', { name: /API key/ })).toBeVisible();
  expect(await requests(page)).toEqual([]);
});
