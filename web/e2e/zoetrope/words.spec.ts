import { expect, test, type Page } from '@playwright/test';

const word = (page: Page) => page.getByRole('spinbutton', { name: 'lighting' });
const path = '/e2e/zoetrope/words.html';

for (const input of ['keyboard', 'wheel', 'drag', 'menu']) {
  test('stepping across the opening phrase keeps the ' + input + ' interaction', async ({ page }) => {
    await page.goto(path + '?boundary');
    const light = word(page);
    await expect(light).toHaveText('soft window light 0');
    await page.evaluate(() => document.fonts.ready.then(() => undefined));
    const original = await light.evaluateHandle(node => node);
    const box = await light.boundingBox();
    if (!box) throw new Error('Missing lighting control');
    const x = box.x + 8;
    const y = box.y + box.height / 2;
    await light.focus();
    if (input === 'drag') {
      await page.mouse.move(x, y);
      await page.mouse.down();
      await page.mouse.move(x, y - 25, { steps: 4 });
    } else if (input === 'menu') {
      await light.press('Enter');
      await page.getByRole('button', { name: 'Next', exact: true }).click();
    } else if (input === 'wheel') {
      await page.mouse.move(x, y);
      await page.mouse.wheel(0, 40);
    } else await page.keyboard.press('ArrowDown');
    await expect(light).toHaveText('overcast light 2');
    expect(await light.evaluate((node, first) => node === first, original)).toBe(true);
    if (input === 'menu') await page.keyboard.press('Escape');
    await expect(light).toBeFocused();
    if (input === 'drag') {
      await page.mouse.move(x, y - 50, { steps: 4 });
      await page.mouse.up();
    } else await page.keyboard.press('ArrowDown');
    await expect(light).toHaveText('soft window light 3');
  });
}

async function withinDesk(page: Page, selector: string) {
  const edges = await page.locator(selector).evaluate(node => {
    const rect = node.getBoundingClientRect();
    const bottom = document.querySelector('[data-picture]')?.getBoundingClientRect().bottom ?? Infinity;
    // On a wide window the panel opens in the slab, beside the pictures.
    return { top: innerWidth >= 1024 ? 0 : rect.top - bottom, right: innerWidth - rect.right, left: rect.left, base: innerHeight - rect.bottom };
  });
  for (const gap of Object.values(edges)) expect(gap).toBeGreaterThanOrEqual(-0.5);
}

test('hover, wheel, drag and keys keep previews inside the desk and skip blocked values', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto(path);
  const light = word(page);
  await expect(light).toHaveText('soft window light 0');
  await page.evaluate(() => document.fonts.ready.then(() => undefined));
  await light.hover();
  const preview = page.locator('[data-word-preview]');
  await expect(preview).toContainText('overcast light 2');
  await expect(preview).toContainText('warm dusk light 10');
  await withinDesk(page, '[data-word-preview]');
  await light.focus();
  await page.mouse.wheel(0, 76);
  await expect(light).toHaveText('overcast light 2');
  await light.press('ArrowUp');
  await expect(light).toHaveText('soft window light 0');
  await light.press('Space');
  await expect(light).toHaveAttribute('aria-valuetext', /unlocked$/);
  const rect = await light.boundingBox();
  if (!rect) throw new Error('Missing opening word');
  await page.mouse.move(rect.x + 12, rect.y + rect.height / 2);
  await page.mouse.down();
  await page.mouse.move(rect.x + 12, rect.y + rect.height / 2 - 25, { steps: 4 });
  await page.mouse.up();
  await expect(light).toHaveText('overcast light 2');
  await expect(light).toHaveAttribute('aria-valuetext', /, locked$/);
  await expect(page.getByRole('dialog')).toHaveCount(0);
  await light.press('ArrowRight');
  await expect(page.getByRole('spinbutton', { name: 'mood' })).toBeFocused();
});

