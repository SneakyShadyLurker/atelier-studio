import { expect, test, type Page } from '@playwright/test';
import { button, desk, editDraft, openDesk, prompt, requests, step, strip } from './deskPage';

const word = (page: Page) => desk(page).getByRole('spinbutton', { name: 'lighting' });

test('a locked picture requires unlocking a word before Roll can replace the draft', async ({ page }) => {
  await openDesk(page, '&fork=words');
  await editDraft(page, 'Keep this draft');
  await step(page, 'ArrowLeft', 'studio-tile-4-1');
  await expect(word(page)).toHaveAttribute('aria-valuetext', /, locked$/);
  await expect(button(page, 'Roll')).toHaveCount(0);
  await expect(desk(page)).toHaveAttribute('data-source', 'front');
  await button(page, 'Unlock all').click();
  await expect(word(page)).toHaveAttribute('aria-valuetext', /, unlocked$/);
  await expect(button(page, 'Roll')).toBeEnabled();
});

test('a wheel step from the draft leaves keyboard focus on the strip', async ({ page }) => {
  await openDesk(page);
  await editDraft(page, 'Continue here');
  await strip(page).locator('[data-front]').hover();
  await expect(prompt(page)).toBeFocused();
  await page.mouse.wheel(-100, 1);
  await expect(strip(page)).toHaveAttribute('data-rest', 'studio-tile-4-1');
  await expect(page.locator('[data-strip-target]')).toBeFocused();
  await page.keyboard.press('ArrowRight');
  await expect(strip(page)).toHaveAttribute('data-rest', 'studio-tile-4-2');
});

test('Animate keeps the motion editor when the parked image prompt has words', async ({ page }) => {
  await openDesk(page, '&video=1&fork=words');
  await button(page, 'Edit prompt').click();
  await expect(prompt(page)).toHaveValue(/\{\{var::lighting\}\}/);
  await page.locator('[data-strip-target]').press('Enter');
  await page.getByRole('dialog').getByRole('button', { name: 'Animate this image' }).click();
  const motion = desk(page).getByRole('textbox', { name: 'Motion prompt' });
  await expect(motion).toBeFocused();
  await motion.fill('Move slowly');
  await motion.press('Control+Enter');
  await expect.poll(async () => (await requests(page))[0]?.prompt).toBe('Move slowly');
  await expect(motion).toBeFocused();
  await page.keyboard.type(' now');
  await expect(motion).toHaveValue('Move slowly now');
  expect(await requests(page)).toHaveLength(1);
});

test('opening the Draft frame again returns to the mounted editor', async ({ page }) => {
  await openDesk(page);
  await editDraft(page, 'Awaiting more');
  await step(page, 'ArrowRight', ':draft');
  await page.locator('[data-strip-target]').press('Enter');
  await expect(prompt(page)).toBeFocused();
  await page.locator('[data-strip-target]').focus();
  await expect(page.locator('[data-strip-target]')).toBeFocused();
  await expect(prompt(page)).toBeVisible();
  await page.keyboard.press('Enter');
  await expect(prompt(page)).toBeFocused();
  await page.keyboard.type(' detail');
  await expect(prompt(page)).toHaveValue('Awaiting more detail');
});

for (const clear of [false, true]) {
  test('a missing reference after ' + (clear ? 'Clear' : 'review') + ' does not strand a queue', async ({ page }) => {
    await openDesk(page, '&fork=words&refs=1&missingRef=studio-ref-1');
    const notice = desk(page).getByText(/reference is no longer available/);
    await expect(notice).toBeVisible();
    await word(page).click();
    await page.getByRole('button', { name: 'Queue one of each (3)' }).click();
    await button(page, 'Edit prompt').click();
    await expect(notice).toBeVisible();
    if (clear) {
      await button(page, 'Clear composer').click();
      await expect(notice).toHaveCount(0);
    }
    await button(page, 'Queue (3)').click();
    const queue = page.getByRole('dialog', { name: 'Roll queue' });
    await expect(queue.getByRole('button', { name: 'Resume' })).toBeEnabled();
    await queue.getByRole('button', { name: 'Resume' }).click();
    await expect.poll(async () => (await requests(page)).length).toBe(3);
    for (const request of await requests(page)) expect(request.refImageIds ?? []).toEqual(clear ? [] : ['studio-ref-2']);
  });
}

