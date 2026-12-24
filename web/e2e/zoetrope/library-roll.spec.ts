import { expect, test, type Page } from '@playwright/test';
import { button, desk, editDraft, openDesk, prompt, requests } from './deskPage';

const action = (page: Page, name: string) => page.getByRole('button', { name, exact: true });
const roll = (page: Page) => page.getByRole('region', { name: 'Rolled sentence' });
const words = (page: Page) => roll(page).getByRole('listitem');
const sentence = (page: Page) => roll(page).locator('[data-roll-preview]');

async function visit(page: Page) {
  await button(page, 'Templates').click();
  await page.getByText('Editorial portrait', { exact: true }).click();
  await expect(sentence(page)).toBeVisible();
}

for (const count of [3, 40]) {
  for (const width of [360, 1024, 1920]) {
    test('edit ' + String(count) + ' words at ' + String(width), async ({ page }) => {
      await page.setViewportSize({ width, height: width === 360 ? 740 : 1000 });
      await openDesk(page, '&rollWords=' + String(count));
      await visit(page);
      await expect(words(page)).toHaveCount(count);
      const rows = await words(page).evaluateAll(items => items.map(item => item.getBoundingClientRect().top));
      if (count === 40) expect(new Set(rows).size).toBe(40);
      if (count === 3 && width > 360) expect(new Set(rows).size).toBe(1);
      const last = words(page).last();
      const lock = last.getByRole('button', { name: /^Lock / });
      await lock.click();
      await expect(lock).toHaveAttribute('aria-pressed', 'true');
      const value = last.getByRole('button', { name: /^lighting/ });
      const kept = await value.innerText();
      await action(page, 'Roll again').click();
      await expect(value).toHaveText(kept);
      if (width === 360) await roll(page).getByRole('button', { name: 'More', exact: true }).click();
      await action(page, 'Lock seed').click();
      await expect(action(page, 'Roll again')).toBeDisabled();
      await action(page, 'Lock seed').click();
      const visible = await sentence(page).innerText();
      await action(page, 'Use prompt').click();
      await expect(desk(page)).toHaveAttribute('data-source', 'draft');
      await expect(desk(page).getByRole('spinbutton')).toHaveCount(count);
      await button(page, 'Generate').click();
      await expect.poll(async () => (await requests(page))[0]).toMatchObject({
        prompt: visible, provenance: { templateId: 'editorial' },
      });
      expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(width);
    });
  }
}

test('Save and use puts the edited roll and its saved identity on the desk', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await openDesk(page, '&rollWords=3');
  await visit(page);
  await page.getByRole('textbox', { name: 'Body', exact: true }).fill('Indigo sail in {{var::lighting}}');
  await expect(words(page)).toHaveCount(1);
  const seen = await sentence(page).innerText();
  expect(seen).toMatch(/^Indigo sail in .+/);
  await action(page, 'Save and use').click();
  await expect(desk(page)).toHaveAttribute('data-source', 'draft');
  await expect(desk(page).getByRole('spinbutton')).toHaveCount(1);
  await button(page, 'Generate').click();
  await expect.poll(async () => (await requests(page))[0]).toMatchObject({
    prompt: seen, provenance: { templateId: 'editorial' },
  });
});

test('a late Save and use cannot replace a newer desk draft', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await openDesk(page, '&rollWords=3&holdTemplateSave=1');
  await visit(page);
  await page.getByRole('textbox', { name: 'Body', exact: true }).fill('Indigo sail in {{var::lighting}}');
  await action(page, 'Save and use').click();
  await expect.poll(() => page.evaluate(() => document.documentElement.hasAttribute('data-save-held'))).toBe(true);
  await action(page, 'Atelier').click();
  await editDraft(page, 'A different study');
  await page.evaluate(() => window.dispatchEvent(new Event('studio:allow-save')));
  await expect(page.getByText('Saved. Your current prompt was kept.', { exact: true }).first()).toBeVisible();
  await expect(prompt(page)).toBeFocused();
  await expect(prompt(page)).toHaveValue('A different study');
  expect(await requests(page)).toEqual([]);
});

test('reopening keeps the seed and selected word while a different desk draft survives Cancel', async ({ page }) => {
  await openDesk(page, '&rollWords=3&reopen=editorial');
  await editDraft(page, 'Keep these words');
  await page.locator('[data-strip-target]').press('ArrowLeft');
  await button(page, 'More actions').click();
  await page.getByRole('menuitem', { name: /Reopen in picker/ }).click();
  await expect(roll(page)).toContainText('2921');
  await expect(words(page).first()).toContainText('warm dusk light');
  await expect(words(page).first().getByRole('button', { name: /^Lock / })).toHaveAttribute('aria-pressed', 'true');
  await action(page, 'Use prompt').press('Enter');
  await expect(action(page, 'Keep desk prompt')).toBeFocused();
  await page.keyboard.press('Escape');
  await expect(action(page, 'Use prompt')).toBeFocused();
  await action(page, 'Use prompt').click();
  await action(page, 'Replace').click();
  await expect(desk(page).getByRole('spinbutton')).toHaveCount(3);
  await action(page, 'Undo').click();
  await button(page, 'Edit prompt').click();
  await expect(prompt(page)).toHaveValue('Keep these words');
});

