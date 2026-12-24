import { expect, test } from '@playwright/test';
import { batches } from '../studio/fixture';
import { button, desk, editDraft, openDesk, prompt, requests, step, strip } from './deskPage';

const original = batches[3];
if (!original) throw new Error('Missing fixture batch');

test('editing a picture copies its prompt, preserves the earlier draft and offers Undo', async ({ page }) => {
  await openDesk(page);
  await editDraft(page, 'My own desk');
  await step(page, 'ArrowLeft', 'studio-tile-4-1');
  await expect(desk(page)).toHaveAttribute('data-source', 'front');
  await expect(desk(page).locator('[data-sentence]')).toHaveText(original.prompt);
  await button(page, 'Edit prompt').click();
  await expect(prompt(page)).toBeFocused();
  await expect(prompt(page)).toHaveValue(original.prompt);
  await prompt(page).fill('Another take');
  await page.getByRole('button', { name: 'Undo', exact: true }).click();
  await expect(desk(page)).toHaveAttribute('data-source', 'draft');
  await expect(desk(page).locator('[data-sentence]')).toHaveText('My own desk');
  await step(page, 'ArrowRight', 'studio-tile-4-2');
  await expect(desk(page).locator('[data-sentence]')).toHaveText(original.prompt);
  await button(page, 'Expand composer').click();
  await expect(prompt(page)).toHaveValue('My own desk');
  expect(await requests(page)).toEqual([]);
});

test('Generate freezes the batch and settings on pointerdown through a different front and an arrival', async ({ page }) => {
  await openDesk(page, '&batches=4');
  await step(page, 'ArrowLeft', 'studio-tile-4-1');
  const generate = button(page, 'Generate');
  await expect(generate).toBeEnabled();
  await generate.hover();
  await page.mouse.down();
  await page.evaluate(() => { window.__studioMotion?.insert('incoming'); });
  await expect(strip(page).locator('[data-tile="incoming-tile"]')).toHaveCount(1);
  await step(page, 'ArrowLeft', 'studio-extra-tile-4-2');
  await expect(desk(page)).toHaveAttribute('data-desk-batch', 'studio-extra-4');
  await expect(desk(page).locator('[data-sentence]')).not.toHaveText(original.prompt);
  await page.mouse.up();
  await expect.poll(() => requests(page)).toEqual([
    expect.objectContaining({ prompt: original.prompt, modelId: original.modelId, ratio: original.ratio, count: 1 }),
  ]);
  await expect(strip(page)).toHaveAttribute('data-rest', 'studio-generated-1-tile');
  await expect(desk(page)).toHaveAttribute('data-source', 'draft');
  await expect(desk(page).locator('[data-sentence]')).toHaveText(original.prompt);
});

test('the per-tab draft restores its raw tokens, chosen words, and displayed text', async ({ page }) => {
  // The standalone studio deliberately omits the session bootstrap,
  // including draft persistence. Exercise the same entry point as a real reload.
  await page.addInitScript(() => { localStorage.setItem('atelier.ui', 'zoetrope'); });
  await page.goto('/e2e/studio/session.html');
  await expect(strip(page)).toHaveAttribute('data-rest', 'studio-tile-4-2');
  await expect(desk(page)).toHaveAttribute('data-desk-batch', 'studio-batch-4');
  const raw = 'A room in {{var::lighting}}, then {{ai-fill: describe the stairs}}';
  await editDraft(page, raw);
  await button(page, 'Done').click();
  const word = desk(page).getByRole('spinbutton');
  await expect(word).toBeVisible();
  await word.press('ArrowDown');
  await expect(word).toHaveAttribute('aria-valuetext', /, locked$/);
  const shown = await desk(page).locator('[data-sentence]').textContent();
  expect(shown).toContain('describe the stairs');
  expect(shown).not.toContain('{{ai-fill:');
  await page.reload();
  await expect(strip(page)).toHaveAttribute('data-rest', 'studio-tile-4-2');
  await button(page, 'Expand composer').click();
  await expect(prompt(page)).toHaveValue(raw);
  await button(page, 'Done').click();
  await expect(word).toHaveAttribute('aria-valuetext', /, locked$/);
  await expect(desk(page).locator('[data-sentence]')).toHaveText(shown ?? '');
});

