import { expect, test } from '@playwright/test';
import { button, desk, editDraft, openDesk, requests } from './deskPage';

test('a short laptop desk fits whole lines and exposes the exact continuation', async ({ page }) => {
  await openDesk(page);
  const text = 'The long walk through the valley. ' + 'Looking at the sea and the far blue hills. '.repeat(14);
  await editDraft(page, text.trim());
  await button(page, 'Done').click();
  await page.evaluate(() => document.fonts.ready.then(() => undefined));
  for (const [width, height] of [[1280, 720], [1440, 790]] as const) {
    await page.setViewportSize({ width, height });
    const sentence = desk(page).locator('[data-sentence]');
    await expect.poll(() => sentence.evaluate(slot => {
      const rendered = slot.querySelector(':scope > div > span');
      if (!rendered) throw new Error('Missing prompt');
      return rendered.clientHeight - slot.clientHeight;
    })).toBeLessThanOrEqual(0);
    await button(page, 'Show full prompt').click();
    await expect(page.getByRole('dialog')).toHaveText(text.trim());
    await page.keyboard.press('Escape');
  }
});

for (const width of [1440, 360]) test.describe('Word list ' + String(width), () => {
  test.use({ hasTouch: width === 360 });
  test('all thirty words stay reachable at ' + String(width), async ({ page }) => {
    await page.setViewportSize({ width, height: width === 360 ? 640 : 790 });
    await openDesk(page);
    await editDraft(page, Array<string>(30).fill('{{var::lighting}}').join(' and '));
    await button(page, 'Done').click();
    const all = button(page, 'All 30 words');
    if (width === 360) await all.tap();
    else await all.click();
    const list = page.getByRole('dialog', { name: 'All 30 words' });
    await expect(list.getByRole('listitem')).toHaveCount(30);
    await list.getByRole('listitem').last().getByRole('button').click();
    const values = page.getByRole('dialog', { name: 'lighting' });
    await values.getByRole('button', { name: 'soft window light', exact: true }).click();
    await expect(list.getByRole('listitem').last().getByRole('button')).toBeFocused();
    await expect(list.getByRole('listitem').last()).toContainText('soft window light');
    await expect(list.getByRole('listitem').last()).toContainText('Locked');
    await page.keyboard.press('Escape');
    await expect(all).toBeFocused();
    await button(page, 'Generate').click();
    await expect.poll(async () => (await requests(page))[0]?.prompt.split(' and ').at(-1)).toBe('soft window light');
  });
});

test('arrow navigation skips clipped words and returns from filtering and Escape', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 720 });
  await openDesk(page);
  await editDraft(page, Array<string>(30).fill('{{var::lighting}}').join(' and '));
  await button(page, 'Done').click();
  // The panel opens under a resting pointer. Its tooltip would take the
  // first Escape.
  await page.mouse.move(0, 0);
  const all = button(page, 'All 30 words');
  await expect(all).toBeVisible();
  const first = desk(page).getByRole('spinbutton').first();
  await all.press('ArrowRight');
  await expect(first).toBeFocused();
  await first.press('ArrowLeft');
  await expect(all).toBeFocused();
  await all.press('ArrowDown');
  const list = page.getByRole('dialog', { name: 'All 30 words' });
  await expect(list.locator('li button:focus')).toBeInViewport();
  const filter = list.getByRole('textbox', { name: 'Filter words' });
  await filter.fill('nothing here');
  await expect(list.getByRole('status').filter({ hasText: 'No matching words' })).toHaveText('No matching words');
  await filter.fill('lighting');
  await filter.press('ArrowUp');
  const last = list.getByRole('listitem').last().getByRole('button');
  await expect(last).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(page.getByRole('dialog', { name: 'lighting' })).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(last).toBeFocused();
  await expect(filter).toHaveValue('lighting');
  await page.keyboard.press('Escape');
  await expect(all).toBeFocused();
});