test('saving from the strip selects the newly created template', async ({ page }) => {
  await openDesk(page, '&rollWords=3');
  await button(page, 'More actions').click();
  await page.getByRole('menuitem', { name: 'Save to templates' }).click();
  const dialog = page.getByRole('dialog', { name: 'Save prompt as template' });
  const body = await dialog.locator('pre').innerText();
  await dialog.getByRole('textbox').fill('Warm stone');
  await dialog.getByRole('button', { name: 'Save template' }).click();
  await expect(roll(page)).toHaveAttribute('data-template-roll', 'template-2');
  await expect(sentence(page)).toHaveText(body);
  await expect(page.getByRole('button', { name: /Warm stone/ }).first()).toHaveAttribute('aria-pressed', 'true');
});

test('a missing template shows the historic text without selecting a substitute', async ({ page }) => {
  await openDesk(page, '&rollWords=3&reopen=missing');
  await button(page, 'More actions').click();
  await page.getByRole('menuitem', { name: /Reopen in picker/ }).click();
  await expect(page.locator('[data-library-choice]')).toContainText('Modernist courtyard garden');
  await expect(roll(page)).toHaveCount(0);
  await page.locator('[data-library-choice]').getByRole('button', { name: 'Back' }).click();
  await expect(desk(page)).toHaveAttribute('data-desk-batch', 'studio-batch-4');
});

test('scene and subject groups keep separate locks on the same list', async ({ page }) => {
  await page.setViewportSize({ width: 1920, height: 1000 });
  await openDesk(page, '&rollWords=3');
  await visit(page);
  const body = page.getByRole('textbox', { name: 'Body', exact: true });
  await expect(body).toHaveAccessibleDescription(/Tokens:.*var::name/);
  await body.fill('{{var::lighting@2}} beside {{var::lighting@1}} in {{var::lighting}}');
  const groups = roll(page).locator('details').filter({ has: page.getByRole('listitem') });
  await expect(groups.locator('summary')).toHaveText([/^Scene/, /^Subject 1/, /^Subject 2/]);
  const second = groups.last();
  await second.getByRole('button', { name: /^Lock / }).click();
  const locked = second.getByRole('button', { name: /^lighting/ });
  const value = await locked.innerText();
  await action(page, 'Roll again').click();
  await expect(locked).toHaveText(value);
  await expect(groups.locator('summary')).toHaveText([/1 word, 0 locked/, /1 word, 0 locked/, /1 word, 1 locked/]);
  await action(page, 'Save and use').click();
  await expect(desk(page).getByRole('spinbutton')).toHaveCount(3);
  expect(await requests(page)).toEqual([]);
});

test('stashing and a sweep add to the same queue and keep its existing entries', async ({ page }) => {
  await openDesk(page, '&rollWords=3');
  await visit(page);
  await action(page, 'Stash and roll').click();
  await expect(roll(page)).toContainText('1 queued');
  await words(page).first().getByRole('button', { name: /^Sweep / }).click();
  await action(page, 'Queue 3 prompts').click();
  await expect(roll(page)).toContainText('4 queued');
  expect(await requests(page)).toEqual([]);
});

for (const [width, openSaved] of [[1024, true], [1920, false]] as const) {
  test('the reopened roll and pending edits both survive at ' + String(width), async ({ page }) => {
    await page.setViewportSize({ width, height: 900 });
    await openDesk(page, '&rollWords=3&reopen=editorial');
    await visit(page);
    const workspace = page.getByRole('region', { name: 'Template workspace' });
    const body = page.getByRole('textbox', { name: 'Body', exact: true });
    const change = 'A study of blue glass';
    if (width === 1024) await workspace.getByRole('button', { name: 'Edit', exact: true }).click();
    await body.fill(change);
    if (width === 1024) await action(page, 'Rolled').click();
    await expect(sentence(page)).toHaveText(change);
    await expect(action(page, 'Save and use')).toBeVisible();

    await action(page, 'Atelier').click();
    await expect(desk(page)).toHaveAttribute('data-desk-batch', 'studio-batch-4');
    await button(page, 'More actions').click();
    await page.getByRole('menuitem', { name: /Reopen in picker/ }).click();
    const question = page.locator('[data-library-choice]');
    await expect(question).toContainText('unsaved edits to Editorial portrait');
    await expect(action(page, 'Open saved version')).toBeFocused();
    await expect(roll(page)).toHaveCount(0);
    await action(page, openSaved ? 'Open saved version' : 'Use my edits').press('Enter');
    await expect(question).toHaveCount(0);
    await expect(sentence(page)).toBeFocused();
    await expect(action(page, openSaved ? 'Saved' : 'Edited')).toHaveAttribute('aria-pressed', 'true');
    if (!openSaved) {
      await expect(sentence(page)).toHaveText(change);
      await action(page, 'Saved').click();
    }
    await expect(words(page)).toHaveCount(3);
    await expect(words(page).first()).toContainText('warm dusk light');
    await expect(action(page, 'Use prompt')).toBeVisible();
    await action(page, 'Edited').click();
    await expect(sentence(page)).toHaveText(change);
    if (width === 1024) await workspace.getByRole('button', { name: 'Edit', exact: true }).click();
    await expect(body).toHaveValue(change);
    expect(await requests(page)).toEqual([]);
  });
}