test('a verified historical reference can be detached without deleting the original upload', async ({ page }) => {
  await openDesk(page, '&refs=1');
  await button(page, 'References (2)').click();
  const dialog = page.getByRole('dialog', { name: 'References' });
  await dialog.getByRole('button', { name: 'Remove reference image 1' }).click();
  await expect(dialog.getByRole('img')).toHaveCount(1);
  await dialog.getByRole('button', { name: 'Done' }).click();
  await button(page, 'Generate').click();
  await expect.poll(async () => (await requests(page))[0]?.refImageIds).toEqual(['studio-ref-2']);
  await expect(strip(page)).toHaveAttribute('data-rest', 'studio-generated-1-tile');
  await step(page, 'ArrowLeft', 'studio-tile-4-2');
  await expect(button(page, 'References (2)')).toBeVisible();
});

test('a deleted reference needs review before submitting a fork', async ({ page }) => {
  await openDesk(page, '&refs=1&missingRef=studio-ref-1');
  await expect(desk(page).getByText(/reference is no longer available/)).toBeVisible();
  await button(page, 'Generate').click();
  await expect(desk(page)).toHaveAttribute('data-source', 'draft');
  await expect(desk(page).getByText(/reference is no longer available/)).toBeVisible();
  expect(await requests(page)).toEqual([]);
  await button(page, 'Generate').click();
  await expect.poll(async () => (await requests(page))[0]?.refImageIds).toEqual(['studio-ref-2']);
});

test('a retired model never silently sends a fallback', async ({ page }) => {
  await openDesk(page, '&retired=' + original.modelId);
  await expect(desk(page).getByText('Choose an available model.')).toBeVisible();
  await expect(button(page, 'Generate')).toBeDisabled();
  await button(page, 'Edit prompt').click();
  await expect(prompt(page)).toHaveValue(original.prompt);
  await expect(button(page, 'Generate')).toBeDisabled();
  await prompt(page).press('Control+Enter');
  expect(await requests(page)).toEqual([]);
});

test('ten rapid presses send the painted sentence at each pointerdown and leave the next roll on the desk', async ({ page }) => {
  await openDesk(page, '&generateCap=12');
  await editDraft(page, Array<string>(5).fill('{{var::lighting}}').join(', '));
  await button(page, 'Done').click();
  const go = button(page, 'Generate');
  await expect(desk(page).getByRole('spinbutton')).toHaveCount(5);
  const presses = await go.evaluateHandle(node => {
    const painted: string[] = [];
    node.addEventListener('pointerdown', () => {
      const shown = document.querySelector('[data-desk] [data-sentence]')?.textContent;
      if (shown) painted.push(shown);
    });
    return painted;
  });
  const box = await go.boundingBox();
  if (!box) throw new Error('Missing Generate button');
  for (let i = 0; i < 10; i++) await page.mouse.click(box.x + box.width / 2, box.y + box.height / 2);
  const painted = await presses.jsonValue();
  expect(painted).toHaveLength(10);
  expect(new Set(painted).size).toBe(10);
  await expect.poll(async () => (await requests(page)).map(r => r.prompt)).toEqual(painted);
  await expect(strip(page)).toHaveAttribute('data-rest', 'studio-generated-10-tile');
  await expect(desk(page)).toHaveAttribute('data-source', 'draft');
  await expect(desk(page).locator('[data-sentence]')).not.toHaveText(painted[9] ?? '');
});

