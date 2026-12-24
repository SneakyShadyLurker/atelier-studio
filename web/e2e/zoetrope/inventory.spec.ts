import { expect, test, type Page } from '@playwright/test';
import { button, desk, prompt, requests } from './deskPage';

const retry = (page: Page) => button(page, 'Retry loading models');
const reads = (page: Page) => page.evaluate(() => (window as Window & { __studioModelReads?: number }).__studioModelReads);
const loading = (page: Page) => desk(page).getByRole('status').filter({ hasText: 'Loading models…' });
const alert = (page: Page) => desk(page).getByRole('alert');

async function answer(page: Page, count: number, reply: 'empty' | 'error' | 'available') {
  await expect.poll(() => reads(page)).toBe(count);
  await page.evaluate(detail => window.dispatchEvent(new CustomEvent('studio:models', { detail })), reply);
}

async function pending(page: Page) {
  await expect(loading(page)).toBeVisible();
  await expect(loading(page)).toHaveAttribute('data-tone', 'info');
  await expect(loading(page)).not.toHaveAttribute('data-danger');
  await expect(alert(page)).toHaveCount(0);
}

test('the strip reserves the desk while models load and a retry leaves a new edit alone', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto('/e2e/studio/index.html?defaultLook=1&holdModels=1');
  await pending(page);
  await expect(retry(page)).toHaveCount(0);
  const height = await desk(page).evaluate(node => node.getBoundingClientRect().height);
  await expect(button(page, 'Generate')).toBeDisabled();
  await answer(page, 1, 'empty');
  await expect(alert(page)).toHaveText('Models unavailable');
  await expect(retry(page)).toBeEnabled();
  await retry(page).click();
  await pending(page);
  await expect(retry(page)).toHaveAttribute('aria-disabled', 'true');
  await button(page, 'Expand composer').click();
  await prompt(page).fill('Keep this edit');
  await prompt(page).evaluate(node => { (node as HTMLTextAreaElement).setSelectionRange(0, 0); });
  await expect(prompt(page)).toBeFocused();
  expect(await prompt(page).evaluate(node => (node as HTMLTextAreaElement).selectionStart)).toBe(0);
  await answer(page, 2, 'available');
  await expect(retry(page)).toHaveCount(0);
  await expect(loading(page)).toHaveCount(0);
  await expect(prompt(page)).toBeFocused();
  await expect(prompt(page)).toHaveValue('Keep this edit');
  expect(await prompt(page).evaluate(node => (node as HTMLTextAreaElement).selectionStart)).toBe(0);
  await expect(button(page, 'Generate')).toBeEnabled();
  expect(Math.abs(await desk(page).evaluate(node => node.getBoundingClientRect().height) - height)).toBeLessThan(2);
  expect(await requests(page)).toEqual([]);
});

test('Retry keeps focus through another failure and returns to the mounted editor on success', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.goto('/e2e/studio/index.html?defaultLook=1&layout=lines&holdModels=1');
  await prompt(page).fill('An early train');
  await prompt(page).evaluate(node => { (node as HTMLTextAreaElement).setSelectionRange(3, 8); });
  await answer(page, 1, 'error');
  await expect(alert(page)).toBeVisible();
  await retry(page).focus();
  await page.keyboard.press('Enter');
  await pending(page);
  await expect(retry(page)).toBeFocused();
  await expect(retry(page)).toHaveAttribute('aria-disabled', 'true');
  await page.keyboard.press('Enter');
  await page.keyboard.press('Space');
  await answer(page, 2, 'error');
  await expect(alert(page)).toBeVisible();
  await expect(retry(page)).toBeFocused();
  await expect(retry(page)).toBeEnabled();
  await page.keyboard.press('Enter');
  await answer(page, 3, 'available');
  await expect(retry(page)).toHaveCount(0);
  await expect(alert(page)).toHaveCount(0);
  await expect(prompt(page)).toBeFocused();
  await expect(prompt(page)).toHaveValue('An early train');
  expect(await prompt(page).evaluate(node => {
    const field = node as HTMLTextAreaElement;
    return field.value.slice(field.selectionStart, field.selectionEnd);
  })).toBe('early');
  expect(await reads(page)).toBe(3);
  expect(await requests(page)).toEqual([]);
});

test('a pointer Retry returns focus and the selected text after recovery', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.goto('/e2e/studio/index.html?defaultLook=1&layout=lines&holdModels=1');
  await prompt(page).fill('North by night');
  await prompt(page).evaluate(node => { (node as HTMLTextAreaElement).setSelectionRange(6, 8); });
  await answer(page, 1, 'error');
  await retry(page).click();
  await pending(page);
  await answer(page, 2, 'available');
  await expect(retry(page)).toHaveCount(0);
  await expect(prompt(page)).toBeFocused();
  await page.keyboard.type('at');
  await expect(prompt(page)).toHaveValue('North at night');
  expect(await requests(page)).toEqual([]);
});

test('a failed first request keeps its explanation during a background poll', async ({ page }) => {
  await page.clock.install();
  await page.goto('/e2e/studio/index.html?defaultLook=1&holdModels=1');
  await answer(page, 1, 'error');
  await expect(alert(page)).toHaveText('Model list could not be read');
  await page.clock.fastForward(30_100);
  await expect.poll(() => reads(page)).toBe(2);
  await expect(retry(page)).toHaveAttribute('aria-disabled', 'true');
  await expect(alert(page)).toHaveText('Model list could not be read');
  await answer(page, 2, 'available');
  await expect(retry(page)).toHaveCount(0);
  await expect(alert(page)).toHaveCount(0);
});

