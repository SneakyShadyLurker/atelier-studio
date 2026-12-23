import { expect, test, type Locator, type Page, type TestInfo } from '@playwright/test';

const black = 'rgb(0, 0, 0)';
const white = 'rgb(255, 255, 255)';

// Option includes buttons in native macOS WebKit keyboard traversal.
async function tab(page: Page) {
  await page.keyboard.press(page.context().browser()?.browserType().name() === 'webkit' ? 'Alt+Tab' : 'Tab');
}

async function capture(page: Page, info: TestInfo, name: string) {
  await page.evaluate(() => document.fonts.ready.then(() => undefined));
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  await page.screenshot({ path: info.outputPath(name + '.png'), animations: 'disabled' });
}

async function ring(control: Locator, colour: string) {
  await expect(control).toBeFocused();
  await expect(control).toHaveCSS('outline-width', '2px');
  await expect(control).toHaveCSS('outline-style', 'solid');
  await expect(control).toHaveCSS('outline-color', colour);
}

for (const width of [1440, 390]) {
  for (const room of ['black', 'white']) {
    const ink = room === 'black' ? white : black;
    const bg = room === 'black' ? black : white;
    const soft = room === 'black' ? 'rgb(43, 43, 43)' : 'rgb(228, 228, 228)';
    const edge = room === 'black' ? 'rgb(138, 138, 138)' : 'rgb(118, 118, 118)';
    const dim = room === 'black' ? 'rgb(166, 166, 166)' : 'rgb(94, 94, 94)';
    test.describe(room + ' room at ' + String(width), () => {
      test.use({ viewport: { width, height: width === 390 ? 844 : 900 } });
      async function openControls(page: Page) {
        await page.goto('/e2e/zoetrope/overlays.html?' + room);
        await expect(page.getByRole('button', { name: 'More' })).toBeVisible();
      }

      test('shared dialog, card and sheet owners keep reachable controls in the right room', async ({ page }, info) => {
        test.setTimeout(75_000);
        await page.route(url => url.pathname.startsWith('/api/'), route => {
          const path = new URL(route.request().url()).pathname;
          if (path === '/api/text-models') return route.fulfill({ json: { models: [] } });
          if (path.startsWith('/api/keys/')) return route.fulfill({ json: { present: false } });
          return route.fulfill({ status: 404, json: { error: 'Unavailable' } });
        });
        await page.goto('/e2e/zoetrope/overlays.html?' + room + '&examples');
        const dialog = page.getByRole('dialog');
        for (const name of ['Story', 'Character', 'Keys', 'List', 'Notice', 'Move', 'Model', 'Picker', 'Prompt', 'Template']) {
          await test.step(name, async () => {
            const trigger = page.getByRole('button', { name, exact: true });
            await expect(trigger).toBeVisible();
            await trigger.click({ timeout: 5000 });
            await expect(dialog).toBeVisible();
            const inverse = name === 'Move' || name === 'Model';
            const card = ['Move', 'Model', 'Picker', 'Prompt'].includes(name) ? dialog : dialog.locator(':scope > div:first-child');
            await expect(card).toHaveCSS('color', inverse ? bg : ink);
            await expect(card).toHaveCSS('border-top-color', inverse
              ? room === 'black' ? 'rgb(118, 118, 118)' : 'rgb(138, 138, 138)'
              : edge);
            await expect.poll(() => card.evaluate(el => {
              const box = el.getBoundingClientRect();
              return box.left >= -1 && box.right <= innerWidth + 1 && box.top >= -1
                && box.bottom <= innerHeight + 1 && el.scrollWidth <= el.clientWidth + 1;
            })).toBe(true);
            if (name === 'List') await expect(dialog.getByRole('radio', { name: 'Add options' })).toBeDisabled();
            if (name === 'Move') await expect(dialog.getByRole('button', { name: 'Campaign studies' })).toBeVisible();
            if (name === 'Model') await expect(dialog.getByText('Ask your admin to connect a text model.')).toBeVisible();
            if (name === 'Story' || name === 'Character' || name === 'List' || name === 'Template') {
              const text = dialog.locator('textarea');
              await text.hover();
              await text.fill('A coast at dawn');
              await expect(text).toBeFocused();
              await expect(text.locator('..')).toHaveCSS('outline-width', '1px');
            }
            if (name === 'Keys') {
              const reveal = dialog.getByRole('button', { name: 'Show API key' });
              await reveal.click();
              await expect(dialog.getByRole('button', { name: 'Hide API key' })).toBeVisible();
            }
            if (name === 'Template') {
              await dialog.getByRole('button', { name: 'Generate template' }).click();
              await expect(dialog.locator('textarea')).toBeDisabled();
              await expect(dialog.locator('button[aria-busy=true]')).toHaveCSS('opacity', '1');
            }
            await capture(page, info, name);
            if (name !== 'Template') {
              await page.keyboard.press('Escape');
              await expect(dialog).toBeHidden();
            }
          });
        }
      });

      test('type, empty and error states, tooltip, switch, tabs and all toast tones', async ({ page }, info) => {
        await openControls(page);
        const heading = page.getByRole('heading', { name: 'Couldn’t load pictures' });
        await expect(heading).toHaveCSS('font-size', width === 390 ? '32px' : '44px');
        await expect(heading).toHaveCSS('font-family', /Atelier Display/);
        await expect(heading.locator('svg')).toBeVisible();
        await expect(page.locator('[data-etching]')).toBeHidden();
        const off = page.getByRole('button', { name: 'Enhance' });
        await expect(off).toBeDisabled();
        await expect(off).toHaveCSS('color', dim);
        await expect(off).toHaveCSS('background-color', soft);
        await expect(off).toHaveCSS('opacity', '1');
        const more = page.getByRole('button', { name: 'More' });
        await expect(more).toHaveCSS('font-family', /Atelier Text/);
        await tab(page);
        await ring(more, ink);
        const tip = page.locator('[data-tip-label]');
        await expect(tip).toHaveText('Picture actions');
        await expect(tip).toHaveCSS('opacity', '1');
        await expect(tip).toHaveCSS('background-color', ink);
        await expect(tip).toHaveCSS('color', bg);
        await capture(page, info, 'error-keyboard');
        await page.keyboard.press('Escape');
        await expect(tip).toBeHidden();
        await tab(page);
        await more.hover();
        await expect(more).toHaveCSS('text-decoration-line', 'underline');
        await expect(tip).toHaveCSS('opacity', '1');
        const toggle = page.getByRole('switch');
        await toggle.click();
        await expect(toggle).toBeChecked();
        await expect(toggle).toHaveCSS('background-color', room === 'black' ? 'rgb(212, 212, 212)' : 'rgb(51, 51, 51)');
        await page.mouse.move(1, 1);
        await expect(toggle).toHaveCSS('background-color', ink);
        await page.getByRole('button', { name: 'Archive', exact: true }).click();
        await expect(page.getByRole('heading', { name: 'Nothing archived' })).toBeVisible();
        await expect(page.locator('[data-etching]')).toBeHidden();
        await page.getByRole('button', { name: 'Notices' }).click();
        const success = page.getByText('Picture pinned', { exact: true }).locator('..');
        const notice = page.locator('[aria-hidden=true] > span').filter({ hasText: 'Picture unavailable' }).locator('..');
        const error = page.locator('[aria-hidden=true] > span').filter({ hasText: 'Couldn’t load the picture' }).locator('..');
        await expect(success).toHaveCSS('background-color', ink);
        await expect(success.locator('svg')).toBeVisible();
        await expect(notice).toHaveCSS('border-top-color', edge);
        await expect(error).toHaveCSS('background-color', bg);
        await expect(error).toHaveCSS('border-top-width', '2px');
        await expect(error.locator('svg')).toHaveCSS('color', ink);
        await expect(page.getByRole('alert')).toHaveText('Couldn’t load the picture');
        const undo = page.getByRole('button', { name: 'Undo' });
        await undo.hover();
        await expect(undo).not.toHaveCSS('background-color', 'rgba(0, 0, 0, 0)');
        await tab(page);
        await undo.focus();
        await ring(undo, bg);
        await capture(page, info, 'empty-notices');
      });

      test('inverse menu or sheet, disabled action and destructive confirmation', async ({ page }, info) => {
        await openControls(page);
        const more = page.getByRole('button', { name: 'More' });
        await more.focus();
        await more.press('Enter');
        const menu = page.getByRole('menu');
        const panel = menu.locator('..');
        await expect(panel).toHaveCSS('background-color', ink);
        await expect(panel).toHaveCSS('color', bg);
        if (width === 390) {
          await expect(page.getByRole('button', { name: 'Close menu' })).toBeVisible();
          await expect.poll(() => panel.evaluate(el => Math.round(el.getBoundingClientRect().bottom - innerHeight))).toBe(0);
        } else {
          await expect(panel).toHaveJSProperty('popover', 'manual');
        }
        await ring(page.getByRole('menuitem', { name: 'Copy prompt' }), bg);
        await page.keyboard.press('ArrowDown');
        const move = page.getByRole('menuitem', { name: 'Move' });
        await ring(move, bg);
        await expect(move).toBeDisabled();
        await expect(move).toHaveCSS('opacity', '1');
        await move.press('Enter');
        await expect(menu).toBeVisible();
        const archive = page.getByRole('menuitem', { name: 'Archive picture' });
        await archive.hover();
        await expect(archive).toHaveCSS('background-color', room === 'black' ? 'rgb(228, 228, 228)' : 'rgb(43, 43, 43)');
        await expect(archive).toHaveCSS('font-weight', '700');
        await capture(page, info, 'menu');
        await archive.click();
        const dialog = page.getByRole('dialog');
        await expect(dialog).toHaveCSS('backdrop-filter', 'none');
        const danger = dialog.getByRole('button', { name: 'Archive picture' });
        // On a narrow screen the sheet can put the confirmation directly
        // under the menu click. Establish rest before testing keyboard focus.
        await page.mouse.move(0, 0);
        await expect.poll(() => danger.evaluate(button => button.matches(':hover'))).toBe(false);
        await expect(danger).toHaveCSS('border-top-width', '2px');
        await expect(danger).toHaveCSS('background-color', 'rgba(0, 0, 0, 0)');
        await expect(danger).toHaveCSS('color', ink);
        await expect(dialog.getByRole('button', { name: 'Cancel' })).toBeFocused();
        await tab(page);
        await ring(danger, ink);
        await capture(page, info, 'danger-focus');
        await danger.hover();
        await expect.poll(() => danger.evaluate(button => button.matches(':hover'))).toBe(true);
        await expect(danger).toHaveCSS('background-color', ink);
        await expect(danger).toHaveCSS('color', bg);
        await page.keyboard.press('Escape');
        await expect(dialog).toBeHidden();
        await expect(more).toBeFocused();
      });

      test('save dialog fields and actions from rest through a pending and failed save', async ({ page }, info) => {
        await openControls(page);
        let finish!: () => void;
        const held = new Promise<void>(resolve => { finish = resolve; });
        let saves = 0;
        await page.route('**/api/prompts/templates', async route => {
          saves++;
          await held;
          await route.fulfill({ status: 503, json: { error: 'Offline' } });
        });
        await page.getByRole('button', { name: 'Save prompt' }).click();
        const field = page.getByRole('textbox', { name: 'Template name' });
        const frame = field.locator('..');
        const save = page.getByRole('button', { name: /Save template|Saving/ });
        await expect(field).toBeFocused();
        await expect(frame).toHaveCSS('outline-width', '1px');
        await expect(frame).toHaveCSS('outline-offset', '0px');
        await expect(field).toHaveCSS('outline-style', 'none');
        await expect(page.getByRole('heading', { name: 'Save prompt as template' }).locator('..')).toHaveCSS('border-top-color', edge);
        await field.fill('');
        await expect(save).toBeDisabled();
        await expect(save).toHaveCSS('color', dim);
        await tab(page);
        await expect(frame).toHaveCSS('border-top-color', edge);
        await field.hover();
        await expect(frame).toHaveCSS('border-top-color', dim);
        await capture(page, info, 'save-disabled');
        await field.fill('Harbour');
        await tab(page);
        await tab(page);
        await ring(save, ink);
        const before = await save.evaluate(el => el.getBoundingClientRect().width);
        try {
          await save.press('Enter');
          await expect(save).toHaveAttribute('aria-busy', 'true');
          await expect(save).toBeDisabled();
          await expect(save).toBeFocused();
          await expect(save).toHaveCSS('background-color', ink);
          await expect(save).toHaveCSS('opacity', '1');
          await expect.poll(() => save.evaluate(el => el.getBoundingClientRect().width)).toBe(before);
          await expect(field).toBeDisabled();
          await expect(frame).toHaveCSS('background-color', soft);
          await save.press('Enter');
          await capture(page, info, 'save-busy');
        } finally {
          finish();
        }
        await expect(field).toHaveAttribute('aria-invalid', 'true');
        await expect(frame).toHaveCSS('border-top-color', ink);
        const error = page.getByText('Couldn’t reach the server. Try again.');
        await expect(error).toHaveCSS('font-weight', '700');
        await expect(error).toHaveCSS('content', /!/, { pseudo: 'before' });
        await expect(field).toHaveValue('Harbour');
        expect(saves).toBe(1);
        await capture(page, info, 'save-failed');
        await page.keyboard.press('Escape');
        await expect(page.getByRole('dialog')).toBeHidden();
      });
    });
  }
}

