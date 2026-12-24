import { expect, test, type Page } from '@playwright/test';

const newest = 'studio-tile-4-2';
const prior = 'studio-tile-4-1';
const strip = (page: Page) => page.locator('[data-strip]');
const target = (page: Page) => page.locator('[data-strip-target]');
const viewer = (page: Page) => page.getByRole('dialog', { name: /Image preview|Reference image preview/ });
const story = (page: Page) => viewer(page).getByRole('button', { name: 'Tell story from this image' });
const card = (page: Page) => viewer(page).getByRole('button', { name: 'Create character card from this image' });
const archive = (page: Page) => viewer(page).getByRole('button', { name: 'Archive expanded image' });

async function start(page: Page, params = '', width = 1440, height = 900, reduced = false) {
  await page.setViewportSize({ width, height });
  await page.emulateMedia({ reducedMotion: reduced ? 'reduce' : 'no-preference' });
  await page.addInitScript(() => { localStorage.setItem('atelier.ui', 'zoetrope'); });
  await page.goto('/e2e/studio/index.html?writable=1&batches=8&modalMotion=1' + params);
  await expect(strip(page)).toHaveAttribute('data-rest', newest);
  await page.evaluate(async () => { await document.fonts.ready; });
}

async function references(page: Page) {
  await page.route('**/api/uploads/studio-ref-*', route => route.fulfill({
    contentType: 'image/svg+xml',
    body: '<svg xmlns="http://www.w3.org/2000/svg" width="32" height="32"><path fill="#897" d="M0 0h32v32H0z"/></svg>',
  }));
}

async function open(page: Page) {
  await target(page).press('Enter');
  await expect(viewer(page)).toBeVisible();
  await expect(archive(page)).toBeVisible();
}

async function returned(page: Page, id: string) {
  await expect(viewer(page)).toHaveCount(0);
  await expect(strip(page)).toHaveAttribute('data-rest', id);
  await expect(target(page)).toBeFocused();
}

// Check the browser's real transform endpoints against the resting slit,
// even on a short exit. No animation clock or event is replaced.
async function observeMotion(page: Page) {
  await page.evaluate(() => {
    const seen = new Set<Animation>();
    const sample = () => {
      const frame = document.querySelector<HTMLElement>('dialog [data-picture]');
      const slit = document.querySelector('[data-strip] [data-front]');
      const dialog = frame?.closest('dialog');
      if (frame && slit && dialog) {
        const phase = dialog.dataset.closing ? 'exit' : 'entry';
        if (dialog.getAnimations().some(animation => animation instanceof CSSTransition && animation.transitionProperty === 'opacity')) {
          sessionStorage.setItem(phase + '-fade', 'yes');
        }
        for (const animation of frame.getAnimations()) {
          if (seen.has(animation) || !(animation.effect instanceof KeyframeEffect)) continue;
          seen.add(animation);
          const frames = animation.effect.getKeyframes();
          const transform = frames.at(phase === 'entry' ? 0 : -1)?.transform;
          if (typeof transform !== 'string' || transform === 'none') continue;
          const destination = new DOMMatrix(transform);
          const current = new DOMMatrix(getComputedStyle(frame).transform);
          const box = frame.getBoundingClientRect();
          const end = slit.getBoundingClientRect();
          const error = Math.max(
            Math.abs(box.left + box.width / 2 - current.e + destination.e - end.left - end.width / 2),
            Math.abs(box.top + box.height / 2 - current.f + destination.f - end.top - end.height / 2),
            Math.abs(box.width / current.a * destination.a - end.width),
            Math.abs(box.height / current.d * destination.d - end.height),
          );
          sessionStorage.setItem(phase + '-travel', String(error));
          sessionStorage.setItem(phase + '-tile', slit.getAttribute('data-tile') ?? '');
        }
      }
      requestAnimationFrame(sample);
    };
    requestAnimationFrame(sample);
  });
}

