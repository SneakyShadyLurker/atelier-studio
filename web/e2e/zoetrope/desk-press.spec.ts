import { expect, test, type Locator, type Page } from '@playwright/test';
import { button, desk, openDesk, prompt, requests } from './deskPage';
import { generated, openComposer } from './deskTyping';

test('Line up rescues a root click on Generate once and respects native dialogs', async ({ page }) => {
  await openComposer(page);
  const box = await page.getByRole('button', { name: 'Generate', exact: true }).boundingBox();
  if (!box) throw new Error('Missing Generate');
  await page.evaluate(({ x, y }) => {
    document.documentElement.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true, clientX: x, clientY: y }));
  }, { x: box.x + box.width / 2, y: box.y + box.height / 2 });
  await expect.poll(() => generated(page)).toBe(1);
  await page.waitForTimeout(500);
  expect(await generated(page)).toBe(1);

  // Behind a native modal dialog (which sets no `inert` attribute) the same
  // root-targeted click is a press on the dialog, not on Generate.
  await page.evaluate(({ x, y }) => {
    const dialog = document.createElement('dialog');
    dialog.textContent = 'modal';
    document.body.append(dialog);
    dialog.showModal();
    document.documentElement.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true, clientX: x, clientY: y }));
    dialog.close();
    dialog.remove();
  }, { x: box.x + box.width / 2, y: box.y + box.height / 2 });
  await page.waitForTimeout(500);
  expect(await generated(page)).toBe(1);
});

async function pressAtRoot(page: Page, control: Locator) {
  await expect(control).toBeInViewport({ ratio: 1 });
  const box = await control.boundingBox();
  if (!box) throw new Error('Missing button');
  await page.evaluate(({ x, y }) => {
    document.documentElement.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true, clientX: x, clientY: y }));
  }, { x: box.x + box.width / 2, y: box.y + box.height / 2 });
}

test('Line up rescues Enhance, returning to the button when no writer is available', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.addInitScript(() => { localStorage.setItem('atelier.ui', 'zoetrope'); });
  await page.goto('/e2e/studio/index.html?layout=lines&generate=1&noTextModels=1');
  await prompt(page).fill('A glass house');
  const enhance = button(page, 'Enhance and generate');
  await pressAtRoot(page, enhance);
  await expect(page.getByRole('dialog', { name: 'Enhance needs a text model.' })).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(enhance).toBeFocused();
  expect(await requests(page)).toEqual([]);
});

test('Line up rescues Stop while the queue is preparing a request', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.addInitScript(() => { localStorage.setItem('atelier.ui', 'zoetrope'); });
  await page.goto('/e2e/studio/index.html?layout=lines&generate=1&textModels=1&aiFillDelay=2500');
  await prompt(page).fill('Clouds in {{var::lighting}}, {{ai-fill: describe the sky}}');
  await button(page, 'Done').click();
  await desk(page).getByRole('spinbutton').click();
  await page.getByRole('button', { name: 'Queue one of each (3)' }).click();
  await button(page, 'Queue (3)').click();
  await page.getByRole('button', { name: 'Resume' }).click();
  const stop = button(page, 'Stop');
  await pressAtRoot(page, stop);
  await expect(stop).toHaveCount(0);
  await expect(button(page, 'Queue (3)')).toBeVisible();
  expect(await requests(page)).toEqual([]);
});

test('a root click never submits a front picture from the strip', async ({ page }) => {
  await openDesk(page);
  await pressAtRoot(page, button(page, 'Generate'));
  await expect(desk(page)).toHaveAttribute('data-desk-batch', 'studio-batch-4');
  await page.waitForTimeout(500);
  expect(await requests(page)).toEqual([]);
});

for (const key of ['Enter', 'Space']) {
  test(key + ' can open the independent draft during a glide without enabling picture actions', async ({ page, browserName }) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    await openDesk(page, '&batches=140');
    const strip = page.locator('[data-strip]');
    const stage = await strip.boundingBox();
    if (!stage) throw new Error('Missing strip');
    const x = stage.x + stage.width * 0.4;
    const y = stage.y + stage.height / 2;
    await page.mouse.move(x, y);
    await page.mouse.down();
    await page.mouse.move(x + 190, y, { steps: 6 });
    await expect(strip).not.toHaveAttribute('data-rest');
    await expect(page.locator('[data-strip-target]')).toBeFocused();
    for (const name of ['Edit prompt', 'Copy prompt', 'Generate', 'Attach', 'Templates']) {
      // A role locator can match an inert subtree. Check each real
      // control and try to give it focus while the drag is still held.
      const control = desk(page).getByRole('button', { name, exact: true, includeHidden: true });
      await expect(control).toHaveCount(1);
      expect(await control.evaluate(element => {
        if (!(element instanceof HTMLButtonElement)) throw new Error('Expected a button');
        element.focus();
        return {
          inert: !!element.closest('[inert]'),
          focusOnStrip: document.activeElement?.hasAttribute('data-strip-target'),
        };
      }), name).toEqual({ inert: true, focusOnStrip: true });
    }
    await page.keyboard.press(browserName === 'webkit' ? 'Alt+Tab' : 'Tab');
    await expect(button(page, 'Expand composer')).toBeFocused();
    await page.keyboard.press(key);
    await expect(prompt(page)).toBeFocused();
    await expect(strip).not.toHaveAttribute('data-rest');
    await page.keyboard.type('ice');
    await page.mouse.up();
    await expect(strip).toHaveAttribute('data-rest', /.+/);
    const settled = await strip.getAttribute('data-rest');
    await expect(prompt(page)).toBeFocused();
    await page.keyboard.press('ArrowLeft');
    await page.keyboard.type('b');
    await expect(prompt(page)).toHaveValue('icbe');
    expect(await strip.getAttribute('data-rest')).toBe(settled);
    expect(await requests(page)).toEqual([]);
  });
}
