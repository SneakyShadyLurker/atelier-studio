import { expect, test, type Locator, type Page } from '@playwright/test';
import { button, desk, editDraft, openDesk, prompt, requests, strip } from './deskPage';

test.use({ hasTouch: true });

for (const [width, height] of [[360, 640], [390, 844], [768, 1024], [1024, 768], [667, 375], [720, 395], [844, 390], [1440, 620], [1920, 1080]] as const) {
  test('the frame, desk and primary controls fit ' + String(width) + ' by ' + String(height), async ({ page }) => {
    await page.setViewportSize({ width, height });
    await openDesk(page);
    const picture = strip(page).locator('[data-front]');
    await expect(picture).toBeInViewport({ ratio: 0.99 });
    await expect(button(page, 'Generate')).toBeInViewport({ ratio: 0.99 });
    const dimensions = await page.evaluate(() => {
      const area = (selector: string) => {
        const node = document.querySelector(selector);
        if (!node) throw new Error(selector);
        const { left, right, top, bottom } = node.getBoundingClientRect();
        return { left, right, top, bottom };
      };
      return { bar: area('[data-zoetrope-bar]'), strip: area('[data-strip]'), desk: area('[data-desk]'),
        width: document.documentElement.scrollWidth };
    });
    expect(dimensions.width).toBeLessThanOrEqual(width);
    expect(dimensions.bar.bottom).toBeLessThanOrEqual(dimensions.strip.top + 1);
    expect(dimensions.desk.bottom).toBeLessThanOrEqual(height + 1);
    if (height < 510 && width >= 640) expect(dimensions.strip.right).toBeLessThanOrEqual(dimensions.desk.left + 1);
    // Wide windows stand the slab left of the hall.
    else if (width >= 1024 && height >= 620) expect(dimensions.strip.left).toBeGreaterThanOrEqual(dimensions.desk.right - 1);
    else expect(dimensions.strip.bottom).toBeLessThanOrEqual(dimensions.desk.top + 1);
    if (width < 768) {
      await expect(page.getByRole('button', { name: 'Open menu' })).toBeVisible();
      await expect(page.getByRole('button', { name: 'Search prompts' })).toBeVisible();
    }
    const small = await page.locator('[data-zoetrope-bar] button, [data-desk] button').evaluateAll(nodes =>
      nodes.filter(node => {
        const { width, height } = node.getBoundingClientRect();
        return width > 0 && height > 0 && (width < 43.99 || height < 43.99);
      }).map(node => node.getAttribute('aria-label') ?? node.textContent));
    expect(small).toEqual([]);
    await editDraft(page, 'Wildflowers by the lake');
    await expect(prompt(page)).toBeInViewport({ ratio: 0.99 });
    await expect(button(page, 'Generate')).toBeInViewport({ ratio: 0.99 });
  });
}

async function pan(page: Page, height: number, offset: number) {
  await page.evaluate(({ height, offset }) => {
    const vv = window.visualViewport;
    if (!vv) throw new Error('Missing visual viewport');
    Object.defineProperty(window, 'innerHeight', { configurable: true, value: height });
    Object.defineProperty(vv, 'height', { configurable: true, value: height });
    vv.dispatchEvent(new Event('resize'));
    window.setTimeout(() => {
      Object.defineProperty(vv, 'offsetTop', { configurable: true, value: offset });
    }, 80);
  }, { height, offset });
}

for (const [width, height, visible, offset] of [[390, 844, 380, 210], [360, 640, 240, 120], [844, 390, 182, 64]] as const) {
  test('the field, selection and Generate follow a late keyboard pan over ' + String(visible) + ' px', async ({ page }) => {
    await page.setViewportSize({ width, height });
    await openDesk(page);
    await editDraft(page, 'Blue cliffs');
    await prompt(page).evaluate((field: HTMLTextAreaElement) => { field.setSelectionRange(2, 4); });
    await pan(page, visible, offset);
    await expect.poll(() => desk(page).evaluate(node => Math.round(node.getBoundingClientRect().bottom))).toBe(visible + offset);
    await expect(prompt(page)).toBeFocused();
    expect(await prompt(page).evaluate((field: HTMLTextAreaElement) => [field.selectionStart, field.selectionEnd])).toEqual([2, 4]);
    for (const control of [prompt(page), button(page, 'Generate')]) {
      const box = await control.boundingBox();
      if (!box) throw new Error('Missing desk control');
      expect(box.y).toBeGreaterThanOrEqual(offset);
      expect(box.y + box.height).toBeLessThanOrEqual(visible + offset + 1);
    }
    await button(page, 'Generate').tap();
    await expect.poll(async () => (await requests(page))[0]?.prompt).toBe('Blue cliffs');
  });
}