for (const input of ['keyboard', 'menu', 'drag']) {
  test('two steps on a picture keep the same ' + input + ' interaction', async ({ page }) => {
    await openDesk(page, '&fork=words');
    const light = word(page);
    await expect(light).toHaveText('soft window light');
    if (input === 'keyboard') {
      await light.press('ArrowDown');
      await expect(light).toBeFocused();
      await page.keyboard.press('ArrowDown');
    } else if (input === 'menu') {
      await light.click();
      const next = page.getByRole('dialog').getByRole('button', { name: 'Next', exact: true });
      await next.click();
      await expect(next).toBeVisible();
      await next.click();
    } else {
      await light.hover();
      const rect = await light.boundingBox();
      if (!rect) throw new Error('Missing word');
      const x = rect.x + rect.width / 2;
      const y = rect.y + rect.height / 2;
      await page.mouse.move(x, y);
      await page.mouse.down();
      await page.mouse.move(x, y - 25, { steps: 4 });
      await expect(light).toHaveText('warm dusk light');
      await page.mouse.move(x, y - 50, { steps: 4 });
      await page.mouse.up();
    }
    await expect(light).toHaveText('overcast light');
    await expect(desk(page)).toHaveAttribute('data-source', 'draft');
  });
}

test('Resume sends only the queued words with the pictured settings and both references', async ({ page }) => {
  await openDesk(page, '&fork=words&refs=1');
  await editDraft(page, 'Held draft');
  await step(page, 'ArrowLeft', 'studio-tile-4-1');
  await word(page).click();
  await page.getByRole('button', { name: 'Queue one of each (3)' }).click();
  await button(page, 'Queue (3)').click();
  const queue = page.getByRole('dialog', { name: 'Roll queue' });
  await expect(queue).toContainText('Test Alpha, 4:5, 1 per prompt in Unsorted, 2 references');
  await queue.getByRole('button', { name: 'Resume' }).click();
  await expect.poll(async () => (await requests(page)).length).toBe(3);
  await expect(strip(page)).toHaveAttribute('data-rest', 'studio-generated-3-tile');
  for (const request of await requests(page)) {
    expect(request).toMatchObject({
      modelId: 'local-test-alpha', ratio: '4:5', count: 1, refImageIds: ['studio-ref-1', 'studio-ref-2'],
    });
    expect(request.prompt).toContain('An editorial portrait in ');
  }
});

test('a different word keeps the composition picked for the original picture', async ({ page }) => {
  await openDesk(page, '&settingsLine&fork=composition');
  await expect(button(page, 'Front and back')).toBeVisible();
  await word(page).press('ArrowDown');
  await expect(word(page)).toHaveText('warm dusk light');
  await expect(button(page, 'Front and back')).toBeVisible();
  await button(page, 'Generate').click();
  await expect.poll(async () => (await requests(page))[0]?.moss).toEqual({ mode: 'diptych' });
});