test('Generate clears search while keeping the next draft and all of the new picture actions', async ({ page }) => {
  await openDesk(page, '&batches=4');
  await page.getByRole('button', { name: 'Search prompts' }).click();
  await page.getByRole('searchbox').fill('courtyard');
  await expect(strip(page).locator('[data-tile="studio-extra-tile-4-2"]')).toHaveCount(0);
  await editDraft(page, 'A room in {{var::lighting}}');
  await button(page, 'Done').click();
  const shown = desk(page).locator('[data-sentence]');
  const current = await shown.textContent();
  await button(page, 'Generate').click();
  await expect(strip(page)).toHaveAttribute('data-rest', 'studio-generated-1-tile');
  await expect(desk(page)).toHaveAttribute('data-source', 'draft');
  await expect(shown).not.toHaveText(current ?? '');
  await expect(desk(page).getByRole('spinbutton')).toBeVisible();
  expect((await requests(page))[0]?.prompt).toBe(current);
  for (const [width, height] of [[1440, 900], [360, 640]] as const) {
    await page.setViewportSize({ width, height });
    const actions = desk(page).getByRole('group', { name: 'Batch actions' }).getByRole('button');
    await expect(actions).toHaveCount(6);
    for (const action of await actions.all()) {
      await expect(action).toBeInViewport({ ratio: 1 });
      const rect = await action.boundingBox();
      expect(rect?.width).toBeGreaterThanOrEqual(44);
      expect(rect?.height).toBeGreaterThanOrEqual(44);
    }
  }
});

test('Generate keeps a selection in the middle of the draft across a scope and search change', async ({ page }) => {
  await openDesk(page, '&batches=4');
  await page.getByRole('button', { name: 'Scope, Unsorted' }).click();
  await page.getByRole('menuitemradio', { name: 'Pinned 1' }).click();
  await expect(strip(page)).toHaveAttribute('data-rest', 'studio-tile-1-2');
  await page.getByRole('button', { name: 'Search prompts' }).click();
  await page.getByRole('searchbox').fill('coastal');
  await expect(page).toHaveURL(/q=coastal/);
  await editDraft(page, 'Sea mist at dusk');
  const field = prompt(page);
  await field.evaluate(node => {
    if (!(node instanceof HTMLTextAreaElement)) throw new Error('Expected the draft field');
    node.setSelectionRange(4, 8, 'backward');
  });
  await page.keyboard.press('Control+Enter');
  await expect(strip(page)).toHaveAttribute('data-rest', 'studio-generated-1-tile');
  await expect(field).toBeFocused();
  expect(await field.evaluate(node => node instanceof HTMLTextAreaElement &&
    [node.selectionStart, node.selectionEnd, node.selectionDirection])).toEqual([4, 8, 'backward']);
  await page.keyboard.type('foam');
  await expect(field).toHaveValue('Sea foam at dusk');
  expect((await requests(page)).map(r => r.prompt)).toEqual(['Sea mist at dusk']);
  await expect(page).not.toHaveURL(/q=/);
});

test('Enhance freezes the pictured sentence across a move and an arrival', async ({ page }) => {
  await openDesk(page, '&batches=4&textModels=1');
  await page.evaluate(() => {
    const originalFetch = window.fetch.bind(window);
    window.fetch = Object.assign((...args: Parameters<typeof fetch>) => {
      const url = args[0] instanceof Request ? args[0].url : String(args[0]);
      if (url.endsWith('/enhance-prompt') && typeof args[1]?.body === 'string') {
        const { prompt } = JSON.parse(args[1].body) as { prompt: string };
        const data = JSON.stringify({ text: 'Paint ' + prompt });
        return Promise.resolve(new Response('event: delta\ndata: ' + data + '\n\nevent: done\ndata: {}\n\n',
          { headers: { 'Content-Type': 'text/event-stream' } }));
      }
      return originalFetch(...args);
    }, originalFetch);
  });
  await step(page, 'ArrowLeft', 'studio-tile-4-1');
  const enhance = button(page, 'Enhance and generate');
  await enhance.hover();
  await page.mouse.down();
  await page.evaluate(() => { window.__studioMotion?.insert('incoming'); });
  await expect(strip(page).locator('[data-tile="incoming-tile"]')).toHaveCount(1);
  await step(page, 'ArrowLeft', 'studio-extra-tile-4-2');
  await expect(desk(page)).toHaveAttribute('data-desk-batch', 'studio-extra-4');
  await expect(desk(page).locator('[data-sentence]')).not.toHaveText(original.prompt);
  await page.mouse.up();
  await expect.poll(() => requests(page)).toEqual([
    expect.objectContaining({ prompt: 'Paint ' + original.prompt, modelId: original.modelId, ratio: original.ratio, count: 1 }),
  ]);
});
