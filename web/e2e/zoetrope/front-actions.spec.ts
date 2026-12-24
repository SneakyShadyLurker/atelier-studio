import { expect, test, type Page } from '@playwright/test';

const stage = (page: Page) => page.locator('[data-strip]');
const target = (page: Page) => page.locator('[data-strip-target]');
const front = (page: Page) => stage(page).locator('[data-front]');
const toolbar = (page: Page) => page.getByRole('toolbar', { name: /Actions for picture/ });
const action = (page: Page, name: string) => toolbar(page).getByRole('button', { name, exact: true });
const latest = 'studio-tile-4-2-extra';

async function start(page: Page, width = 1440, height = 900, params = '') {
  await page.setViewportSize({ width, height });
  await page.addInitScript(() => { localStorage.setItem('atelier.ui', 'zoetrope'); });
  await page.goto('/e2e/studio/index.html?batches=140&fourUp=1&video=1&handoffs=1&writable=1&writeDelay=40' + params);
  await expect(stage(page)).toHaveAttribute('data-rest', latest);
  await page.evaluate(async () => { await document.fonts.ready; });
}

for (const [width, height] of [[844, 390], [640, 480]] as const) test('mouse reaches the real actions from a narrow front picture and expand returns to it at ' + String(width), async ({ page }) => {
  await start(page, width, height);
  await expect(toolbar(page)).toHaveCSS('opacity', '0');
  // Its middle can be under the controls that this brings up.
  await front(page).hover({ position: { x: 24, y: 16 } });
  await expect(toolbar(page)).toHaveCSS('opacity', '1');
  for (const name of ['Edit image 4', 'Animate image 4', 'Tell story from image 4', 'Create character card from image 4', 'Download tile', 'Archive tile', 'Expand tile 4']) {
    await expect(action(page, name)).toBeInViewport({ ratio: 1 });
  }
  await action(page, 'Expand tile 4').click();
  await expect(page.getByRole('dialog', { name: /4 of 4/ })).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(target(page)).toBeFocused();
  await expect(stage(page)).toHaveAttribute('data-rest', latest);
});

test('all seven actions stand inside the strip of a very small window', async ({ page }) => {
  await start(page, 320, 450);
  await target(page).press('ArrowDown');
  await expect(toolbar(page)).toHaveCSS('opacity', '1');
  const clipped = await toolbar(page).evaluate(bar => {
    const strip = bar.closest('[data-strip]')?.getBoundingClientRect();
    if (!strip) throw new Error('Missing strip');
    return Array.from(bar.querySelectorAll('button')).filter(node => {
      const box = node.getBoundingClientRect();
      return box.top < strip.top || box.bottom > strip.bottom || box.left < strip.left || box.right > strip.right;
    }).length;
  });
  expect(clipped).toBe(0);
  await expect(toolbar(page).getByRole('button')).toHaveCount(7);
});

test('one keyboard stop, roving selection and a predictable exit', async ({ page }) => {
  await start(page);
  await target(page).focus();
  await page.keyboard.press('ArrowDown');
  await expect(action(page, 'Edit image 4')).toBeFocused();
  await page.keyboard.press('ArrowRight');
  await expect(action(page, 'Animate image 4')).toBeFocused();
  await page.keyboard.press('End');
  await expect(action(page, 'Expand tile 4')).toBeFocused();
  await page.keyboard.press('ArrowRight');
  await expect(action(page, 'Expand tile 4')).toBeFocused();
  await page.keyboard.press('Home');
  await expect(action(page, 'Edit image 4')).toBeFocused();
  await page.keyboard.press('ArrowUp');
  await expect(target(page)).toBeFocused();
  await page.keyboard.press('ArrowDown');
  const edit = action(page, 'Edit image 4');
  await expect(edit).toBeFocused();
  // Once visible, the tooltip owns exactly one Escape.
  const label = page.locator('[data-tip-label][data-open]');
  await expect(label).toHaveText('Edit');
  await expect(label).toHaveCSS('opacity', '1');
  await page.keyboard.press('Escape');
  await expect(edit).toHaveAttribute('data-tip-dismissed', '');
  await expect(edit).toBeFocused();
  await expect(toolbar(page)).toHaveCSS('opacity', '1');
  await page.keyboard.press('Escape');
  await expect(target(page)).toBeFocused();
  await expect(stage(page)).toHaveAttribute('data-rest', latest);
  await expect(toolbar(page)).toHaveCSS('opacity', '0');
  await page.keyboard.press('ArrowLeft');
  await expect(stage(page)).toHaveAttribute('data-rest', 'studio-tile-4-1-extra');
  // WebKit's full keyboard navigation, as on the top bar.
  await page.keyboard.press(page.context().browser()?.browserType().name() === 'webkit' ? 'Alt+Tab' : 'Tab');
  await expect(page.locator('[data-desk-batch]').getByRole('button', { name: 'Copy prompt' })).toBeFocused();
});