for (const menu of [false, true]) {
  test('a followed arrival keeps the ' + (menu ? 'word menu on New' : 'focused word on a picture'), async ({ page }) => {
    await openDesk(page, '&fork=words');
    if (menu) {
      await step(page, 'ArrowRight', ':draft');
      await editDraft(page, 'Sky in {{var::lighting}}');
      await button(page, 'Done').click();
    }
    const receipt = await page.evaluateHandle(() => {
      const original = window.fetch.bind(window);
      const state = { release: (): void => { throw new Error('No receipt to release'); } };
      window.fetch = Object.assign((...args: Parameters<typeof fetch>) => {
        const url = args[0] instanceof Request ? args[0].url : String(args[0]);
        const response = original(...args);
        if (!url.endsWith('/api/generate')) return response;
        return new Promise<Response>(resolve => { state.release = () => { resolve(response); }; });
      }, original);
      return state;
    });
    const light = word(page);
    await light.press('Control+Enter');
    await expect.poll(async () => (await requests(page)).length).toBe(1);
    if (menu) await light.press('Enter');
    const next = page.getByRole('dialog').getByRole('button', { name: 'Next', exact: true });
    if (menu) await expect(next).toBeVisible();
    else await expect(light).toBeFocused();
    const before = await light.innerText();
    await receipt.evaluate(state => { state.release(); });
    await expect(strip(page)).toHaveAttribute('data-rest', 'studio-generated-1-tile');
    if (menu) {
      await expect(next).toBeVisible();
      await next.click();
    } else {
      await expect(light).toBeFocused();
      await page.keyboard.press('ArrowDown');
    }
    await expect(light).not.toHaveText(before);
  });
}

test('Resume refuses a retired model on a picture and on its draft', async ({ page }) => {
  await openDesk(page, '&fork=words&retired=local-test-alpha');
  await word(page).click();
  await page.getByRole('button', { name: 'Queue one of each (3)' }).click();
  for (const source of ['front', 'draft']) {
    if (source === 'draft') await button(page, 'Edit prompt').click();
    await button(page, 'Queue (3)').click();
    const queue = page.getByRole('dialog', { name: 'Roll queue' });
    await expect(queue.getByRole('button', { name: 'Resume' })).toBeDisabled();
    await expect(queue).toContainText('Choose an available model.');
    await queue.getByRole('button', { name: 'Done' }).click();
  }
  expect(await requests(page)).toEqual([]);
});

test('checking the pictured host and selecting it again preserve ratio and count', async ({ page }) => {
  await openDesk(page, '&settingsLine&fork=offline');
  await button(page, 'Check again').click();
  await expect(button(page, 'Check again')).toHaveCount(0);
  await button(page, 'Model').click();
  await page.getByRole('option', { name: /Check connection/ }).click();
  await expect(desk(page)).toHaveAttribute('data-source', 'front');
  await button(page, 'Generate').click();
  await expect.poll(async () => (await requests(page))[0]).toMatchObject({
    modelId: 'preview-offline', count: 2, ratio: '4:5',
  });
});

test('a late probe cannot replace edits after leaving the picture for a draft on the same model', async ({ page }) => {
  await openDesk(page, '&settingsLine');
  await editDraft(page, 'Earlier');
  await button(page, 'Model').click();
  await page.getByRole('option', { name: /Test Alpha/ }).click();
  await step(page, 'ArrowLeft', 'studio-tile-4-1');
  const held = await page.evaluateHandle(() => {
    const original = window.fetch.bind(window);
    const state = { release: (): void => { throw new Error('No probe to release'); } };
    window.fetch = Object.assign(async (...args: Parameters<typeof fetch>) => {
      const response = await original(...args);
      const url = args[0] instanceof Request ? args[0].url : String(args[0]);
      if (url.includes('/probe')) {
        await new Promise<void>(resolve => { state.release = resolve; });
      }
      return response;
    }, original);
    return state;
  });
  await button(page, 'Model').click();
  await page.getByRole('option', { name: /Check connection/ }).click();
  await editDraft(page, 'This must survive');
  await held.evaluate(state => { state.release(); });
  await button(page, 'Model').click();
  await expect(page.getByRole('option', { name: /Check connection/ })).not.toContainText('Check again');
  await page.keyboard.press('Escape');
  await expect(prompt(page)).toHaveValue('This must survive');
  await expect(button(page, 'Model')).toContainText('Test Alpha');
});

