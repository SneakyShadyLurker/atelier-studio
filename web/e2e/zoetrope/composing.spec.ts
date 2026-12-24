import { expect, test, type Page } from '@playwright/test';
import { button, desk, editDraft, openDesk, prompt, requests, step, strip } from './deskPage';

async function queueLighting(page: Page, suffix = '') {
  await editDraft(page, 'The coast in {{var::lighting}}' + suffix);
  await button(page, 'Done').click();
  await desk(page).getByRole('spinbutton').click();
  await page.getByRole('button', { name: 'Queue one of each (3)' }).click();
  await expect(button(page, 'Queue (3)')).toBeVisible();
}

test('the queue allows reorder, removal, clear with Undo, then Resume without the active prompt', async ({ page }) => {
  await openDesk(page);
  await queueLighting(page);
  await button(page, 'Queue (3)').click();
  const dialog = page.getByRole('dialog', { name: 'Roll queue' });
  const items = dialog.getByRole('listitem');
  const contents = () => items.evaluateAll(nodes => nodes.map(node => node.getAttribute('aria-label')?.split(': ')[1]));
  await expect(items).toHaveCount(3);
  const [first, second, third] = await contents();
  await items.first().press('Alt+ArrowDown');
  await expect.poll(contents).toEqual([second, first, third]);
  await items.last().getByRole('button', { name: /^Remove queued roll/ }).click();
  await expect(items).toHaveCount(2);
  await dialog.getByRole('button', { name: 'Clear', exact: true }).click();
  await expect(items).toHaveCount(0);
  await dialog.getByRole('button', { name: 'Done' }).click();
  await page.getByRole('button', { name: 'Undo', exact: true }).click();
  await button(page, 'Queue (2)').click();
  await expect.poll(contents).toEqual([second, first]);
  await dialog.getByRole('button', { name: 'Resume' }).click();
  await expect.poll(async () => (await requests(page)).map(item => item.prompt)).toEqual([second, first]);
  await expect(desk(page)).toHaveAttribute('data-source', 'draft');
  await expect(desk(page).getByRole('spinbutton')).toBeVisible();
});

test('Stop during a fill keeps every choice and allows explicit Resume', async ({ page }) => {
  await openDesk(page, '&aiFillDelay=1600&textModels=1');
  await queueLighting(page, ', {{ai-fill: describe the sky}}');
  await button(page, 'Queue (3)').click();
  await page.getByRole('button', { name: 'Resume' }).click();
  await button(page, 'Stop').click();
  await expect(button(page, 'Queue (3)')).toBeVisible();
  expect(await requests(page)).toEqual([]);
  await button(page, 'Queue (3)').click();
  await page.getByRole('button', { name: 'Resume' }).click();
  await expect.poll(async () => (await requests(page)).length).toBe(3);
  const sent = (await requests(page)).map(item => item.prompt);
  expect(new Set(sent).size).toBe(3);
  expect(sent.every(text => text.endsWith(', warm dusk light'))).toBe(true);
});

test('Use prompt copies the actual template and changing the raw text ends its provenance', async ({ page }) => {
  await openDesk(page);
  await button(page, 'Templates').click();
  await page.getByText('Editorial portrait', { exact: true }).click();
  await page.getByRole('button', { name: 'Use prompt', exact: true }).click();
  const word = desk(page).getByRole('spinbutton');
  await expect(word).toBeVisible();
  await word.press('ArrowDown');
  const visible = await desk(page).locator('[data-sentence]').textContent();
  await button(page, 'Generate').click();
  await expect.poll(async () => (await requests(page))[0]).toMatchObject({
    prompt: visible, provenance: { templateId: 'editorial' },
  });
  await expect(strip(page)).toHaveAttribute('data-rest', 'studio-generated-1-tile');
  await button(page, 'Edit prompt').click();
  await expect(prompt(page)).toHaveValue(/\{\{var::lighting\}\}/);
  await prompt(page).fill('Now in {{var::lighting}}');
  await prompt(page).press('ControlOrMeta+Enter');
  await expect.poll(async () => (await requests(page)).length).toBe(2);
  expect((await requests(page))[1]?.provenance).toBeUndefined();
});