test('one Escape before the Edit label appears returns directly to the strip', async ({ page }) => {
  await start(page);
  const edit = action(page, 'Edit image 4');
  // Use the browser's focus clock so a tracing round trip cannot cross
  // the reveal deadline between Down and Escape.
  const observed = await edit.evaluateHandle(button => {
    let active = false;
    let elapsed = -1;
    button.addEventListener('focus', () => {
      const start = performance.now();
      window.setTimeout(() => {
        active = document.activeElement === button;
        elapsed = performance.now() - start;
        button.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }));
      }, 80);
    }, { once: true });
    return () => ({ active, elapsed });
  });
  await target(page).press('ArrowDown');
  await expect.poll(() => observed.evaluate(read => read().active)).toBe(true);
  expect(await observed.evaluate(read => read().elapsed)).toBeLessThan(360);
  await expect(edit).not.toHaveAttribute('data-tip-dismissed');
  await expect(target(page)).toBeFocused();
  await expect(stage(page)).toHaveAttribute('data-rest', latest);
  await expect(toolbar(page)).toHaveCSS('opacity', '0');
});

test('archive acts on the front picture and Undo restores that picture', async ({ page }) => {
  await start(page);
  await front(page).hover();
  await action(page, 'Archive tile').click();
  await expect(stage(page)).toHaveAttribute('data-rest', 'studio-tile-4-1-extra');
  await expect(target(page)).toBeFocused();
  await page.getByRole('button', { name: 'Undo' }).click();
  await expect(stage(page)).toHaveAttribute('data-rest', latest);
  await expect(target(page)).toBeFocused();
});

test('hover can be dismissed, and a held Archive press cannot follow a moving strip', async ({ page }) => {
  await start(page);
  await front(page).hover();
  await expect(toolbar(page)).toHaveCSS('opacity', '1');
  await page.keyboard.press('Escape');
  await expect(toolbar(page)).toHaveCSS('opacity', '0');
  await page.mouse.move(0, 0);
  await front(page).hover();
  const archive = action(page, 'Archive tile');
  await archive.hover();
  await page.mouse.down();
  // The glide can end before a round trip to the test process. Check every
  // moving frame and the DOM change itself, including a very short glide.
  const record = await stage(page).evaluateHandle(node => {
    const counts: number[] = [];
    const sample = () => {
      if (!node.hasAttribute('data-rest')) counts.push(node.querySelectorAll('[role="toolbar"]').length);
    };
    const observer = new MutationObserver(sample);
    observer.observe(node, { attributes: true, attributeFilter: ['data-rest'], childList: true });
    let frame: number;
    const read = () => {
      sample();
      frame = requestAnimationFrame(read);
    };
    read();
    return () => {
      cancelAnimationFrame(frame);
      observer.disconnect();
      return counts;
    };
  });
  await page.mouse.wheel(-240, 0);
  await expect(stage(page)).toHaveAttribute('data-rest', 'studio-tile-4-1-extra');
  const counts = await record.evaluate(stop => stop());
  expect(counts.length).toBeGreaterThan(0);
  expect(Math.max(...counts)).toBe(0);
  await expect(toolbar(page)).toHaveAccessibleName('Actions for picture 3 of 4');
  await page.mouse.up();
  await target(page).press('End');
  await expect(stage(page)).toHaveAttribute('data-rest', ':draft');
  await page.keyboard.press('ArrowLeft');
  await expect(stage(page)).toHaveAttribute('data-rest', latest);
  await expect(toolbar(page)).toHaveAccessibleName('Actions for picture 4 of 4');
  await expect(page.getByRole('button', { name: 'Undo' })).toHaveCount(0);
});