for (const width of [360, 1024, 1920]) {
  test('the simulated sentence stays separate from a saved roll at ' + String(width), async ({ page }) => {
    await page.addInitScript(() => {
      Object.defineProperty(navigator, 'clipboard', { configurable: true, value: {
        writeText: (value: string) => { sessionStorage.setItem('copied', value); return Promise.resolve(); },
      } });
    });
    await page.setViewportSize({ width, height: width === 360 ? 740 : 1000 });
    await openDesk(page, '&rollWords=3&aiFillDelay=900');
    await visit(page);
    const workspace = page.getByRole('region', { name: 'Template workspace' });
    const body = page.getByRole('textbox', { name: 'Body', exact: true });
    if (width < 1920) await workspace.getByRole('button', { name: 'Edit', exact: true }).click();
    const raw = 'A boat in {{ai-fill: describe the light}}';
    await body.fill(raw);
    if (width < 1920) await action(page, 'Rolled').click();
    const preview = sentence(page);
    const simulate = roll(page).getByRole('button', { name: 'Simulate', exact: true });
    const copy = roll(page).getByRole('button', { name: 'Copy', exact: true });
    await expect(preview).toHaveText('A boat in describe the light');
    await expect(copy).toHaveCount(0);
    const again = action(page, 'Roll again');
    for (const control of [again, simulate]) {
      await expect(control).toHaveAccessibleDescription(/Roll again and Simulate ask the writer to fill 1 blank/);
      await expect(control).toBeInViewport({ ratio: 1 });
    }
    await expect(simulate).toBeInViewport({ ratio: 1 });
    await expect(action(page, 'Save and use')).toBeInViewport({ ratio: 1 });
    await simulate.click();
    await expect(roll(page)).toContainText('Writing 1 blank');
    await expect(action(page, 'Roll again')).toBeDisabled();
    await expect(preview).toHaveText('A boat in warm dusk light');
    await expect(copy).toBeVisible();
    await expect(roll(page)).toContainText('The desk and queue keep the AI instructions.');
    await copy.click();
    expect(await page.evaluate(() => sessionStorage.getItem('copied'))).toBe('A boat in warm dusk light');
    await preview.press('ControlOrMeta+a');
    expect(await page.evaluate(() => getSelection()?.toString())).toBe('A boat in warm dusk light');
    await again.click();
    await expect(roll(page)).toContainText('Writing 1 blank');
    await expect(simulate).toBeDisabled();
    await expect(copy).toHaveCount(0);
    await expect(preview).toHaveText('A boat in warm dusk light');
    await expect(copy).toBeVisible();
    await action(page, 'Saved').click();
    await expect(words(page)).toHaveCount(3);
    await expect(preview).not.toContainText('A boat in');
    await action(page, 'Edited').click();
    if (width < 1920) await workspace.getByRole('button', { name: 'Edit', exact: true }).click();
    await expect(body).toHaveValue(raw);
    expect(await requests(page)).toEqual([]);
  });
}

test('the writer note returns to Simulate when the desk has no writer', async ({ page }) => {
  await page.setViewportSize({ width: 1024, height: 900 });
  await openDesk(page, '&rollWords=3&noTextModels=1');
  await visit(page);
  const workspace = page.getByRole('region', { name: 'Template workspace' });
  await workspace.getByRole('button', { name: 'Edit', exact: true }).click();
  await page.getByRole('textbox', { name: 'Body', exact: true }).fill('A {{ai-fill: subject}} in rain');
  await action(page, 'Rolled').click();
  await expect(roll(page)).toContainText('AI fills need a text model.');
  const simulate = roll(page).getByRole('button', { name: 'Simulate', exact: true });
  await simulate.click();
  const note = page.getByRole('dialog', { name: 'Simulate needs a text model.' });
  await expect(note).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(note).toHaveCount(0);
  await expect(simulate).toBeFocused();
  const again = action(page, 'Roll again');
  await again.click();
  const otherNote = page.getByRole('dialog', { name: 'Roll again needs a text model.' });
  await expect(otherNote).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(otherNote).toHaveCount(0);
  await expect(again).toBeFocused();
  await expect(sentence(page)).toHaveText('A subject in rain');
  expect(await requests(page)).toEqual([]);
});