for (const touch of [false, true]) {
  test.describe(touch ? 'touch' : 'keyboard', () => {
    test.use({ hasTouch: touch, viewport: touch ? { width: 360, height: 640 } : { width: 1024, height: 768 } });
    test('filter, read the reason, lock and confirm the exact sweep', async ({ page }) => {
      await page.goto(path);
      const light = word(page);
      const open = async () => { if (touch) await light.tap(); else await light.press('Enter'); };
      await open();
      const panel = page.getByRole('dialog');
      const filter = panel.getByRole('textbox');
      await expect(panel).toBeVisible();
      await withinDesk(page, '[data-axis-menu][role=dialog]');
      if (touch) {
        expect((await light.boundingBox())?.height).toBeGreaterThanOrEqual(44);
        await expect(filter).not.toBeFocused();
      } else await expect(filter).toBeFocused();
      const blocked = panel.getByRole('button', { name: /warm dusk light 1excluded|warm dusk light 1 excluded/ });
      await expect(blocked).toBeDisabled();
      await expect(blocked).toContainText('quiet');
      await filter.fill('light 8');
      await expect(blocked).toHaveCount(0);
      await panel.getByRole('button', { name: 'overcast light 8', exact: true }).click();
      await expect(light).toHaveText('overcast light 8');
      await expect(light).toHaveAttribute('aria-valuetext', /, locked$/);
      await open();
      await panel.getByRole('button', { name: 'Unlock' }).click();
      await expect(light).toHaveText('overcast light 8');
      await expect(light).toHaveAttribute('aria-valuetext', /unlocked$/);
      await open();
      await panel.getByRole('button', { name: 'Queue one of each (10)' }).click();
      await expect(page.locator('output')).toHaveText('0');
      await panel.getByRole('button', { name: 'Queue 10 prompts' }).click();
      await expect(panel).toHaveCount(0);
      await expect(page.locator('output')).toHaveText('10');
      await expect(light).toBeFocused();
    });
  });
}

for (const length of ['short', 'long']) {
  test('punctuation stays beside a ' + length + ' word without entering its control', async ({ page }) => {
    await page.goto(path + '?punctuation=' + length);
    const value = length === 'long' ? 'golden'.repeat(10) : 'warm dusk light';
    const light = word(page);
    await expect(light).toHaveText(value);
    const words = page.locator('[data-words]');
    expect(await words.textContent()).toBe('A lighthouse in (' + value + '), describe the sky');
    await page.evaluate(async () => { await document.fonts.ready; });
    for (const width of [360, 320, 390, 768, 1440]) {
      await page.setViewportSize({ width, height: 900 });
      for (const scale of [100, 200]) {
        const measured = await light.evaluate((node, size) => {
          document.documentElement.style.fontSize = String(size) + '%';
          const area = node.closest('[data-words]')?.parentElement;
          const before = node.previousSibling;
          const after = node.nextSibling;
          if (!area || !before || !after) throw new Error('Missing context for word');
          const range = document.createRange();
          range.setStart(before, (before.textContent ?? '').length - 1);
          range.setEndAfter(before);
          const start = range.getBoundingClientRect();
          range.setStart(after, 0);
          range.setEnd(after, 2);
          const end = range.getBoundingClientRect();
          // A long value wraps like any words. Each mark stays with its end.
          const text = [...(node.firstElementChild ?? node).getClientRects()];
          const first = text[0];
          const last = text.at(-1);
          if (!first || !last) throw new Error('Missing word');
          return {
            start: start.right - first.left, end: last.right - end.left,
            sameLine: Math.abs(start.top - first.top) < 6 && Math.abs(end.bottom - last.bottom) < 6,
            overflow: area.scrollWidth - area.clientWidth,
          };
        }, scale);
        const label = String(width) + ' at ' + String(scale) + '%';
        // Sixty letters without a space break anywhere, also behind the bracket.
        if (length === 'short') {
          expect(measured.sameLine, label).toBe(true);
          expect(Math.abs(measured.start), label).toBeLessThan(1);
          expect(Math.abs(measured.end), label).toBeLessThan(1);
        }
        expect(measured.overflow, label).toBeLessThanOrEqual(1);
      }
    }
  });
}