test('both ends of a short quartet keep every action inside the stage under reduced motion', async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await start(page, 844, 390);
  await target(page).focus();
  for (const n of [4, 3, 2, 1]) {
    if (n !== 4) await page.keyboard.press('ArrowLeft');
    await expect(toolbar(page)).toHaveAccessibleName('Actions for picture ' + String(n) + ' of 4');
    await expect(toolbar(page)).toHaveCSS('opacity', '1');
    await expect(toolbar(page)).toHaveCSS('transition-duration', '0s');
    await expect(toolbar(page).getByRole('button')).toHaveCount(7);
    expect(await toolbar(page).evaluate(node => {
      const strip = node.closest('[data-strip]')?.getBoundingClientRect();
      if (!strip) throw new Error('Missing strip');
      const bar = node.getBoundingClientRect();
      return bar.top >= strip.top && bar.bottom <= strip.bottom && bar.left >= strip.left && bar.right <= strip.right;
    })).toBe(true);
  }
});

test.describe('changing input on a touch screen', () => {
  test.use({ hasTouch: true });
  test('a mouse can reveal the row, then a touch on Archive still uses the picture underneath', async ({ page }) => {
    await start(page);
    await front(page).hover();
    await expect(toolbar(page)).toHaveCSS('opacity', '1');
    const archive = await action(page, 'Archive tile').boundingBox();
    if (!archive) throw new Error('Missing archive button');
    await page.touchscreen.tap(archive.x + archive.width / 2, archive.y + archive.height / 2);
    await expect(page.getByRole('dialog', { name: /4 of 4/ })).toBeVisible();
    await expect(stage(page)).toHaveAttribute('data-rest', latest);
    await expect(page.getByRole('button', { name: 'Undo' })).toHaveCount(0);
  });

  test('a tap on the action row after using the keyboard still opens the picture', async ({ page }) => {
    await start(page, 360, 740);
    await target(page).press('ArrowDown');
    await expect(toolbar(page)).toHaveCSS('opacity', '1');
    const area = await toolbar(page).evaluate(node => {
      const frame = node.closest('[data-strip]')?.querySelector('[data-front]')?.getBoundingClientRect();
      if (!frame) throw new Error('Missing front picture');
      const bar = node.getBoundingClientRect();
      const sizes = Array.from(node.querySelectorAll('button'), el => Math.min(el.offsetWidth, el.offsetHeight));
      return { x: frame.left + frame.width / 2, y: bar.top + 10, left: bar.left, right: bar.right, sizes };
    });
    expect(area.left).toBeGreaterThanOrEqual(0);
    expect(area.right).toBeLessThanOrEqual(360);
    expect(Math.min(...area.sizes)).toBeGreaterThanOrEqual(44);
    await page.touchscreen.tap(area.x, area.y);
    await expect(page.getByRole('dialog', { name: /4 of 4/ })).toBeVisible();
    await expect(stage(page)).toHaveAttribute('data-rest', latest);
    await expect(page.getByRole('button', { name: 'Undo' })).toHaveCount(0);
  });
});

test('the text model warning and card dialog return to the picture action that opened them', async ({ page }) => {
  await start(page, 1024, 768, '&noTextModels=1');
  await target(page).press('ArrowDown');
  await page.keyboard.press('ArrowRight');
  await page.keyboard.press('ArrowRight');
  const story = action(page, 'Tell story from image 4');
  await expect(story).toBeFocused();
  await page.keyboard.press('Enter');
  const note = page.getByRole('dialog', { name: 'Tell Story needs a text model.' });
  await expect(note.getByRole('button', { name: 'Close', exact: true })).toBeFocused();
  await page.keyboard.press('Escape');
  await expect(note).toHaveCount(0);
  await expect(story).toBeFocused();
  await page.keyboard.press('ArrowRight');
  const card = action(page, 'Create character card from image 4');
  await expect(card).toBeFocused();
  await page.keyboard.press('Enter');
  const dialog = page.getByRole('dialog', { name: 'Create a character card' });
  await expect(dialog).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(dialog).toHaveCount(0);
  await expect(card).toBeFocused();
});

test('a clip offers Extend and Tell story in place of still-only actions', async ({ page }) => {
  await page.addInitScript(() => { localStorage.setItem('atelier.ui', 'zoetrope'); });
  await page.goto('/e2e/studio/index.html?stripBench=1&video=1&handoffs=1');
  await expect(stage(page)).toHaveAttribute('data-rest', '960');
  await target(page).press('ArrowDown');
  await expect(toolbar(page).getByRole('button', { name: /^Extend video/ })).toBeFocused();
  await expect(toolbar(page).getByRole('button', { name: /^Tell story from video/ })).toBeVisible();
  await expect(toolbar(page).getByRole('button')).toHaveCount(5);
});