for (const leave of ['Atelier', 'Back']) {
  test('a fresh Library visit keeps the current seed and scope after ' + leave, async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    await openDesk(page, '&rollWords=3');
    await visit(page);
    if (leave === 'Back') await page.goBack();
    else await action(page, 'Atelier').click();
    await action(page, 'Scope, Unsorted').click();
    await page.getByRole('menuitemradio', { name: 'Campaign studies 2' }).click();
    await button(page, 'Lock seed').click();
    const seed = (await button(page, 'Lock seed').innerText()).replace(/\D/g, '');
    expect(seed).toMatch(/^\d+$/);
    await action(page, 'Prompt Library').click();
    await expect(roll(page).getByRole('button', { name: 'Lock seed' })).toHaveAttribute('aria-pressed', 'true');
    await expect(roll(page)).toContainText(seed);
    await action(page, 'Use prompt').click();
    await action(page, 'Replace').click();
    await expect(action(page, 'Scope, Campaign studies')).toBeVisible();
    await expect(button(page, 'Lock seed')).toContainText(seed);
  });
}

for (const entry of ['Reopen', 'Templates', 'Prompt Library']) {
  test('Use prompt targets an image with parked motion through ' + entry, async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    await openDesk(page, '&fork=words&video=1&refs=1');
    await page.locator('[data-strip-target]').press('Enter');
    await page.getByRole('dialog').getByRole('button', { name: 'Animate this image' }).click();
    await desk(page).getByRole('textbox', { name: 'Motion prompt' }).fill('Quiet waves');
    if (entry === 'Prompt Library') await action(page, entry).click();
    else {
      await page.locator('[data-strip-target]').press('ArrowLeft');
      await expect(desk(page)).toHaveAttribute('data-source', 'front');
      if (entry === 'Reopen') {
        await button(page, 'More actions').click();
        await page.getByRole('menuitem', { name: /Reopen in picker/ }).click();
      } else await visit(page);
    }
    await expect(sentence(page)).toBeVisible();
    const shown = await sentence(page).innerText();
    await action(page, 'Use prompt').click();
    await expect(roll(page)).toContainText('Replace your video draft with an image prompt?');
    await expect(action(page, 'Replace')).toBeVisible();
    await action(page, 'Replace').click();
    await expect(desk(page)).toHaveAttribute('data-source', 'draft');
    await expect(desk(page).locator('[data-sentence]')).toHaveText(shown);
    expect(await requests(page)).toEqual([]);
    if (entry === 'Templates') {
      await page.getByRole('status').filter({ hasText: 'Prompt on the desk' }).getByRole('button', { name: 'Undo' }).click();
      await expect(button(page, 'Source still, selected')).toBeVisible();
      await button(page, 'Edit prompt').click();
      await expect(desk(page).getByRole('textbox', { name: 'Motion prompt' })).toHaveValue('Quiet waves');
      return;
    }
    await button(page, 'Generate').click();
    await expect.poll(async () => (await requests(page)).length).toBe(1);
    const [request] = await requests(page);
    expect(request?.prompt).toBe(shown);
    expect(request?.i2vSourceUploadId).toBeUndefined();
    if (entry === 'Reopen') expect(request).toMatchObject({
      modelId: 'local-test-alpha', ratio: '4:5', refImageIds: ['studio-ref-1', 'studio-ref-2'],
      provenance: { rollSeed: 11 },
    });
  });
}

test('an untouched roll survives a visit to another tab and Brainstorm', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await openDesk(page, '&rollWords=3');
  await visit(page);
  const before = await roll(page).innerText();
  await page.getByRole('tab', { name: /Variable lists/ }).click();
  await expect(roll(page)).toHaveCount(0);
  await page.getByRole('tab', { name: /Templates/ }).click();
  await expect(roll(page)).toHaveText(before, { useInnerText: true });
  await action(page, 'Brainstorm').click();
  await expect(roll(page)).toHaveCount(0);
  await page.locator('[data-brainstorm]').getByRole('button', { name: 'Back' }).click();
  await expect(roll(page)).toHaveText(before, { useInnerText: true });
});

test('Line up can reopen a roll with a clip parked', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await openDesk(page, '&reopen=editorial&video=1&rollWords=3');
  await page.locator('[data-strip-target]').press('Enter');
  await page.getByRole('dialog').getByRole('button', { name: 'Animate this image' }).click();
  await desk(page).getByRole('textbox', { name: 'Motion prompt' }).fill('Quiet waves');
  await action(page, 'Line up').click();
  await page.locator('section[data-batch-id="studio-batch-4"]').getByRole('button', { name: 'More actions' }).click();
  await page.getByRole('menuitem', { name: /Reopen in picker/ }).click();
  await expect(roll(page)).toContainText('2921');
  await action(page, 'Use prompt').click();
  await expect(roll(page)).toContainText('Replace your video draft with an image prompt?');
  await action(page, 'Keep desk prompt').click();
  expect(await requests(page)).toEqual([]);
});