test('a composing return never sends, and both Enhance entry points explain a missing writer', async ({ page }) => {
  await openDesk(page, '&noTextModels=1');
  await editDraft(page, 'The harbour');
  await prompt(page).dispatchEvent('keydown', { key: 'Enter', ctrlKey: true, isComposing: true });
  const note = page.getByRole('dialog', { name: 'Enhance needs a text model.' });
  await button(page, 'Enhance and generate').click();
  await expect(note).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(button(page, 'Enhance and generate')).toBeFocused();
  await prompt(page).press('ControlOrMeta+Shift+Enter');
  await expect(note).toBeVisible();
  await expect(note).toContainText('Ask your admin to connect a text model.');
  expect(await requests(page)).toEqual([]);
});

test('paste, desk drop and removal produce exactly the visible reference list', async ({ page }) => {
  await openDesk(page, '&writeDelay=150');
  await editDraft(page, 'A glass house');
  for (const [i, method] of (['paste', 'drop'] as const).entries()) {
    await prompt(page).evaluate((target, action) => {
      const transfer = new DataTransfer();
      const bytes = Uint8Array.from(atob('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVQIW2P4////fwAJ+wP+qf7hNQAAAABJRU5ErkJggg=='), c => c.charCodeAt(0));
      transfer.items.add(new File([bytes], 'still.png', { type: 'image/png' }));
      const event = new Event(action, { bubbles: true, cancelable: true });
      Object.defineProperty(event, action === 'paste' ? 'clipboardData' : 'dataTransfer', { value: transfer });
      target.dispatchEvent(event);
    }, method);
    await expect(button(page, 'References (' + String(i + 1) + ')')).toBeVisible();
    await expect(button(page, 'Generate')).toBeEnabled();
  }
  await button(page, 'References (2)').click();
  const dialog = page.getByRole('dialog', { name: 'References' });
  await dialog.getByRole('button', { name: 'Remove reference image 1' }).click();
  await expect(dialog.getByRole('img')).toHaveCount(1);
  await dialog.getByRole('button', { name: 'Done' }).click();
  await button(page, 'Generate').click();
  await expect.poll(async () => (await requests(page))[0]?.refImageIds).toEqual(['desk-upload-2']);
});

test('dropping on the empty frame makes that still the reference preview', async ({ page }) => {
  await openDesk(page);
  await step(page, 'ArrowRight', ':draft');
  const empty = strip(page).locator('[data-front] [data-empty-frame]');
  await expect(empty).toHaveText('New');
  await empty.evaluate(node => {
    const dataTransfer = new DataTransfer();
    dataTransfer.items.add(new File(['fixture'], 'still.png', { type: 'image/png' }));
    const event = new Event('drop', { bubbles: true, cancelable: true });
    Object.defineProperty(event, 'dataTransfer', { value: dataTransfer });
    node.dispatchEvent(event);
  });
  await expect(empty).toHaveText('Draft');
  await expect(empty.locator('img')).toBeVisible();
  await expect(button(page, 'References (1)')).toBeVisible();
});