test('grows from the opener, steps in place and shrinks to the new picture after resize', async ({ page }) => {
  await start(page);
  await observeMotion(page);
  await open(page);
  await expect.poll(() => page.evaluate(() => sessionStorage.getItem('entry-tile'))).toBe(newest);
  expect(await page.evaluate(() => Number(sessionStorage.getItem('entry-travel')))).toBeLessThan(1);
  await expect(story(page)).toHaveCount(0);
  await expect(card(page)).toHaveCount(0);
  await page.keyboard.press('ArrowLeft');
  await expect(strip(page)).toHaveAttribute('data-rest', prior);
  await expect(viewer(page)).toHaveAccessibleName(/1 of 2/);
  await page.setViewportSize({ width: 1024, height: 768 });
  await viewer(page).getByRole('button', { name: 'Next image' }).click();
  await expect(strip(page)).toHaveAttribute('data-rest', newest);
  await viewer(page).getByRole('button', { name: 'Previous image' }).click();
  await expect(strip(page)).toHaveAttribute('data-rest', prior);
  await page.keyboard.press('Escape');
  await returned(page, prior);
  expect(await page.evaluate(() => sessionStorage.getItem('exit-tile'))).toBe(prior);
  expect(await page.evaluate(() => Number(sessionStorage.getItem('exit-travel')))).toBeLessThan(1);
});

test('reduced motion fades without travel in either direction', async ({ page }) => {
  await start(page, '', 390, 844, true);
  await observeMotion(page);
  await open(page);
  await expect.poll(() => page.evaluate(() => sessionStorage.getItem('entry-fade'))).toBe('yes');
  // Closed before it has appeared, the viewer has nothing to fade.
  await expect(viewer(page)).toHaveCSS('opacity', '1');
  await page.keyboard.press('ArrowLeft');
  await expect(strip(page)).toHaveAttribute('data-rest', prior);
  await page.keyboard.press('Escape');
  await returned(page, prior);
  expect(await page.evaluate(() => sessionStorage.getItem('exit-fade'))).toBe('yes');
  expect(await page.evaluate(() => ['entry-travel', 'exit-travel'].map(key => sessionStorage.getItem(key)))).toEqual([null, null]);
});

test('archive returns to a surviving sibling, then hands off the removed batch and undoes', async ({ page }) => {
  await start(page);
  await open(page);
  await archive(page).click();
  await returned(page, prior);
  const undo = page.getByRole('button', { name: 'Undo' });
  await expect(undo).toHaveCount(1);
  await open(page);
  await expect(viewer(page)).toHaveAccessibleName(/1 of 1/);
  await archive(page).click();
  await returned(page, 'studio-extra-tile-8-2');
  // Both the individual and batch archives have an Undo. The second
  // only appears when the batch write has finished.
  await expect(undo).toHaveCount(2);
  await undo.last().click();
  await expect(strip(page)).toHaveAttribute('data-rest', prior);
  await expect(target(page)).toBeFocused();
});

test('a late story source cannot take over a different picture', async ({ page }) => {
  await start(page, '&video=1&handoffs=1&writeDelay=1200');
  await open(page);
  await story(page).click();
  await expect(story(page)).toHaveAttribute('aria-busy', 'true');
  await page.keyboard.press('ArrowLeft');
  await expect(strip(page)).toHaveAttribute('data-rest', prior);
  await expect(story(page)).toHaveAttribute('aria-busy', 'true');
  await expect(story(page)).toBeEnabled();
  await expect(page.getByRole('dialog', { name: 'Tell Story' })).toHaveCount(0);
  await page.keyboard.press('Escape');
  await returned(page, prior);
});

test('story and character actions replace the viewer with their own dialog', async ({ page }) => {
  await start(page, '&video=1&handoffs=1');
  await open(page);
  await expect(viewer(page).getByRole('button', { name: 'Edit from this image' })).toBeVisible();
  await expect(viewer(page).getByRole('button', { name: 'Animate this image' })).toBeVisible();
  await expect(card(page)).toBeVisible();
  await story(page).click();
  await expect(page.getByRole('dialog', { name: 'Tell Story' })).toBeVisible();
  await expect(viewer(page)).toHaveCount(0);
  await page.keyboard.press('Escape');
  await expect(page.getByRole('dialog')).toHaveCount(0);
  await open(page);
  await card(page).click();
  await expect(page.getByRole('dialog', { name: 'Create a character card' })).toBeVisible();
  await expect(viewer(page)).toHaveCount(0);
});