test('an edge swipe leaves the strip alone and an edge tap steps', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await openDesk(page);
  const stage = strip(page);
  const events = { pointerId: 13, pointerType: 'touch', isPrimary: true, clientY: 165, button: 0 };
  await stage.dispatchEvent('pointerdown', { ...events, clientX: 9 });
  await stage.dispatchEvent('pointermove', { ...events, clientX: 110 });
  await stage.dispatchEvent('pointerup', { ...events, clientX: 252 });
  await expect(stage).toHaveAttribute('data-rest', 'studio-tile-4-2');
  await page.touchscreen.tap(9, 165);
  await expect(stage).toHaveAttribute('data-rest', 'studio-tile-4-1');
});

for (const promptKind of ['caption', 'long']) {
  test('the desk uses only whole lines for a ' + promptKind + ' prompt after rotation', async ({ page }) => {
    await openDesk(page, '&desk=' + promptKind);
    await page.evaluate(() => document.fonts.ready.then(() => undefined));
    const sentence = desk(page).locator('[data-sentence]');
    for (const [width, height] of [[1024, 768], [360, 640], [390, 844], [667, 375], [720, 395], [844, 390], [1440, 900]] as const) {
      await page.setViewportSize({ width, height });
      await expect(button(page, 'Show full prompt')).toBeVisible();
      const measure = () => sentence.evaluate(slot => {
        const rendered = slot.querySelector(':scope > div > span');
        if (!rendered) throw new Error('Missing prompt');
        return { slot: slot.clientHeight, lines: rendered.clientHeight };
      });
      // The type is fitted when the new size has been laid out.
      await expect.poll(async () => {
        const { slot, lines } = await measure();
        return lines > 0 && lines <= slot;
      }, String(width) + ' by ' + String(height)).toBe(true);
      const bounds = await measure();
      if (width < 768 && height < 560) {
        expect(bounds.slot).toBeGreaterThanOrEqual(44);
        await expect(sentence).toBeInViewport({ ratio: 0.99 });
        await expect(button(page, 'Generate')).toBeInViewport({ ratio: 0.99 });
        const exposed = await button(page, 'Generate').evaluate(node => {
          const box = node.getBoundingClientRect();
          return [0.2, 0.5, 0.8].every(x => [0.2, 0.5, 0.8].every(y =>
            node.contains(document.elementFromPoint(box.left + x * box.width, box.top + y * box.height))));
        });
        expect(exposed).toBe(true);
      }
    }
  });
}

test('the settings menu stays above a panned keyboard and releases its inset', async ({ page }) => {
  await page.setViewportSize({ width: 402, height: 874 });
  await openDesk(page);
  await editDraft(page, 'The coast');
  await pan(page, 398, 240);
  await expect.poll(() => desk(page).evaluate(node => Math.round(node.getBoundingClientRect().bottom))).toBe(638);
  await button(page, 'Model').tap();
  const menu = page.getByRole('listbox', { name: 'Model' });
  await expect.poll(() => menu.evaluate(el => Math.round(el.getBoundingClientRect().bottom))).toBe(638);
  await menu.getByRole('option').last().scrollIntoViewIfNeeded();
  const box = await menu.getByRole('option').last().boundingBox();
  if (!box) throw new Error('Missing final model');
  expect(box.y).toBeGreaterThanOrEqual(240);
  expect(box.y + box.height).toBeLessThanOrEqual(638);
  await page.keyboard.press('Escape');
  await expect(menu).toHaveCount(0);
  await expect(prompt(page)).toHaveValue('The coast');
  await page.evaluate(() => {
    const vv = window.visualViewport;
    if (!vv) throw new Error('Missing visual viewport');
    Reflect.deleteProperty(vv, 'height');
    Reflect.deleteProperty(vv, 'offsetTop');
    Object.defineProperty(window, 'innerHeight', { configurable: true, value: 874 });
    window.dispatchEvent(new Event('resize'));
  });
  await expect(desk(page)).not.toHaveAttribute('data-keyboard');
  expect(await page.evaluate(() => document.documentElement.style.getPropertyValue('--keyboard-inset'))).toBe('');
});