test('a missing picture reference keeps the others and explains the omission before Use prompt', async ({ page }) => {
  await openDesk(page, '&fork=words&refs=1&missingRef=studio-ref-1');
  await visit(page);
  await expect(roll(page)).toContainText('1 reference was deleted. Use prompt copies the rest.');
  await action(page, 'Use prompt').click();
  await expect(page.getByText(/Prompt on the desk.*reference/)).toBeVisible();
  expect(await requests(page)).toEqual([]);
  await button(page, 'Generate').click();
  await expect.poll(async () => (await requests(page))[0]?.refImageIds).toEqual(['studio-ref-2']);
});

test('Brainstorm model choices leave the parked clip untouched', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await openDesk(page, '&video=1&textModels=1');
  await page.locator('[data-strip-target]').press('Enter');
  await page.getByRole('dialog').getByRole('button', { name: 'Animate this image' }).click();
  await desk(page).getByRole('textbox', { name: 'Motion prompt' }).fill('Quiet waves');
  await action(page, 'Prompt Library').click();
  await action(page, 'Brainstorm').click();
  const model = page.locator('[data-brainstorm]').getByRole('button', { name: /Model/ });
  await model.click();
  await page.getByRole('option', { name: /Test Alpha/ }).click();
  await expect(model).toContainText('Test Alpha');
  await action(page, 'Atelier').click();
  // From either the draft or the last picture, one step left opens a
  // picture. Resume the parked draft explicitly and verify both inputs.
  await page.locator('[data-strip-target]').press('ArrowLeft');
  await expect(desk(page)).toHaveAttribute('data-source', 'front');
  await button(page, 'Expand composer').click();
  await expect(desk(page)).toHaveAttribute('data-source', 'draft');
  await expect(button(page, 'Source still, selected')).toBeVisible();
  await expect(desk(page).getByRole('textbox', { name: 'Motion prompt' })).toHaveValue('Quiet waves');
  expect(await requests(page)).toEqual([]);
});

test('phone deletion leaves a working fallback and a reachable first template', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await openDesk(page, '&rollWords=3');
  await visit(page);
  for (const last of [false, true]) {
    await action(page, 'Edit').click();
    await action(page, 'More template actions').click();
    await page.getByRole('menuitem', { name: 'Delete template' }).click();
    await page.getByRole('dialog').getByRole('button', { name: 'Delete template' }).click();
    if (!last) {
      await action(page, 'Rolled').click();
      await expect(sentence(page)).toHaveText('A thoughtful architectural study at blue hour');
      await action(page, 'Use prompt').click();
      await expect(desk(page).locator('[data-sentence]')).toHaveText('A thoughtful architectural study at blue hour');
      await button(page, 'Templates').click();
      await page.getByText('Architecture study', { exact: true }).click();
    }
  }
  await action(page, 'New template').click();
  await expect(page.getByRole('textbox', { name: 'Template name' })).toBeFocused();
});

test('an offline picture keeps exact settings and references through Use prompt and recheck', async ({ page }) => {
  await openDesk(page, '&settingsLine&fork=offline&refs=1');
  await visit(page);
  await expect(roll(page)).toContainText('Check connection is offline');
  await action(page, 'Use prompt').click();
  await expect(button(page, 'Model')).toContainText('Check connection');
  await expect(button(page, 'Generate')).toBeDisabled();
  await button(page, 'Check again').click();
  await button(page, 'Generate').click();
  await expect.poll(async () => (await requests(page))[0]).toMatchObject({
    modelId: 'preview-offline', count: 2, ratio: '4:5', refImageIds: ['studio-ref-1', 'studio-ref-2'],
  });
});

test('a failed reference check can be retried in place before Use prompt', async ({ page }) => {
  await openDesk(page, '&refs=1');
  await page.evaluate(() => {
    const fetch = window.fetch.bind(window);
    let failed = false;
    window.fetch = Object.assign((...args: Parameters<typeof fetch>) => {
      const input = args[0];
      if (!failed && String(input instanceof Request ? input.url : input).includes('/uploads/studio-ref-')) {
        failed = true;
        return Promise.resolve(new Response(null, { status: 503 }));
      }
      return fetch(...args);
    }, fetch);
  });
  await visit(page);
  await expect(roll(page)).toContainText('Could not check references.');
  await expect(action(page, 'Use prompt')).toBeDisabled();
  await action(page, 'Check again').click();
  await action(page, 'Use prompt').click();
  await button(page, 'Generate').click();
  await expect.poll(async () => (await requests(page))[0]?.refImageIds).toEqual(['studio-ref-1', 'studio-ref-2']);
});

