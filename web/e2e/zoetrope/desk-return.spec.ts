import { expect, test } from '@playwright/test';
import { button, desk, editDraft, openDesk, prompt, requests, step, strip } from './deskPage';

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

for (const stepped of [false, true]) {
  test('a late writer from Pinned keeps the active field ' + (stepped ? 'after stepping away' : 'while following'), async ({ page }) => {
    await openDesk(page, '&batches=4&textModels=1&aiFillDelay=20');
    await page.getByRole('button', { name: 'Scope, Unsorted' }).click();
    await page.getByRole('menuitemradio', { name: 'Pinned 1' }).click();
    await expect(strip(page)).toHaveAttribute('data-rest', 'studio-tile-1-2');
    const writer = await page.evaluateHandle(() => {
      const original = window.fetch.bind(window);
      const held = { pending: false, release: (): void => { throw new Error('No writer request'); } };
      window.fetch = Object.assign((...args: Parameters<typeof fetch>) => {
        const [input] = args;
        const url = input instanceof Request ? input.url : String(input);
        if (!url.includes('/api/prompts/ai-fill')) return original(...args);
        return new Promise<Response>(resolve => {
          held.pending = true;
          held.release = () => { resolve(original(...args)); };
        });
      }, original);
      return held;
    });
    await editDraft(page, 'The coast in {{ai-fill: weather}}');
    await prompt(page).press('Control+Enter');
    await expect.poll(() => writer.evaluate(state => state.pending)).toBe(true);
    if (stepped) {
      await step(page, 'ArrowLeft', 'studio-tile-1-1');
      await editDraft(page, 'Next sentence');
    } else {
      await button(page, 'Edit prompt').click();
      await expect(prompt(page)).toBeFocused();
      await prompt(page).fill('Next sentence');
    }
    const typing = await prompt(page).evaluateHandle(node => {
      const field = node as HTMLTextAreaElement;
      field.setSelectionRange(5, 13);
      const state = { field, blurred: false };
      field.addEventListener('blur', () => { state.blurred = true; });
      return state;
    });
    await writer.evaluate(state => { state.release(); });
    await expect.poll(async () => (await requests(page))[0]?.prompt).toBe('The coast in warm dusk light');
    expect((await requests(page))[0]?.collectionId).toBeUndefined();
    if (stepped) {
      await expect(page.getByRole('button', { name: 'Scope, Pinned' })).toBeVisible();
      await expect(strip(page)).toHaveAttribute('data-rest', 'studio-tile-1-1');
    } else {
      await expect(page.getByRole('button', { name: 'Scope, Unsorted' })).toBeVisible();
      await expect(strip(page)).toHaveAttribute('data-rest', 'studio-generated-1-tile');
    }
    await expect(page.locator('[data-stale]')).toHaveCount(0);
    expect(await typing.evaluate(({ field, blurred }) => ({
      focused: document.activeElement === field, blurred, start: field.selectionStart, end: field.selectionEnd,
    }))).toEqual({ focused: true, blurred: false, start: 5, end: 13 });
    await page.keyboard.type('picture');
    await expect(prompt(page)).toHaveValue('Next picture');
  });
}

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

test('a refused picture waits for its own Try again without losing the next sentence', async ({ page }) => {
  await openDesk(page);
  const attempts = await page.evaluateHandle(() => {
    const original = window.fetch.bind(window);
    const bodies: string[] = [];
    window.fetch = Object.assign((...args: Parameters<typeof fetch>) => {
      const [input, init] = args;
      const url = input instanceof Request ? input.url : String(input);
      if (url.endsWith('/api/generate') && typeof init?.body === 'string') {
        bodies.push(init.body);
        if (bodies.length === 1) return Promise.resolve(Response.json({ error: 'Refused' }, { status: 400 }));
      }
      return original(...args);
    }, original);
    return bodies;
  });
  await editDraft(page, words);
  await prompt(page).press('Control+Enter');
  await button(page, 'Queue (1)').click();
  const dialog = page.getByRole('dialog', { name: 'Roll queue' });
  await expect(dialog.getByText(/Not sent\. /)).toBeVisible();
  await expect(dialog.getByRole('button', { name: 'Resume' })).toBeDisabled();
  await dialog.getByRole('button', { name: 'Done' }).click();
  await button(page, 'Generate').click();
  await expect.poll(async () => (await requests(page)).length).toBe(1);
  const next = await desk(page).locator('[data-sentence]').textContent();
  await button(page, 'Queue (1)').click();
  await dialog.getByRole('button', { name: /^Try again/ }).press('Enter');
  await expect.poll(async () => (await requests(page)).length).toBe(2);
  const bodies = await attempts.jsonValue();
  expect(bodies).toHaveLength(3);
  expect(JSON.parse(bodies[2] ?? '')).toEqual(JSON.parse(bodies[0] ?? ''));
  await expect(desk(page).locator('[data-sentence]')).toHaveText(next ?? '');
  await expect(button(page, 'Queue (1)')).toHaveCount(0);
});

for (const [width, height] of [[360, 640], [844, 390]] as const) {
  test('phone history Retry keeps the entire hit area clear of the sentence at ' + String(width), async ({ page }) => {
    await page.setViewportSize({ width, height });
    await page.addInitScript(() => { localStorage.setItem('atelier.ui', 'zoetrope'); });
    await page.goto('/e2e/studio/index.html?historyError=1&generate=1&handoffs=1');
    const retry = page.getByRole('button', { name: 'Retry', exact: true });
    await expect(retry).toBeVisible();
    expect(await retry.evaluate(node => {
      const box = node.getBoundingClientRect();
      return box.height >= 44 && [2, box.height / 2, box.height - 2].every(y =>
        node.contains(document.elementFromPoint(box.left + box.width / 2, box.top + y)));
    })).toBe(true);
  });
}
