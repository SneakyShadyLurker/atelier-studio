import { expect, test, type Page } from '@playwright/test';
import type { useAtelierStore as Store } from '../../src/store/atelier';
import { button, desk, editDraft, openDesk, prompt, requests, step, strip } from './deskPage';

async function perform(page: Page, name: RegExp) {
  await page.locator('[data-strip-target]').press('ArrowDown');
  await page.getByRole('toolbar', { name: /Actions for picture/ }).getByRole('button', { name }).click();
}

async function draftFront(page: Page, label: string) {
  await expect(strip(page)).toHaveAttribute('data-rest', ':draft');
  const front = strip(page).locator('[data-front]');
  await expect(front.locator('[data-empty-frame]')).toHaveText('Draft');
  await expect(front.locator('img')).toBeVisible();
  await expect(desk(page).getByRole('textbox', { name: label, exact: true })).toBeFocused();
}

test('Edit lands on a new draft with the still as a reference and focus in Prompt', async ({ page }) => {
  await openDesk(page, '&video=1');
  await perform(page, /^Edit image/);
  await draftFront(page, 'Prompt');
  await expect(button(page, 'References (1)')).toBeVisible();
  await prompt(page).fill('With violet shadows');
  await button(page, 'Generate').click();
  await expect.poll(async () => (await requests(page))[0]).toMatchObject({
    prompt: 'With violet shadows', refImageIds: ['desk-upload-1'],
  });
});

test('Animate from the viewer hands focus to the motion field after the dialog closes', async ({ page }) => {
  await openDesk(page, '&video=1');
  await page.locator('[data-strip-target]').press('Enter');
  await page.getByRole('dialog').getByRole('button', { name: 'Animate this image' }).click();
  await draftFront(page, 'Motion prompt');
  await expect(page.getByRole('dialog')).toHaveCount(0);
  await desk(page).getByRole('textbox', { name: 'Motion prompt' }).fill('Turn slowly');
  await button(page, 'Animate').click();
  await expect.poll(async () => (await requests(page))[0]).toMatchObject({
    prompt: 'Turn slowly', modelId: 'studio-i2v', i2vSourceUploadId: 'source-studio-tile-4-2',
  });
});

test('Extend a finished clip with the source frame, locked ratio and motion focus', async ({ page }) => {
  await page.addInitScript(() => { localStorage.setItem('atelier.ui', 'zoetrope'); });
  await page.goto('/e2e/studio/index.html?stripBench=1&video=1&handoffs=1&generate=1');
  await expect(strip(page)).toHaveAttribute('data-rest', '960');
  await perform(page, /^Extend video/);
  await draftFront(page, 'Motion prompt');
  await expect(button(page, 'Ratio')).toBeDisabled();
  await desk(page).getByRole('textbox', { name: 'Motion prompt' }).fill('Push in toward the door');
  await button(page, 'Extend').click();
  await expect.poll(async () => (await requests(page))[0]).toMatchObject({
    extendsTileId: '960', i2vSourceUploadId: 'source-studio-960', prompt: 'Push in toward the door',
  });
});

test('leaving a draft keeps it until explicitly cleared', async ({ page }) => {
  await openDesk(page);
  await editDraft(page, 'Late sun');
  await step(page, 'ArrowRight', ':draft');
  const empty = strip(page).locator('[data-front] [data-empty-frame]');
  await expect(empty).toHaveText('Draft');
  await button(page, 'Clear composer').click();
  await expect(empty).toHaveText('New');
  await page.getByRole('button', { name: 'Undo' }).click();
  await expect(empty).toHaveText('Draft');
  await step(page, 'ArrowLeft', 'studio-tile-4-2');
  await button(page, 'Expand composer').click();
  await expect(prompt(page)).toHaveValue('Late sun');
});

// Hold the controller's real preparation state independently of the speed
// of the synthetic writer. Submission and cleanup have their own hook tests.
async function holdMotion(page: Page, active: boolean) {
  await page.evaluate(async pending => {
    const path = '/src/store/atelier.ts';
    const { useAtelierStore } = await import(/* @vite-ignore */ path) as { useAtelierStore: typeof Store };
    const studio = useAtelierStore.getState();
    if (pending) studio.beginResolving();
    else studio.endResolving();
  }, active);
}