test('the prompt and Generate fit together in a 150px window', async ({ page }) => {
  await page.setViewportSize({ width: 402, height: 150 });
  await openDesk(page);
  await editDraft(page, 'In the surf');
  await expect(prompt(page)).toBeInViewport({ ratio: 1 });
  await expect(button(page, 'Generate')).toBeInViewport({ ratio: 1 });
  await button(page, 'Generate').tap();
  await expect.poll(async () => (await requests(page))[0]?.prompt).toBe('In the surf');
});

async function expectAboveKeyboard(page: Page, selector: string, bottom: number, offset = 0) {
  await expect.poll(() => page.locator(selector).evaluate((node, { bottom, offset }) => {
    const box = node.getBoundingClientRect();
    const hit = document.elementFromPoint(box.left + box.width / 2, box.top + box.height / 2);
    return box.top >= offset - 1 && box.bottom <= bottom + 1 && box.height >= 44 && node.contains(hit);
  }, { bottom, offset })).toBe(true);
}

for (const [width, height, visible] of [[390, 844, 508], [360, 640, 240], [844, 390, 182]] as const) {
  test('search with an open draft leaves the matching picture visible at ' + String(width), async ({ page }) => {
    await page.setViewportSize({ width, height });
    await openDesk(page, '&batches=4');
    await editDraft(page, 'Cobalt glass');
    const original = await prompt(page).elementHandle();
    await prompt(page).evaluate((field: HTMLTextAreaElement) => { field.setSelectionRange(1, 4); });
    if (width === 390) {
      await pan(page, visible, 0);
      await expect(desk(page)).toHaveAttribute('data-keyboard', 'open');
    }
    await page.getByRole('button', { name: 'Search prompts' }).tap();
    const search = page.getByRole('searchbox', { name: 'Search prompts' });
    await search.fill('harbour');
    await pan(page, visible, 16);
    await search.press('Enter');
    await expect(strip(page)).toHaveAttribute('data-rest', 'studio-extra-tile-4-2');
    await expect(search).toBeFocused();
    await expect(desk(page)).not.toHaveAttribute('data-keyboard');
    await expectAboveKeyboard(page, '[data-zoetrope-bar] input[type="search"]', visible + 16, 16);
    await expectAboveKeyboard(page, '[aria-label="Close search"]', visible + 16, 16);
    await expect.poll(() => strip(page).locator('[data-front]').evaluate((node, height) => {
      const box = node.getBoundingClientRect();
      const hit = document.elementFromPoint(box.left + box.width / 2, box.top + box.height / 2);
      return box.top >= 16 && box.bottom <= height + 17 && box.height > 44 && !!hit?.closest('[data-strip]');
    }, visible)).toBe(true);
    await page.getByRole('button', { name: 'Close search' }).tap();
    await pan(page, height, 0);
    await expect(strip(page)).toHaveAttribute('data-rest', 'studio-tile-4-2');
    await expect(page.getByRole('button', { name: 'Search prompts' })).toBeFocused();
    await expect(prompt(page)).toHaveValue('Cobalt glass');
    expect(await prompt(page).evaluate((node, prior) => node === prior, original)).toBe(true);
    await prompt(page).focus();
    expect(await prompt(page).evaluate((node: HTMLTextAreaElement) => [node.selectionStart, node.selectionEnd])).toEqual([1, 4]);
  });
}

test('a failed landscape search leaves Retry in reach above the keyboard', async ({ page }) => {
  await page.setViewportSize({ width: 844, height: 390 });
  await openDesk(page, '&batches=4&readBlocked=search');
  await page.getByRole('button', { name: 'Search prompts' }).tap();
  const search = page.getByRole('searchbox', { name: 'Search prompts' });
  await search.fill('harbour');
  await pan(page, 182, 16);
  await search.press('Enter');
  const retry = page.getByRole('button', { name: 'Retry', exact: true });
  await expect(retry).toBeVisible();
  await expectAboveKeyboard(page, '[role="status"] button', 198, 16);
  await page.evaluate(() => window.dispatchEvent(new Event('studio:allow-read')));
  await retry.tap();
  await expect(strip(page)).toHaveAttribute('data-rest', 'studio-extra-tile-4-2');
});