test('Tell story follows the past clip, including its source and ratio', async ({ page }) => {
  await openDesk(page, '&fork=clip&video=1&textModels=1');
  await page.evaluate(() => {
    const original = window.fetch.bind(window);
    window.fetch = Object.assign((...args: Parameters<typeof fetch>) => {
      const url = args[0] instanceof Request ? args[0].url : String(args[0]);
      if (url.endsWith('/api/stories') && typeof args[1]?.body === 'string') {
        sessionStorage.setItem('planned', args[1].body);
        return Promise.resolve(new Response(null, { status: 503 }));
      }
      return original(...args);
    }, original);
  });
  await expect(desk(page).getByText('Checking references…')).toHaveCount(0);
  await button(page, 'Tell story').click();
  const dialog = page.getByRole('dialog', { name: 'Tell Story' });
  await expect(dialog.getByRole('textbox', { name: 'Source' })).toHaveValue('From this image');
  await dialog.getByRole('textbox', { name: 'Story outline' }).fill('The harbour wakes.');
  await dialog.getByRole('button', { name: 'Tell Story' }).click();
  await expect.poll(() => page.evaluate(() => JSON.parse(sessionStorage.getItem('planned') ?? 'null') as unknown))
    .toMatchObject({ ratio: '16:9', sourceUploadId: 'source-studio-pier' });
});

test('a carried reference can be removed without losing motion and a frame drop replaces only the still', async ({ page }) => {
  await openDesk(page, '&video=1&refs=1&refCount=1');
  await button(page, 'Edit prompt').click();
  await expect(button(page, 'References (1)')).toBeVisible();
  await page.locator('[data-strip-target]').press('Enter');
  await page.getByRole('dialog').getByRole('button', { name: 'Animate this image' }).click();
  const motion = desk(page).getByRole('textbox', { name: 'Motion prompt' });
  await motion.fill('Light sweeps the water');
  await button(page, 'Source still, selected').click();
  const source = page.getByRole('dialog', { name: 'Source still' });
  await source.getByRole('button', { name: 'Remove reference image 1' }).click();
  await source.getByRole('button', { name: 'Done' }).click();
  await expect(motion).toHaveValue('Light sweeps the water');
  await expect(button(page, 'Animate')).toBeEnabled();
  await strip(page).locator('[data-front] [data-empty-frame]').evaluate(node => {
    const dataTransfer = new DataTransfer();
    dataTransfer.items.add(new File(['fixture'], 'replace.png', { type: 'image/png' }));
    const event = new Event('drop', { bubbles: true, cancelable: true });
    Object.defineProperty(event, 'dataTransfer', { value: dataTransfer });
    node.dispatchEvent(event);
  });
  await expect(button(page, 'Source still, selected, Uploading source still')).toBeVisible();
  await button(page, 'Animate').click();
  await expect.poll(async () => (await requests(page))[0]).toMatchObject({
    prompt: 'Light sweeps the water', i2vSourceUploadId: 'desk-upload-1',
  });
  expect((await requests(page))[0]?.refImageIds).toBeUndefined();
});

test('Resume after a direct model replacement uses the chosen model on every queued word', async ({ page }) => {
  await openDesk(page, '&fork=words&retired=local-test-alpha');
  await word(page).click();
  await page.getByRole('button', { name: 'Queue one of each (3)' }).click();
  await button(page, 'Model').click();
  await page.getByRole('option', { name: /GPT Image/ }).click();
  await expect(desk(page)).not.toContainText('no longer available');
  await button(page, 'Queue (3)').click();
  const resume = page.getByRole('dialog', { name: 'Roll queue' }).getByRole('button', { name: 'Resume' });
  await expect(resume).toBeEnabled();
  await resume.click();
  await expect.poll(async () => (await requests(page)).map(r => r.modelId))
    .toEqual(Array<string>(3).fill('gpt-image-2.6-sunburst'));
});

test('Resume sends the pictured composition with each queued word', async ({ page }) => {
  await openDesk(page, '&settingsLine&fork=composition');
  await expect(button(page, 'Front and back')).toBeVisible();
  await word(page).click();
  await page.getByRole('button', { name: 'Queue one of each (3)' }).click();
  await button(page, 'Queue (3)').click();
  await page.getByRole('dialog', { name: 'Roll queue' }).getByRole('button', { name: 'Resume' }).click();
  await expect.poll(async () => (await requests(page)).length).toBe(3);
  for (const request of await requests(page)) expect(request.moss).toEqual({ mode: 'diptych' });
});