test.describe('compact desk', () => {
  test.use({ hasTouch: true });
  for (const [width, height] of [[360, 640], [390, 844], [844, 390]] as const) {
    test('whole targets and keyboard return at ' + String(width), async ({ page }) => {
      await page.setViewportSize({ width, height });
      await openDesk(page);
      const settings = desk(page).getByRole('group', { name: 'Generation settings' });
      const tools = desk(page).locator('[data-desk-tools]');
      const complete = async () => {
        for (const line of [settings, tools]) {
          expect(await line.evaluate(element => element.scrollWidth - element.clientWidth)).toBeLessThanOrEqual(1);
          for (const action of await line.getByRole('button').all()) {
            await expect(action).toBeInViewport({ ratio: 1 });
            const rect = await action.boundingBox();
            expect(rect?.width).toBeGreaterThanOrEqual(44);
            expect(rect?.height).toBeGreaterThanOrEqual(44);
          }
        }
        await expect(button(page, 'Generate')).toBeInViewport({ ratio: 1 });
      };
      await complete();
      await button(page, 'Attach').tap();
      const references = page.getByRole('dialog', { name: 'References' });
      await references.getByRole('button', { name: 'Done' }).tap();
      await expect(references).toHaveCount(0);
      await editDraft(page, 'A low hill');
      await complete();
      const more = button(page, 'More tools');
      await more.tap();
      await expect(button(page, 'Enhance and generate')).toBeFocused();
      const clear = button(page, 'Clear composer');
      await expect(clear).toBeInViewport({ ratio: 1 });
      await clear.focus();
      await page.keyboard.press('Escape');
      await expect(more).toBeFocused();
      await expect(clear).toBeHidden();
      await expect(prompt(page)).toHaveValue('A low hill');
      expect(await requests(page)).toEqual([]);
    });
  }
});

test('a sweep on another picture waits for its own press during an earlier stream', async ({ page }) => {
  await page.addInitScript(() => { localStorage.setItem('atelier.ui', 'zoetrope'); });
  await page.goto('/e2e/studio/index.html?generate=1&generateDelay=35&handoffs=1&modalMotion=1&fork=words&refs=1');
  await expect(strip(page)).toHaveAttribute('data-rest', 'studio-tile-4-2');
  await queueLighting(page);
  await button(page, 'Queue (3)').click();
  await page.getByRole('button', { name: 'Resume' }).click();
  await expect(strip(page)).toHaveAttribute('data-rest', 'studio-generated-3-tile');
  for (const id of ['studio-generated-2-tile', 'studio-generated-1-tile', 'studio-tile-4-2']) {
    await step(page, 'ArrowLeft', id);
  }
  await expect(button(page, 'Stop')).toBeVisible();
  await desk(page).getByRole('spinbutton', { name: 'lighting' }).click();
  await page.getByRole('button', { name: 'Queue one of each (3)' }).click();
  await button(page, 'Queue (3)').click();
  const dialog = page.getByRole('dialog', { name: 'Roll queue' });
  await expect(dialog).toContainText('An editorial portrait in');
  await dialog.getByRole('button', { name: 'Done' }).click();
  await button(page, 'Stop').click();
  expect(await requests(page)).toHaveLength(3);
  await button(page, 'Queue (3)').click();
  await dialog.getByRole('button', { name: 'Resume' }).click();
  await expect.poll(async () => (await requests(page)).length).toBe(6);
  for (const request of (await requests(page)).slice(3)) {
    expect(request).toMatchObject({
      modelId: 'local-test-alpha', ratio: '4:5', count: 1, refImageIds: ['studio-ref-1', 'studio-ref-2'],
    });
    expect(request.prompt).toContain('An editorial portrait in ');
  }
});

test('the second word keeps its menu after the first one closes', async ({ page }) => {
  await page.setViewportSize({ width: 1000, height: 480 });
  await openDesk(page);
  await editDraft(page, '{{var::lighting}} and {{var::lighting}}');
  await button(page, 'Done').click();
  const words = desk(page).getByRole('spinbutton');
  const second = words.nth(1);
  await words.first().click();
  await expect(page.getByRole('dialog')).toBeVisible();
  await second.click();
  await expect(second).toHaveAttribute('aria-expanded', 'true');
  await page.evaluate(() => new Promise(resolve => setTimeout(resolve, 250)));
  await expect(page.getByRole('dialog')).toBeVisible();
  await expect(second).toHaveAttribute('aria-expanded', 'true');
});