test('Line up leaves Expand composer reachable during phone search', async ({ page }) => {
  await page.setViewportSize({ width: 360, height: 640 });
  await page.addInitScript(() => { localStorage.setItem('atelier.ui', 'zoetrope'); });
  await page.goto('/e2e/studio/index.html?layout=lines&batches=4');
  await expect(button(page, 'Expand composer')).toBeVisible();
  await page.getByRole('button', { name: 'Search prompts' }).tap();
  const search = page.getByRole('searchbox', { name: 'Search prompts' });
  await search.fill('harbour');
  await pan(page, 240, 16);
  await search.press('Enter');
  await expect(page).toHaveURL(/q=harbour/);
  await expectAboveKeyboard(page, '[data-fold]', 256, 16);
  await button(page, 'Expand composer').tap();
  await expect(prompt(page)).toBeFocused();
  await expect(desk(page)).toHaveAttribute('data-keyboard', 'open');
});

test('search folds an expanded Line up desk on a short screen without losing the draft', async ({ page }) => {
  await page.setViewportSize({ width: 844, height: 390 });
  await page.addInitScript(() => { localStorage.setItem('atelier.ui', 'zoetrope'); });
  await page.goto('/e2e/studio/index.html?layout=lines&batches=4');
  await prompt(page).fill('Cobalt glass');
  await page.getByRole('button', { name: 'Search prompts' }).tap();
  const search = page.getByRole('searchbox', { name: 'Search prompts' });
  await search.fill('harbour');
  await pan(page, 182, 16);
  await search.press('Enter');
  await expect(page).toHaveURL(/q=harbour/);
  await expectAboveKeyboard(page, '[data-zoetrope-bar] input[type="search"]', 198, 16);
  await expectAboveKeyboard(page, '[data-fold][aria-expanded="false"]', 198, 16);
  await button(page, 'Expand composer').tap();
  await expect(prompt(page)).toBeFocused();
  await expect(prompt(page)).toHaveValue('Cobalt glass');
  await expect(desk(page)).toHaveAttribute('data-keyboard', 'short');
});

async function expectFullTouchRow(control: Locator) {
  await expect(control).toBeVisible();
  const hit = await control.evaluate(node => {
    const box = node.getBoundingClientRect();
    let reachable = 0;
    for (let y = 0.5; y < 44; y++) {
      const target = document.elementFromPoint(box.left + box.width / 2, box.top + y);
      if (node.contains(target)) reachable++;
    }
    return { reachable, height: box.height };
  });
  expect(hit.height).toBeGreaterThanOrEqual(44);
  expect(hit.reachable).toBe(44);
}

for (const [width, height] of [[390, 844], [360, 640], [667, 375], [568, 320]] as const) {
  test('the Line up minimize button keeps its full touch row at ' + String(width), async ({ page }) => {
    await page.setViewportSize({ width, height });
    await page.addInitScript(() => { localStorage.setItem('atelier.ui', 'zoetrope'); });
    await page.goto('/e2e/studio/session.html?layout=lines');
    const expand = button(page, 'Expand composer');
    await expand.tap();
    await prompt(page).fill('A lighthouse at dusk');
    const generate = button(page, 'Generate');
    await expect(generate).toBeInViewport({ ratio: 1 });
    await generate.tap();
    const picture = page.locator('[data-feed-tile="studio-generated-1-tile"] [data-media-ready="true"]');
    await expect(picture).toBeInViewport();
    const minimize = button(page, 'Minimize composer');
    await expectFullTouchRow(minimize);
    await expect.poll(() => picture.evaluate(node => {
      const feed = node.closest('[data-testid="canvas-scroller"]')?.getBoundingClientRect();
      const desk = document.querySelector('[data-desk]')?.getBoundingClientRect();
      if (!feed || !desk) return 0;
      const frame = node.getBoundingClientRect();
      return Math.min(frame.bottom, desk.top) - Math.max(frame.top, feed.top);
    })).toBeGreaterThan(0);
    await minimize.tap();
    await expect(expand).toContainText('A lighthouse at dusk');
    await expand.tap();
    await expect(prompt(page)).toHaveValue('A lighthouse at dusk');
    await button(page, 'More tools').tap();
    const enhance = button(page, 'Enhance and generate');
    await expect(enhance).toBeInViewport({ ratio: 1 });
    expect(await enhance.evaluate(node => {
      const box = node.getBoundingClientRect();
      return node.contains(document.elementFromPoint(box.left + box.width / 2, box.top + box.height / 2));
    })).toBe(true);
    await page.keyboard.press('Escape');
    await expect(prompt(page)).toHaveValue('A lighthouse at dusk');

    const raw = 'A lighthouse by the sea in {{var::lighting}}, where slate grey roofs lead toward a small bay and distant mountains reflect the setting sun.';
    await prompt(page).fill(raw);
    const resolved = desk(page).locator('[data-resolved]');
    await expect(resolved).toBeInViewport({ ratio: 1 });
    expect(await resolved.evaluate(node => node.clientHeight > 0 && node.clientHeight >= node.scrollHeight)).toBe(true);
    await expect(minimize).toBeInViewport({ ratio: 1 });
    await expect(generate).toBeInViewport({ ratio: 1 });
    await expect(prompt(page)).toHaveValue(raw);

    const long = 'Grey sandstone steps descend past the lighthouse to a sheltered bay. '.repeat(9).trim();
    await prompt(page).fill(long);
    await button(page, 'Done').tap();
    const show = button(page, 'Show full prompt');
    await expectFullTouchRow(show);
    await expectFullTouchRow(minimize);
    await expect(generate).toBeInViewport({ ratio: 1 });
    await show.tap();
    await expect(page.getByRole('dialog', { name: 'Full prompt' })).toHaveText(long);
  });
}