test('a hidden image lock does not bind the seed for Animate', async ({ page }) => {
  await openDesk(page, '&video=1');
  await button(page, 'Lock seed').click();
  const seed = Number((await button(page, 'Lock seed').innerText()).replace(/\D/g, ''));
  expect(seed).toBeGreaterThan(0);
  await page.locator('[data-strip-target]').press('Enter');
  await page.getByRole('dialog').getByRole('button', { name: 'Animate this image' }).click();
  await expect(button(page, 'Lock seed')).toHaveCount(0);
  await desk(page).getByRole('textbox', { name: 'Motion prompt' }).fill('Quiet waves');
  await button(page, 'Animate').click();
  await expect.poll(async () => (await requests(page))[0]?.modelId).toBe('studio-i2v');
  const [request] = await requests(page);
  expect(request?.seed).toEqual(expect.any(Number));
  expect(request?.seed).not.toBe(seed);
});

test('a released seed on the desk locks the new roll', async ({ page }) => {
  await openDesk(page, '&rollWords=3');
  await visit(page);
  await action(page, 'Use prompt').click();
  await button(page, 'Roll').click();
  await button(page, 'Lock seed').click();
  await button(page, 'Generate').click();
  await expect.poll(async () => (await requests(page)).length).toBe(1);
  const [request] = await requests(page);
  expect(request?.provenance?.rollSeed).toEqual(expect.any(Number));
  expect(request?.seed).toBe(request?.provenance?.rollSeed);
});

test('Use prompt carries the locked image seed across new word choices', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await openDesk(page, '&rollWords=3');
  await visit(page);
  await action(page, 'Lock seed').click();
  await expect(action(page, 'Lock seed')).toHaveAttribute('aria-pressed', 'true');
  const first = await sentence(page).innerText();
  await action(page, 'Use prompt').click();
  await expect(desk(page)).toHaveAttribute('data-source', 'draft');
  for (const n of [1, 2]) {
    await button(page, 'Generate').click();
    await expect.poll(async () => (await requests(page)).length).toBe(n);
  }
  const [a, b] = await requests(page);
  expect(a?.prompt).toBe(first);
  expect(a?.provenance?.rollSeed).toEqual(expect.any(Number));
  expect(b?.provenance?.rollSeed).not.toBe(a?.provenance?.rollSeed);
  expect(b?.prompt).not.toBe(first);
  expect([a?.seed, b?.seed]).toEqual([a?.provenance?.rollSeed, a?.provenance?.rollSeed]);
});

test('a sweep keeps the locked seed after release, and the next desk press draws another', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await openDesk(page, '&rollWords=3');
  await visit(page);
  await action(page, 'Lock seed').click();
  await words(page).first().getByRole('button', { name: /^Sweep / }).click();
  await action(page, 'Queue 3 prompts').click();
  await expect(roll(page)).toContainText('3 queued');
  await action(page, 'Use prompt').click();
  const lock = button(page, 'Lock seed');
  await expect(lock).toHaveAttribute('aria-pressed', 'true');
  const seed = Number((await lock.innerText()).replace(/\D/g, ''));
  expect(seed).toBeGreaterThanOrEqual(0);
  await lock.press('Space');
  await expect(lock).toBeFocused();
  await expect(lock).toHaveAttribute('aria-pressed', 'false');
  await button(page, 'Queue (3)').click();
  await action(page, 'Resume').click();
  await expect.poll(async () => (await requests(page)).map(r => r.seed)).toEqual([seed, seed, seed]);
  await button(page, 'Generate').click();
  await expect.poll(async () => (await requests(page)).length).toBe(4);
  expect((await requests(page))[3]?.seed).not.toBe(seed);
});

test('a lock on the desktop roll stays in hand at tablet and phone widths', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await openDesk(page, '&rollWords=3');
  await button(page, 'Templates').click();
  await expect(sentence(page)).toBeVisible();
  const lock = roll(page).getByRole('button', { name: 'Lock lighting 2 of 3' });
  await lock.press('Space');
  await expect(lock).toHaveAttribute('aria-pressed', 'true');
  const original = await sentence(page).innerText();
  for (const width of [1440, 1024, 360]) {
    await page.setViewportSize({ width, height: 740 });
    await expect(lock).toBeVisible();
    await expect(lock).toBeFocused();
    await expect(lock).toHaveAttribute('aria-pressed', 'true');
    await expect(sentence(page)).toHaveText(original);
  }
  await action(page, 'Back to templates').click();
  await expect(action(page, 'Editorial portrait')).toBeFocused();
});

test('the preview count and Copy have separate space at each library width', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await openDesk(page, '&rollWords=3');
  await visit(page);
  for (const width of [1440, 1024, 360]) {
    await page.setViewportSize({ width, height: 740 });
    const copy = roll(page).getByRole('button', { name: 'Copy', exact: true });
    await expect(copy).toBeVisible();
    const gap = await copy.evaluate(node => {
      const meter = node.parentElement;
      if (!meter) throw new Error('Missing character count');
      const range = document.createRange();
      range.selectNodeContents(meter);
      range.setEndBefore(node);
      const rect = range.getBoundingClientRect();
      const bounds = node.getBoundingClientRect();
      return { space: bounds.left - rect.right, aligned: rect.top >= bounds.top && rect.bottom <= bounds.bottom };
    });
    expect(gap.aligned).toBe(true);
    expect(gap.space).toBeGreaterThanOrEqual(12);
  }
});