for (const extend of [false, true]) {
  test((extend ? 'Handoff frame' : 'Source still') + ' stays visible while motion is being written', async ({ page }) => {
    await page.setViewportSize({ width: 360, height: 720 });
    await page.emulateMedia({ reducedMotion: extend ? 'reduce' : 'no-preference' });
    if (extend) {
      await page.addInitScript(() => { localStorage.setItem('atelier.ui', 'zoetrope'); });
      await page.goto('/e2e/studio/index.html?stripBench=1&video=1&handoffs=1&generate=1');
      await expect(strip(page)).toHaveAttribute('data-rest', '960');
      await perform(page, /^Extend video/);
    } else {
      await openDesk(page, '&video=1');
      await perform(page, /^Animate/);
    }
    await draftFront(page, 'Motion prompt');
    const source = desk(page).getByRole('button', { name: extend ? /^Handoff frame, selected/ : /^Source still, selected/ });
    const still = source.locator('img');
    await expect(still).toBeVisible();
    await expect.poll(() => still.evaluate(node => (node as HTMLImageElement).naturalWidth)).toBeGreaterThan(0);
    const bounds = await source.boundingBox();
    expect(bounds?.width).toBeGreaterThanOrEqual(44);
    expect(bounds?.height).toBeGreaterThanOrEqual(44);
    await expect(source).toBeInViewport({ ratio: 1 });
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(360);
    await holdMotion(page, true);
    await expect(source).toHaveAccessibleName(/Composing motion/);
    const cue = source.locator('[data-composing]');
    await expect(cue).toBeVisible();
    await expect(desk(page).getByText('Composing motion…', { exact: true })).toBeVisible();
    const animation = await cue.evaluate(node => getComputedStyle(node, '::after').animationName);
    if (extend) expect(animation).toBe('none');
    else expect(animation).not.toBe('none');
    await source.press('Enter');
    const popup = page.getByRole('dialog', { name: 'Source still' });
    await expect(popup.getByText('Composing motion…', { exact: true })).toBeVisible();
    await expect(popup.getByRole('img', { name: 'Source still' })).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(source).toBeFocused();
    await holdMotion(page, false);
    await expect(cue).toHaveCount(0);
    await expect(desk(page).getByText('Composing motion…')).toHaveCount(0);
    await expect(still).toBeVisible();
    await source.press('Enter');
    await popup.getByRole('button', { name: 'Remove source still' }).click();
    await expect(popup.getByRole('button', { name: 'Add source still' })).toBeFocused();
    await page.keyboard.press('Escape');
    await expect(button(page, 'Source still')).toBeFocused();
  });
}

test('the folded desk opens its queue directly and restores focus even when cleared at 360', async ({ page }) => {
  await page.setViewportSize({ width: 360, height: 720 });
  await openDesk(page);
  await editDraft(page, 'Sea {{var::lighting}}');
  await button(page, 'Done').click();
  await desk(page).getByRole('spinbutton').click();
  await page.getByRole('button', { name: 'Queue one of each (3)' }).click();
  await expect(button(page, 'Generate 4 prompts')).toBeVisible();
  await page.getByRole('button', { name: 'Open menu' }).click();
  await page.getByRole('menuitemradio', { name: 'Line up' }).click();
  const fold = button(page, 'Expand composer');
  const queue = button(page, 'Queue (3)');
  await expect(fold).toBeVisible();
  await expect(queue).toBeInViewport({ ratio: 1 });
  for (const control of [fold, queue]) {
    const box = await control.boundingBox();
    expect(box?.width).toBeGreaterThanOrEqual(44);
    expect(box?.height).toBeGreaterThanOrEqual(44);
  }
  await queue.press('Enter');
  const popup = page.getByRole('dialog', { name: 'Roll queue' });
  await expect(popup.getByRole('listitem')).toHaveCount(3);
  await expect(popup.getByText(/0 references/)).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(queue).toBeFocused();
  await expect(fold).toHaveAttribute('aria-expanded', 'false');
  await queue.click();
  await popup.getByRole('button', { name: 'Clear', exact: true }).click();
  await popup.getByRole('button', { name: 'Done' }).click();
  await expect(fold).toBeFocused();
  await fold.press('Enter');
  await expect(prompt(page)).toBeFocused();
  await expect(prompt(page)).toHaveValue('Sea {{var::lighting}}');
});