for (const [width, height] of [[360, 740], [844, 390], [1440, 900]] as const) {
  test(`reference strip, complete toolbar and nested model warning at ${width} × ${height}`, async ({ page }) => {
    await references(page);
    await start(page, '&video=1&handoffs=1&noTextModels=1&refs=1&refCount=12', width, height);
    await open(page);
    await page.keyboard.press('ArrowLeft');
    const reference = viewer(page).getByRole('button', { name: 'View reference image 1 of 12', exact: true });
    await expect(reference).toBeVisible();
    await expect(card(page)).toBeVisible();
    // Measure the picture where it comes to rest.
    await expect.poll(() => viewer(page).locator('[data-picture]').evaluate(node => node.getAnimations().length)).toBe(0);
    const geometry = await viewer(page).evaluate(dialog => {
      const picture = dialog.querySelector('[data-picture]')?.getBoundingClientRect();
      const dock = dialog.querySelector('[data-slot="dims"]')?.closest('[data-media]');
      if (!picture || !dock) throw new Error('Missing media or toolbar');
      return {
        gap: dock.getBoundingClientRect().top - picture.bottom,
        height: picture.height,
        small: Array.from(dialog.querySelectorAll('button')).filter(button => {
          const box = button.getBoundingClientRect();
          return box.width < 43.5 || box.height < 43.5;
        }).length,
        clipped: Array.from(dock.querySelectorAll('button:not([aria-pressed])')).some(button => {
          const box = button.getBoundingClientRect();
          return box.left < 0 || box.right > innerWidth || box.bottom > innerHeight;
        }),
      };
    });
    expect(geometry.gap).toBeGreaterThanOrEqual(0);
    expect(geometry.height).toBeGreaterThan(60);
    expect(geometry.clipped).toBe(false);
    expect(geometry.small).toBe(0);
    await reference.click();
    await expect(viewer(page)).toHaveAccessibleName(/Reference image/);
    await expect(story(page)).toHaveCount(0);
    await expect(card(page)).toHaveCount(0);
    await page.keyboard.press('ArrowRight');
    await expect(strip(page)).toHaveAttribute('data-rest', newest);
    await story(page).click();
    const note = page.getByRole('dialog', { name: 'Tell Story needs a text model.' });
    await expect(note).toBeVisible();
    await expect(note.getByRole('button', { name: 'Close', exact: true })).toBeFocused();
    await page.keyboard.press('ArrowLeft');
    await expect(strip(page)).toHaveAttribute('data-rest', newest);
    await page.keyboard.press('Escape');
    await expect(note).toHaveCount(0);
    await expect(story(page)).toBeFocused();
    await page.keyboard.press('Escape');
    await returned(page, newest);
  });
}

test.describe('touch viewer', () => {
  test.use({ hasTouch: true, isMobile: true });
  for (const [width, height] of [[360, 740], [844, 390]] as const) {
    test(`all actions stay reachable at ${width} × ${height} with twelve references`, async ({ page }) => {
      await references(page);
      await start(page, '&video=1&handoffs=1&refs=1&refCount=12', width, height);
      const front = strip(page).locator('[data-front]');
      const box = await front.boundingBox();
      if (!box) throw new Error('Missing front picture');
      await page.touchscreen.tap(box.x + box.width / 2, box.y + box.height / 2);
      await viewer(page).getByRole('button', { name: 'Previous image' }).tap();
      await expect(viewer(page).getByRole('button', { name: 'View reference image 12 of 12' })).toBeVisible();
      await expect(card(page)).toBeVisible();
      await expect.poll(() => viewer(page).evaluate(dialog => {
        const picture = dialog.querySelector('[data-picture]')?.getBoundingClientRect();
        const dock = dialog.querySelector('[data-slot="dims"]')?.closest('[data-media]');
        if (!picture || !dock || picture.height < 60 || picture.bottom > dock.getBoundingClientRect().top) return ['media'];
        return Array.from(dialog.querySelectorAll('button:not([aria-hidden="true"])')).flatMap(button => {
          const rect = button.getBoundingClientRect();
          const ref = button.hasAttribute('aria-pressed') && !button.hasAttribute('data-slot');
          const clipped = rect.top < 0 || rect.bottom > innerHeight || (!ref && (rect.left < 0 || rect.right > innerWidth));
          return clipped || rect.width < 44 || rect.height < 44 ? [button.getAttribute('aria-label')] : [];
        });
      })).toEqual([]);
      await viewer(page).getByRole('button', { name: 'Close lightbox' }).tap();
      await returned(page, prior);
    });
  }
});