test('template search checks saved names and bodies without changing edits or order', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await openDesk(page, '');
  await button(page, 'Templates').click();
  await expect(sentence(page)).toBeVisible();
  const field = page.getByRole('textbox', { name: 'Body', exact: true });
  await field.fill('Do not lose this edit');
  const search = page.getByRole('searchbox', { name: 'Search templates' });
  for (const [attribute, value] of Object.entries({ type: 'search', autocomplete: 'off', enterkeyhint: 'search', spellcheck: 'false' })) {
    await expect(search).toHaveAttribute(attribute, value);
  }
  const first = page.getByRole('button', { name: /^Editorial portrait/ });
  const second = action(page, 'Architecture study');
  await search.fill('  BLUE HOUR ');
  await expect(first).toHaveCount(0);
  await expect(second).toBeVisible();
  await expect(search).toBeFocused();
  await expect(field).toHaveValue('Do not lose this edit');
  await search.press('ArrowDown');
  await expect(second).toBeFocused();
  await second.press('Alt+ArrowUp');
  await expect(page.getByText('Clear search to reorder.', { exact: true })).toBeAttached();
  await search.fill('portrait');
  await expect(second).toHaveCount(0);
  await expect(first).toHaveAttribute('aria-pressed', 'true');
  await search.fill('lose this edit');
  await expect(page.getByText(/No templates match/)).toBeVisible();
  await action(page, 'Clear search').click();
  await expect(search).toBeFocused();
  await expect(search).toHaveValue('');
  await expect(first).toBeVisible();
  await expect(second).toBeVisible();
  await search.press('ArrowDown');
  await expect(first).toBeFocused();
  await expect(field).toHaveValue('Do not lose this edit');
});

test('phone template search returns to the chosen match', async ({ page }) => {
  await page.setViewportSize({ width: 360, height: 740 });
  await openDesk(page, '');
  await button(page, 'Templates').click();
  const search = page.getByRole('searchbox', { name: 'Search templates' });
  await search.fill('blue hour');
  await expect(action(page, 'Editorial portrait')).toHaveCount(0);
  const match = action(page, 'Architecture study');
  await match.click();
  await expect(sentence(page)).toContainText('blue hour');
  await action(page, 'Back to templates').click();
  await expect(match).toBeFocused();
  await expect(search).toHaveValue('blue hour');
  await search.press('Escape');
  await expect(search).toBeFocused();
  await expect(search).toHaveValue('');
  await expect(action(page, 'Editorial portrait')).toBeVisible();
});

test('landscape template search keeps the match reachable above a panned keyboard', async ({ page }) => {
  await page.setViewportSize({ width: 874, height: 402 });
  await openDesk(page);
  await button(page, 'Templates').click();
  const input = page.getByRole('searchbox', { name: 'Search templates' });
  // A real press must reach the field through the entering library view.
  await input.click();
  await input.fill('blue hour');
  await input.evaluate(() => {
    const vv = window.visualViewport;
    if (!vv) throw new Error('Missing visual viewport');
    Object.defineProperty(vv, 'height', { configurable: true, value: 200 });
    vv.dispatchEvent(new Event('resize'));
    window.setTimeout(() => {
      Object.defineProperty(vv, 'offsetTop', { configurable: true, value: 80 });
    }, 80);
  });
  const library = page.getByRole('region', { name: 'Prompt Library' });
  await expect.poll(() => library.evaluate(node => Math.round(node.getBoundingClientRect().bottom))).toBe(280);
  await expect(input).toBeFocused();
  const result = action(page, 'Architecture study');
  await result.scrollIntoViewIfNeeded();
  for (const control of [input, result]) {
    const box = await control.boundingBox();
    if (!box) throw new Error('Missing search control');
    expect(box.y).toBeGreaterThanOrEqual(80);
    expect(box.y + box.height).toBeLessThanOrEqual(280);
    expect(await control.evaluate(node => {
      const area = node.getBoundingClientRect();
      return node.contains(document.elementFromPoint(area.x + area.width / 2, area.y + area.height / 2));
    })).toBe(true);
  }
  await result.click();
  await expect(sentence(page)).toContainText('blue hour');
  await expect(input).toHaveValue('blue hour');
});