test('a gated library leaves writer directives literal on the desk', async ({ page }) => {
  await openDesk(page, '&libraryGated=1&aiFillDelay=25');
  const raw = 'A {{ai-fill: describe the sky}}';
  await editDraft(page, raw);
  await prompt(page).press('Control+Enter');
  await expect.poll(async () => (await requests(page)).map(r => r.prompt)).toEqual([raw]);
});

test('Reopen on a picture uses its visible image desk while a video draft is parked', async ({ page }) => {
  await openDesk(page, '&fork=words&video=1');
  await page.locator('[data-strip-target]').press('Enter');
  await page.getByRole('dialog').getByRole('button', { name: 'Animate this image' }).click();
  await desk(page).getByRole('textbox', { name: 'Motion prompt' }).fill('Quiet waves');
  await expect(strip(page)).toHaveAttribute('data-rest', ':draft');
  await step(page, 'ArrowLeft', 'studio-tile-4-2');
  await expect(button(page, 'Templates')).toBeVisible();
  await button(page, 'More actions').click();
  await page.getByRole('menuitem', { name: /Reopen in picker/ }).click();
  const roll = page.getByRole('region', { name: 'Rolled sentence' });
  await expect(roll).toBeVisible();
  await expect(roll).toContainText('11');
  await page.goBack();
  await expect(strip(page)).toHaveAttribute('data-rest', 'studio-tile-4-2');
  await button(page, 'Expand composer').click();
  await expect(desk(page).getByRole('textbox', { name: 'Motion prompt' })).toHaveValue('Quiet waves');
});

test('a story clip shows the motion script Animate sends and keeps the original story beat', async ({ page }) => {
  await openDesk(page, '&fork=clip&video=1&textModels=1');
  const sentence = desk(page).getByRole('group', { name: 'Prompt' });
  await expect(sentence).toHaveText('Turn to the water');
  const script = await sentence.innerText();
  await button(page, 'Show full prompt').click();
  const full = page.getByRole('dialog', { name: 'Full prompt' });
  await expect(full).toContainText('Modernist courtyard garden after the rain, textured stone and olive trees');
  await page.keyboard.press('Escape');
  await expect(full).toHaveCount(0);
  await button(page, 'Animate').click();
  await expect.poll(async () => (await requests(page))[0]).toMatchObject({
    i2vSourceUploadId: 'source-studio-pier', prompt: script,
  });
});

test('editing a story clip opens the pictured motion script', async ({ page }) => {
  await openDesk(page, '&fork=clip&video=1&textModels=1');
  await expect(desk(page).getByRole('group', { name: 'Prompt' })).toHaveText('Turn to the water');
  await button(page, 'Edit prompt').click();
  await expect(desk(page).getByRole('textbox', { name: 'Motion prompt' })).toHaveValue('Turn to the water');
});

test('a failed replacement stays on the draft when the previous clip is selected', async ({ page }) => {
  await openDesk(page, '&fork=clip&video=1&textModels=1');
  await button(page, 'Edit prompt').click();
  await button(page, 'Source still, selected').click();
  await page.evaluate(() => {
    const original = window.fetch.bind(window);
    window.fetch = Object.assign(async (...args: Parameters<typeof fetch>) => {
      const url = args[0] instanceof Request ? args[0].url : String(args[0]);
      if (url.endsWith('/uploads') && args[1]?.method === 'POST') return new Response(null, { status: 413 });
      return original(...args);
    }, original);
  });
  const dialog = page.getByRole('dialog', { name: 'Source still' });
  await dialog.getByLabel('Source still upload').setInputFiles({ name: 'replacement.png', mimeType: 'image/png', buffer: Buffer.from('fixture') });
  await dialog.getByRole('button', { name: 'Done' }).click();
  const failed = button(page, 'Source still, selected, Source still upload failed');
  await expect(failed).toBeVisible();
  await step(page, 'ArrowLeft', 'studio-tile-4-1');
  await expect(button(page, 'Source still, selected')).toBeVisible();
  await expect(button(page, 'Animate')).toBeEnabled();
  await step(page, 'ArrowRight', 'studio-tile-4-2');
  await expect(button(page, 'Source still, selected')).toBeVisible();
  await step(page, 'ArrowRight', ':draft');
  await expect(failed).toBeVisible();
});