test.describe('phone with reduced motion', () => {
  test.use({ hasTouch: true, isMobile: true, reducedMotion: 'reduce', viewport: { width: 390, height: 844 } });
  for (const room of ['black', 'white']) {
    test(room + ' sheet, menu and dialog keep their touch floor without travel', async ({ page }, info) => {
      await page.goto('/e2e/zoetrope/overlays.html?' + room);
      const more = page.getByRole('button', { name: 'More' });
      await expect(more).toBeVisible();
      expect(await page.evaluate(() => matchMedia('(hover: none), (any-pointer: coarse)').matches)).toBe(true);
      await more.tap();
      const menu = page.getByRole('menu');
      await expect(menu).toBeVisible();
      await expect(menu.locator('..')).toHaveCSS('--sheet-shift', '0px');
      const items = menu.getByRole('menuitem');
      await expect(items).toHaveCount(3);
      expect(await items.evaluateAll(els => els.every(el => el instanceof HTMLElement && el.offsetHeight >= 44 && el.offsetWidth >= 44))).toBe(true);
      await page.getByRole('menuitem', { name: 'Archive picture' }).tap();
      const dialog = page.getByRole('dialog');
      const buttons = dialog.getByRole('button');
      await expect(buttons).toHaveCount(2);
      expect(await buttons.evaluateAll(els => els.every(el => el instanceof HTMLElement && el.offsetHeight >= 44 && el.offsetWidth >= 44))).toBe(true);
      await capture(page, info, 'touch-confirmation');
      await dialog.getByRole('button', { name: 'Cancel' }).tap();
      await expect(dialog).toBeHidden();
    });
  }
});
