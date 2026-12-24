import { expect, test } from '@playwright/test';
import { button, desk, editDraft, openDesk, prompt, requests, strip } from './deskPage';

const words = 'A room in {{var::lighting}}';

test('a late first page opens at the newest picture without replacing an active editor', async ({ page }) => {
  await page.addInitScript(() => { localStorage.setItem('atelier.ui', 'zoetrope'); });
  await page.goto('/e2e/studio/index.html?holdHistory=1&batches=4');
  await expect(page.getByText('Loading pictures', { exact: true })).toBeVisible();
  await editDraft(page, 'Sea mist');
  await page.evaluate(() => { window.dispatchEvent(new Event('studio-release-history')); });
  await expect(strip(page)).toHaveAttribute('data-rest', 'studio-tile-4-2');
  await expect(prompt(page)).toBeFocused();
  await page.keyboard.type(' at dawn');
  await expect(prompt(page)).toHaveValue('Sea mist at dawn');
});

test('a failed history read leaves the draft and Generate available', async ({ page }) => {
  await page.addInitScript(() => { localStorage.setItem('atelier.ui', 'zoetrope'); });
  await page.goto('/e2e/studio/index.html?historyError=1&generate=1&handoffs=1');
  await expect(page.getByRole('button', { name: 'Retry', exact: true })).toBeVisible();
  await editDraft(page, 'Evening mist');
  await prompt(page).press('Control+Enter');
  await expect.poll(async () => (await requests(page))[0]?.prompt).toBe('Evening mist');
});

test('Generate from a token editor hands the keyboard to the next press', async ({ page }) => {
  await openDesk(page);
  await editDraft(page, words);
  await prompt(page).press('Control+Enter');
  await expect(strip(page)).toHaveAttribute('data-rest', 'studio-generated-1-tile');
  await expect(button(page, 'Generate')).toBeFocused();
  await page.keyboard.press('Enter');
  await expect.poll(async () => (await requests(page)).length).toBe(2);
});

for (const from of ['Generate', 'word']) {
  test('a press from Pinned keeps focus on the same ' + from, async ({ page }) => {
    await openDesk(page, '&batches=4');
    await page.getByRole('button', { name: 'Scope, Unsorted' }).click();
    await page.getByRole('menuitemradio', { name: 'Pinned 1' }).click();
    await expect(strip(page)).toHaveAttribute('data-rest', 'studio-tile-1-2');
    await editDraft(page, words);
    await button(page, 'Done').press('Enter');
    const control = from === 'word' ? desk(page).getByRole('spinbutton', { name: 'lighting' }) : button(page, 'Generate');
    await control.press(from === 'word' ? 'Control+Enter' : 'Enter');
    await expect(strip(page)).toHaveAttribute('data-rest', 'studio-generated-1-tile');
    await expect(control).toBeFocused();
  });
}

test('Line up Done and Edit prompt return the caret without a second click', async ({ page }) => {
  await page.addInitScript(() => { localStorage.setItem('atelier.ui', 'zoetrope'); });
  await page.goto('/e2e/studio/index.html?layout=lines&handoffs=1');
  await prompt(page).fill(words);
  await button(page, 'Done').press('Enter');
  await expect(button(page, 'Edit prompt')).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(prompt(page)).toBeFocused();
  await page.keyboard.type(' at dawn');
  await expect(prompt(page)).toHaveValue(words + ' at dawn');
});