test('a background inventory poll leaves a settled alert in place', async ({ page }) => {
  await page.clock.install();
  await page.goto('/e2e/studio/index.html?defaultLook=1&holdModels=1');
  await answer(page, 1, 'empty');
  await expect(alert(page)).toHaveText('Models unavailable');
  await page.clock.fastForward(30_100);
  await expect.poll(() => reads(page)).toBe(2);
  await expect(retry(page)).toHaveAttribute('aria-disabled', 'true');
  await expect(alert(page)).toHaveText('Models unavailable');
  await expect(loading(page)).toHaveCount(0);
  await answer(page, 2, 'error');
  await expect(retry(page)).toBeEnabled();
  await expect(alert(page)).toHaveText('Model list could not be read');
  const failure = await alert(page).innerText();
  await page.clock.fastForward(30_100);
  await expect.poll(() => reads(page)).toBe(3);
  await expect(retry(page)).toHaveAttribute('aria-disabled', 'true');
  await expect(alert(page)).toHaveText(failure);
  await answer(page, 3, 'available');
  await expect(alert(page)).toHaveCount(0);
  await expect(retry(page)).toHaveCount(0);
});

test('background failures keep the first request id until an explicit retry', async ({ page }) => {
  await page.clock.install();
  await page.goto('/e2e/studio/index.html?defaultLook=1&modelsFail=6');
  await expect(alert(page)).toContainText('req_fedcba98', { timeout: 15_000 });
  await page.clock.fastForward(30_100);
  await expect(retry(page)).toHaveAttribute('aria-disabled', 'true');
  await expect(retry(page)).toBeEnabled({ timeout: 10_000 });
  await expect(alert(page)).toContainText('req_fedcba98');
  await retry(page).click();
  await expect(retry(page)).toHaveCount(0);
  await expect(alert(page)).toHaveCount(0);
});

test('a narrow strip fits a server error with its request id above the settings', async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 640 });
  await page.goto('/e2e/studio/index.html?defaultLook=1&modelsFail=3');
  await expect(alert(page)).toContainText('req_abcdef12', { timeout: 15_000 });
  await expect(alert(page)).toBeInViewport({ ratio: 1 });
  await expect(retry(page)).toBeInViewport({ ratio: 1 });
  expect(await alert(page).evaluate(node => node.getBoundingClientRect().bottom))
    .toBeLessThanOrEqual(await button(page, 'Model').evaluate(node => node.getBoundingClientRect().top));
  await retry(page).click();
  await expect(alert(page)).toHaveCount(0);
  await expect(retry(page)).toHaveCount(0);
});

test.describe('compact Line up inventory', () => {
  test.use({ hasTouch: true, isMobile: true, viewport: { width: 360, height: 640 } });

  test('a folded phone exposes loading, the error and Retry without opening the editor', async ({ page }) => {
    await page.goto('/e2e/studio/index.html?defaultLook=1&holdModels=1');
    const edit = button(page, 'Expand composer');
    const queue = button(page, 'Queue (3)');
    await edit.tap();
    await prompt(page).fill('Sea {{var::lighting}}');
    await button(page, 'Done').tap();
    await desk(page).getByRole('spinbutton').tap();
    await page.getByRole('button', { name: 'Queue one of each (3)' }).tap();
    await page.getByRole('button', { name: 'Open menu' }).tap();
    await page.getByRole('menuitemradio', { name: 'Line up' }).tap();
    await expect(edit).toBeVisible();
    await expect(queue).toBeVisible();
    await pending(page);
    await expect(retry(page)).toHaveCount(0);
    await edit.tap();
    await prompt(page).fill('Do not lose this');
    await prompt(page).press('Escape');
    await expect(edit).toContainText('Do not lose this');
    await answer(page, 1, 'error');
    await expect(alert(page)).toBeVisible();
    await expect(retry(page)).toBeEnabled();
    for (const width of [360, 320]) {
      await page.setViewportSize({ width, height: 640 });
      await expect(alert(page)).toBeInViewport({ ratio: 1 });
      for (const target of [edit, retry(page), queue]) {
        await expect(target).toBeInViewport({ ratio: 1 });
        const area = await target.boundingBox();
        expect(area?.height).toBeGreaterThanOrEqual(44);
        expect(area?.width).toBeGreaterThanOrEqual(44);
      }
      expect(await retry(page).evaluate(node => node.getBoundingClientRect().bottom))
        .toBeLessThanOrEqual(await edit.evaluate(node => node.getBoundingClientRect().top));
      expect(await edit.evaluate(node => node.getBoundingClientRect().right))
        .toBeLessThanOrEqual(await queue.evaluate(node => node.getBoundingClientRect().left));
      expect(await desk(page).evaluate(node => node.scrollWidth - node.clientWidth)).toBeLessThanOrEqual(1);
    }
    await retry(page).focus();
    await page.keyboard.press('Enter');
    await pending(page);
    await expect(edit).toHaveAttribute('aria-expanded', 'false');
    await answer(page, 2, 'available');
    await expect(retry(page)).toHaveCount(0);
    await expect(edit).toBeFocused();
    await expect(edit).toHaveAttribute('aria-expanded', 'false');
    await queue.tap();
    await expect(page.getByRole('dialog', { name: 'Roll queue' }).getByRole('listitem')).toHaveCount(3);
    await page.keyboard.press('Escape');
    await edit.tap();
    await expect(prompt(page)).toHaveValue('Do not lose this');
    expect(await requests(page)).toEqual([]);
  });
});