test('changing a rolled word hands the filter to the new dialog and restores the correct trigger', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await openDesk(page, '&rollWords=2');
  await visit(page);
  const first = roll(page).getByRole('button', { name: /^lighting 1 of 2, / });
  const second = roll(page).getByRole('button', { name: /^lighting 2 of 2, / });
  await first.click();
  const menu = page.locator('[role="dialog"][data-axis-menu]');
  await expect(menu.getByPlaceholder('Filter values...')).toBeFocused();
  await second.click();
  await expect(menu).toHaveCount(1);
  await expect(menu).toHaveAccessibleName('lighting 2 of 2');
  await expect(menu.getByPlaceholder('Filter values...')).toBeFocused();
  await page.keyboard.type('dusk');
  await expect(menu.getByRole('button', { name: 'overcast light' })).toHaveCount(0);
  await menu.getByRole('button', { name: 'warm dusk light' }).click();
  await expect(second).toBeFocused();
  await expect(second).toHaveText('warm dusk light');
  await expect(action(page, 'Lock lighting 2 of 2')).toHaveAttribute('aria-pressed', 'true');
  await expect(action(page, 'Lock lighting 1 of 2')).toHaveAttribute('aria-pressed', 'false');
  await expect(first).toHaveAttribute('aria-haspopup', 'dialog');
  await first.click();
  const search = page.getByRole('searchbox', { name: 'Search templates' });
  await search.click();
  await expect(menu).toHaveCount(0);
  await expect(search).toBeFocused();
  await page.setViewportSize({ width: 1440, height: 520 });
  await first.click();
  await expect(menu.getByPlaceholder('Filter values...')).toBeFocused();
  await page.keyboard.press('Escape');
  await expect(menu).toHaveCount(0);
  await expect(first).toBeFocused();
  await expect(action(page, 'Use prompt')).toBeVisible();
  expect(await requests(page)).toEqual([]);
});

test.describe('touch in the rolled sentence', () => {
  test.use({ hasTouch: true, isMobile: true, viewport: { width: 390, height: 844 } });

  test('a cancelled outside touch keeps the word filter until a completed tap', async ({ page }) => {
    await openDesk(page, '&rollWords=2');
    await visit(page);
    const trigger = roll(page).getByRole('button', { name: /^lighting 1 of 2, / });
    await trigger.tap();
    const menu = page.locator('[role="dialog"][data-axis-menu]');
    const filter = menu.getByPlaceholder('Filter values...');
    await expect(filter).toBeVisible();
    await expect(filter).not.toBeFocused();
    await filter.fill('dusk');
    const outside = sentence(page);
    const touch = { pointerId: 73, pointerType: 'touch', isPrimary: true, clientX: 96, clientY: 210, button: 0 };
    await outside.dispatchEvent('pointerdown', touch);
    await outside.dispatchEvent('pointermove', { ...touch, clientY: 184 });
    await outside.dispatchEvent('pointercancel', { ...touch, clientY: 162 });
    await expect(menu).not.toHaveAttribute('data-closing', 'true');
    await expect(filter).toHaveValue('dusk');
    await expect(menu.getByRole('button', { name: 'warm dusk light' })).toBeVisible();
    await outside.tap();
    await expect(menu).toHaveCount(0);
    await expect(roll(page)).toBeVisible();
    await expect(action(page, 'Lock lighting 1 of 2')).toHaveAttribute('aria-pressed', 'false');
    expect(await requests(page)).toEqual([]);
  });
});

test('dragging a filter selection outside the dialog keeps the typed word', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await openDesk(page, '&rollWords=2');
  await visit(page);
  const trigger = roll(page).getByRole('button', { name: /^lighting 1 of 2, / });
  await trigger.click();
  const menu = page.getByRole('dialog', { name: 'lighting 1 of 2' });
  const filter = menu.getByPlaceholder('Filter values...');
  await filter.fill('dusk');
  // The panel opens like a slot. Until then the page is still in reach there.
  await menu.evaluate(node => Promise.all(node.getAnimations().map(animation => animation.finished)).then(() => undefined));
  const box = await filter.boundingBox();
  const panel = await menu.boundingBox();
  if (!box || !panel) throw new Error('Missing filter or choices');
  const y = box.y + box.height / 2;
  await page.mouse.move(box.x + 54, y);
  await page.mouse.down();
  await page.mouse.move(panel.x - 12, y, { steps: 6 });
  await page.mouse.up();
  await expect(menu).not.toHaveAttribute('data-closing', 'true');
  await expect(filter).toHaveValue('dusk');
  await expect(filter).toBeFocused();
  await expect.poll(() => filter.evaluate((node: HTMLInputElement) =>
    node.value.slice(node.selectionStart ?? 0, node.selectionEnd ?? 0))).toBe('dusk');
  await page.keyboard.press('Escape');
  await expect(trigger).toBeFocused();
});

test('dismissing the choices on a plain label returns focus to the edited word', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await openDesk(page, '&rollWords=2');
  await visit(page);
  const trigger = roll(page).getByRole('button', { name: /^lighting 2 of 2, / });
  await trigger.click();
  const menu = page.getByRole('dialog', { name: 'lighting 2 of 2' });
  await expect(menu.getByPlaceholder('Filter values...')).toBeFocused();
  await roll(page).getByText('lighting 1 of 2', { exact: true }).click();
  await expect(menu).toHaveCount(0);
  await expect(trigger).toBeFocused();
});