async function replaceStill(page: Page) {
  await openDesk(page, '&video=1&writeDelay=40');
  await page.locator('[data-strip-target]').press('Enter');
  await page.getByRole('dialog').getByRole('button', { name: 'Animate this image' }).click();
  const motion = desk(page).getByRole('textbox', { name: 'Motion prompt' });
  await motion.fill('Light sweeps the water');
  await strip(page).locator('[data-front] [data-empty-frame]').evaluate(node => {
    const original = window.fetch.bind(window);
    const pending = new Promise<void>(resolve => { window.addEventListener('finish-still', () => { resolve(); }, { once: true }); });
    window.fetch = Object.assign(async (...args: Parameters<typeof fetch>) => {
      const url = args[0] instanceof Request ? args[0].url : String(args[0]);
      if (url.endsWith('/uploads') && args[1]?.method === 'POST') await pending;
      return original(...args);
    }, original);
    const dataTransfer = new DataTransfer();
    dataTransfer.items.add(new File(['fixture'], 'replace.png', { type: 'image/png' }));
    const event = new Event('drop', { bubbles: true, cancelable: true });
    Object.defineProperty(event, 'dataTransfer', { value: dataTransfer });
    node.dispatchEvent(event);
  });
  await expect(button(page, 'Source still, selected, Uploading source still')).toBeVisible();
  return motion;
}

test('Line up waits for the replacement still across a layout change', async ({ page }) => {
  await replaceStill(page);
  await page.getByRole('button', { name: 'Line up', exact: true }).click();
  await expect(page.getByTestId('canvas-scroller')).toBeVisible();
  await expect(button(page, 'Source still, selected, Uploading source still')).toBeVisible();
  await expect(button(page, 'Animate')).toBeDisabled();
  await desk(page).getByRole('textbox', { name: 'Motion prompt' }).press('Control+Enter');
  expect(await requests(page)).toEqual([]);
  await page.evaluate(() => window.dispatchEvent(new Event('finish-still')));
  await expect(button(page, 'Source still, selected')).toBeVisible();
  await button(page, 'Animate').click();
  await expect.poll(async () => (await requests(page))[0]?.i2vSourceUploadId).toBe('desk-upload-1');
  expect(await requests(page)).toHaveLength(1);
});

for (const action of ['edit', 'change model']) {
  test(action + ' on a picture waits for a source still and Undo keeps the finished upload', async ({ page }) => {
    const motion = await replaceStill(page);
    await step(page, 'ArrowLeft', 'studio-tile-4-2');
    if (action === 'edit') await button(page, 'Edit prompt').click();
    else {
      await button(page, 'Model').click();
      await page.getByRole('option', { name: /GPT Image/ }).click();
    }
    await expect(page.getByText('Wait for your source still to finish uploading.').and(page.locator('span:not(.srOnly *)'))).toBeVisible();
    await expect(desk(page)).toHaveAttribute('data-source', 'front');
    await page.evaluate(() => window.dispatchEvent(new Event('finish-still')));
    await step(page, 'ArrowRight', ':draft');
    await expect(button(page, 'Source still, selected')).toBeVisible();
    await step(page, 'ArrowLeft', 'studio-tile-4-2');
    await button(page, 'Edit prompt').click();
    await page.getByRole('button', { name: 'Undo' }).click();
    await expect(desk(page).getByRole('group', { name: 'Prompt' })).toHaveText('Light sweeps the water');
    await button(page, 'Edit prompt').click();
    await expect(motion).toHaveValue('Light sweeps the water');
    await button(page, 'Animate').click();
    await expect.poll(async () => (await requests(page))[0]?.i2vSourceUploadId).toBe('desk-upload-1');
  });
}