test('Line up keeps the resolved draft visible on a wider landscape phone', async ({ page }) => {
  await page.setViewportSize({ width: 844, height: 390 });
  await page.addInitScript(() => { localStorage.setItem('atelier.ui', 'zoetrope'); });
  await page.goto('/e2e/studio/index.html?layout=lines&batches=4');
  const minimize = button(page, 'Minimize composer');
  await prompt(page).fill('A lighthouse');
  await expectFullTouchRow(minimize);
  const raw = 'A lighthouse in {{var::lighting}} beside the sea';
  await prompt(page).fill(raw);
  const resolved = desk(page).locator('[data-resolved]');
  await expect(resolved).toBeInViewport({ ratio: 1 });
  await expect(resolved).toContainText('A lighthouse in');
  const size = await resolved.evaluate(node => ({ available: node.clientHeight, needed: node.scrollHeight }));
  expect(size.needed).toBeGreaterThan(0);
  expect(size.available).toBeGreaterThanOrEqual(size.needed);
  await expectFullTouchRow(minimize);
  await expect(button(page, 'Generate')).toBeInViewport({ ratio: 1 });
  await minimize.tap();
  await button(page, 'Expand composer').tap();
  await expect(prompt(page)).toHaveValue(raw);
});

test('the strip fits a resolved line across both short-window boundaries', async ({ page }) => {
  await page.setViewportSize({ width: 1024, height: 520 });
  await openDesk(page);
  const raw = 'A lighthouse in {{var::lighting}} beside the sea';
  await editDraft(page, raw);
  const resolved = desk(page).locator('[data-resolved]');
  await expect(resolved).toContainText('A lighthouse in');
  for (const [width, height] of [[1024, 520], [768, 510], [1024, 559], [1024, 560], [1024, 509]] as const) {
    await page.setViewportSize({ width, height });
    await expect(resolved).toBeInViewport({ ratio: 1 });
    const line = await resolved.evaluate(node => ({ available: node.clientHeight, needed: node.scrollHeight }));
    expect(line.needed).toBeGreaterThan(0);
    expect(line.available, String(width) + ' by ' + String(height)).toBeGreaterThanOrEqual(line.needed);
    const picture = strip(page).locator('[data-front]');
    await expect(picture).toBeInViewport({ ratio: 0.99 });
    await expect(button(page, 'Generate')).toBeInViewport({ ratio: 1 });
    await expect(prompt(page)).toHaveValue(raw);
    await expect.poll(() => page.evaluate(() => {
      const strip = document.querySelector('[data-strip]')?.getBoundingClientRect();
      const desk = document.querySelector('[data-desk]')?.getBoundingClientRect();
      if (!strip || !desk || strip.height < 88 || desk.bottom > innerHeight + 1) return false;
      return innerHeight < 510 ? strip.right <= desk.left + 1 : strip.bottom <= desk.top + 1;
    })).toBe(true);
  }
});
