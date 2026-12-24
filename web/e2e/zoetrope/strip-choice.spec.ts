import { expect, test, type Page } from '@playwright/test';
import type { useAtelierStore as Store } from '../../src/store/atelier';
import { batches } from '../studio/fixture';

const strip = (page: Page) => page.locator('[data-strip]');
const target = (page: Page) => page.locator('[data-strip-target]');
const action = (page: Page, name: string) => page.getByRole('button', { name, exact: true });
const latest = 'studio-tile-4-2';

async function start(page: Page, params = '') {
  await page.addInitScript(() => { localStorage.setItem('atelier.ui', 'zoetrope'); });
  await page.goto('/e2e/studio/index.html?modalMotion=1&batches=4&writable=1&generate=1&generateDelay=0&generateFinish=90' + params);
  await expect(strip(page)).toHaveAttribute('data-rest', latest);
}

async function queue(page: Page, state: 'following' | 'accepted') {
  await page.evaluate(async step => {
    const path = '/src/store/atelier.ts';
    const { useAtelierStore } = await import(/* @vite-ignore */ path) as { useAtelierStore: typeof Store };
    if (step === 'following') useAtelierStore.getState().followSubmissions(true);
    else {
      window.__studioMotion?.insert('queued');
      useAtelierStore.getState().noteSubmission('queued');
    }
  }, state);
}

test('a picture chosen in Collections wins over a local acceptance while away', async ({ page }) => {
  await start(page, '&editCollections=1');
  await queue(page, 'following');
  await action(page, 'Collections').click();
  const pictures = page.getByRole('button', { name: /^Open Unsorted,/ });
  await expect(pictures).toBeVisible();
  await queue(page, 'accepted');
  await pictures.press('ArrowLeft');
  await pictures.press('Enter');
  await expect(strip(page).locator('[data-tile="queued-tile"]')).toHaveCount(1);
  await expect(strip(page)).toHaveAttribute('data-rest', 'studio-tile-4-1');
});

test('keyboard Re-roll keeps the reader available to the next arrow', async ({ page }) => {
  await start(page);
  await action(page, 'Re-roll').press('Enter');
  await expect(strip(page)).toHaveAttribute('data-rest', 'studio-generated-1-tile');
  await expect(target(page)).toBeFocused();
  await page.keyboard.press('ArrowLeft');
  await expect(strip(page)).toHaveAttribute('data-rest', latest);
});

for (const kind of ['warning', 'story', 'card']) {
  test('a later roll preserves the picture ' + kind + ' and its opener', async ({ page }) => {
    await start(page, '&video=1&handoffs=1' + (kind === 'warning' ? '&noTextModels=1' : ''));
    await queue(page, 'following');
    await target(page).press('ArrowDown');
    const opener = action(page, kind === 'card' ? 'Create character card from image 2' : 'Tell story from image 2');
    await opener.press('Enter');
    const name = kind === 'warning' ? 'Tell Story needs a text model.' : kind === 'story' ? 'Tell Story' : 'Create a character card';
    const dialog = page.getByRole('dialog', { name, exact: true });
    await expect(dialog).toBeVisible();
    await queue(page, 'accepted');
    await expect(strip(page).locator('[data-tile="queued-tile"]')).toHaveCount(1);
    await expect(strip(page)).toHaveAttribute('data-rest', latest);
    await expect(dialog).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(dialog).toHaveCount(0);
    await expect(opener).toBeFocused();
    await expect(action(page, 'Newer pictures')).toBeVisible();
  });
}

test.describe('viewer touch', () => {
  test.use({ hasTouch: true, isMobile: true, viewport: { width: 390, height: 844 } });
  for (const motion of ['reduce', 'no-preference'] as const) {
    test('a tap near the top leaves the viewer open with ' + motion, async ({ page }) => {
      await page.emulateMedia({ reducedMotion: motion });
      await start(page);
      const point = await strip(page).evaluate(node => {
        const front = node.querySelector('[data-front]')?.getBoundingClientRect();
        if (!front) throw new Error('Missing picture');
        return { x: front.x + front.width / 2, y: node.getBoundingClientRect().top + 8 };
      });
      await page.touchscreen.tap(point.x, point.y);
      const close = action(page, 'Close lightbox');
      await expect(close).toBeVisible();
      // Include synthesized mouse events and the complete exit transition.
      await page.evaluate(() => new Promise<void>(resolve => { setTimeout(resolve, 600); }));
      await expect(close).toBeVisible();
      await close.tap();
      await expect(close).toHaveCount(0);
    });
  }
});

test('the strip and its announcement speak the caption', async ({ page }) => {
  await start(page, '&desk=caption');
  const prompt = batches[2]?.prompt ?? '';
  expect(prompt.length).toBeGreaterThan(0);
  await expect(target(page)).toHaveAccessibleName('Open Picture 2 of 2, ' + prompt.slice(0, 80));
  await expect(strip(page).locator('[data-front]')).toHaveAccessibleName('Picture 2 of 2, ' + prompt.slice(0, 80));
  await expect(page.getByRole('status').filter({ hasText: prompt.slice(0, 80) })).toHaveCount(1);
  await target(page).press('Enter');
  const viewer = page.getByRole('dialog', { name: /preview, 2 of 2/ });
  await expect(viewer).toHaveAccessibleName(new RegExp(prompt.slice(0, 40)));
  await expect(viewer).not.toHaveAccessibleName(/high_level_description/);
});

test('mouse dwell still selects a sibling after Copy', async ({ page }) => {
  await start(page);
  await action(page, 'Copy prompt').click();
  await strip(page).locator('[data-tile="studio-tile-4-1"]').hover();
  await expect(strip(page)).toHaveAttribute('data-rest', 'studio-tile-4-1');
});

test('choosing the active scope keeps the Composer docked', async ({ page }) => {
  await start(page);
  await action(page, 'Atelier').click();
  await expect(action(page, 'Expand composer')).toBeVisible();
  await action(page, 'Scope, Unsorted').click();
  await page.getByRole('menuitemradio', { name: /^Unsorted/ }).click();
  await expect(action(page, 'Expand composer')).toBeVisible();
});

for (const from of ['Pinned', 'Pinned in a collection', 'search']) {
  test('keyboard Re-roll restores the strip after leaving ' + from, async ({ page }) => {
    await start(page, from === 'Pinned' ? '&pinnedUnsorted' : '');
    if (from !== 'search') {
      await action(page, 'Scope, Unsorted').click();
      await page.getByRole('menuitemradio', { name: 'Pinned 1' }).click();
      await expect(strip(page)).toHaveAttribute('data-rest', 'studio-tile-1-2');
    } else {
      await action(page, 'Search prompts').click();
      await page.getByRole('searchbox').fill('courtyard');
      await expect(strip(page).locator('[data-tile="studio-extra-tile-4-2"]')).toHaveCount(0);
    }
    await action(page, 'Re-roll').press('Enter');
    await expect(strip(page)).toHaveAttribute('data-rest', 'studio-generated-1-tile');
    await expect(target(page)).toBeFocused();
    await page.keyboard.press('ArrowLeft');
    if (from === 'Pinned in a collection') {
      await expect(action(page, 'Scope, Campaign studies')).toBeVisible();
      await expect(strip(page)).toHaveAttribute('data-rest', 'studio-tile-2-2');
    } else {
      await expect(action(page, 'Scope, Unsorted')).toBeVisible();
      await expect(strip(page)).toHaveAttribute('data-rest', latest);
    }
  });
}

test('a later roll preserves refusal Details and its opener', async ({ page }) => {
  await start(page, '&moderation=1');
  await page.evaluate(() => {
    window.__studioMotion?.insert('refused');
    window.__studioMotion?.fail('refused', true);
  });
  await action(page, 'Newer pictures').click();
  await expect(strip(page)).toHaveAttribute('data-rest', 'refused-tile');
  await queue(page, 'following');
  const opener = action(page, 'Details');
  await opener.press('Enter');
  const close = action(page, 'Close content check');
  await expect(close).toBeVisible();
  await queue(page, 'accepted');
  await expect(strip(page).locator('[data-tile="queued-tile"]')).toHaveCount(1);
  await expect(strip(page)).toHaveAttribute('data-rest', 'refused-tile');
  await expect(close).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(close).toHaveCount(0);
  await expect(opener).toBeFocused();
});

test('Line up names the row and its pictures from the caption', async ({ page }) => {
  await start(page, '&desk=caption');
  await action(page, 'Line up').click();
  const row = page.locator('section[data-batch-id="studio-batch-4"]');
  const caption = batches[2]?.prompt ?? '';
  expect(caption.length).toBeGreaterThan(0);
  await expect(row.getByRole('heading', { level: 2 })).toContainText(caption);
  await expect(row.getByRole('button', { name: 'Go to picture 2: ' + caption, exact: true })).toHaveCount(1);
});

test('Line up leaves for Collections without mounting a strip', async ({ page }) => {
  await start(page);
  await action(page, 'Line up').click();
  await expect(strip(page)).toHaveCount(0);
  await expect(page.getByTestId('lineup-pictures').first()).toBeVisible();
  await page.evaluate(() => {
    const observer = new MutationObserver(list => {
      for (const change of list) {
        for (const node of change.addedNodes) {
          if (node instanceof Element && (node.matches('[data-strip]') || node.querySelector('[data-strip]'))) {
            document.body.dataset.intermediateStrip = 'yes';
          }
        }
      }
    });
    observer.observe(document.body, { childList: true, subtree: true });
  });
  await action(page, 'Collections').click();
  await expect(page.getByRole('heading', { name: 'Collections', exact: true }).first()).toBeVisible();
  await expect(strip(page)).toHaveCount(0);
  expect(await page.locator('body').getAttribute('data-intermediate-strip')).toBeNull();
});

test('mouse dwell still selects a sibling after Download', async ({ page }) => {
  await start(page);
  await strip(page).locator('[data-front]').hover();
  const download = page.getByRole('toolbar', { name: /Actions for picture/ }).getByRole('button', { name: 'Download tile' });
  await download.click();
  await strip(page).locator('[data-tile="studio-tile-4-1"]').hover();
  await expect(strip(page)).toHaveAttribute('data-rest', 'studio-tile-4-1');
});

test('Generate from Pinned keeps the active editor and the next keystrokes', async ({ page }) => {
  await start(page);
  await action(page, 'Scope, Unsorted').click();
  await page.getByRole('menuitemradio', { name: 'Pinned 1' }).click();
  await expect(strip(page)).toHaveAttribute('data-rest', 'studio-tile-1-2');
  await action(page, 'Expand composer').click();
  const field = page.getByRole('textbox', { name: 'Prompt', exact: true });
  await field.fill('Paper lantern');
  await field.press('Control+Enter');
  await expect(strip(page)).toHaveAttribute('data-rest', 'studio-generated-1-tile');
  await expect(field).toBeFocused();
  await page.keyboard.type(' in snow');
  await expect(field).toHaveValue('Paper lantern in snow');
});

test('the New frame accepts keyboard text on activation', async ({ page }) => {
  await start(page);
  await target(page).press('ArrowRight');
  await expect(strip(page)).toHaveAttribute('data-rest', ':draft');
  await page.keyboard.press('Enter');
  const field = page.getByRole('textbox', { name: 'Prompt', exact: true });
  await expect(field).toBeFocused();
  await page.keyboard.type('Winter');
  await expect(field).toHaveValue('Winter');
});

for (const lineup of [false, true]) {
  test('viewer Tell story returns focus after Escape in ' + (lineup ? 'Line up' : 'the strip'), async ({ page }) => {
    await start(page, '&video=1&handoffs=1');
    if (lineup) await action(page, 'Line up').click();
    const opener = lineup ? page.locator('section[data-batch-id="studio-batch-4"]')
      .getByRole('button', { name: 'Expand tile 2', exact: true }) : target(page);
    await opener.press('Enter');
    await action(page, 'Tell story from this image').press('Enter');
    await expect(page.getByRole('dialog', { name: 'Tell Story', exact: true })).toBeVisible();
    await expect(action(page, 'Close lightbox')).toHaveCount(0);
    await page.keyboard.press('Escape');
    await expect(page.getByRole('dialog')).toHaveCount(0);
    await expect(opener).toBeFocused();
    if (!lineup) {
      await page.keyboard.press('ArrowLeft');
      await expect(strip(page)).toHaveAttribute('data-rest', 'studio-tile-4-1');
    }
  });
}

for (const origin of ['Pinned', 'Pinned in a collection', 'Unsorted']) {
  test('Review Generate again keeps keyboard navigation from ' + origin, async ({ page }) => {
    await start(page, origin === 'Pinned' ? '&review=1&pinnedUnsorted' : '&review=1');
    if (origin !== 'Unsorted') {
      await action(page, 'Scope, Unsorted').click();
      await page.getByRole('menuitemradio', { name: 'Pinned 1' }).click();
      await expect(strip(page)).toHaveAttribute('data-rest', 'studio-tile-1-2');
    }
    await action(page, 'More actions').press('Enter');
    await page.getByRole('menuitem', { name: 'Review Ideogram images' }).press('Enter');
    const review = page.getByRole('dialog', { name: 'Review Ideogram images' });
    await review.getByRole('checkbox', { name: 'Image 1' }).press('Space');
    await review.getByRole('button', { name: 'Generate 1 again' }).press('Enter');
    await expect(review).toHaveCount(0);
    await expect(strip(page)).toHaveAttribute('data-rest', 'studio-generated-1-tile');
    await expect(target(page)).toBeFocused();
    await page.keyboard.press('ArrowLeft');
    if (origin === 'Pinned in a collection') {
      await expect(action(page, 'Scope, Campaign studies')).toBeVisible();
      await expect(strip(page)).toHaveAttribute('data-rest', 'studio-tile-2-2');
    } else {
      await expect(action(page, 'Scope, Unsorted')).toBeVisible();
      await expect(strip(page)).toHaveAttribute('data-rest', latest);
    }
  });
}

test('loading a new scope keeps the previous front and leaves the desk folded', async ({ page }) => {
  await start(page);
  await target(page).press('ArrowLeft');
  await expect(strip(page)).toHaveAttribute('data-rest', 'studio-tile-4-1');
  const held = await page.evaluateHandle(() => {
    const original = window.fetch.bind(window);
    const state = { release: (): void => { throw new Error('No request to release'); }, unfolded: false };
    const composer = document.querySelector('[data-desk]');
    if (composer?.getAttribute('data-source') !== 'front') throw new Error('Expected the front picture');
    const observer = new MutationObserver(() => {
      if (document.querySelector('[data-desk][data-source="draft"], [data-desk] textarea, #atelier-composer:not([data-desk])')) state.unfolded = true;
    });
    observer.observe(document.body, { childList: true, subtree: true, attributes: true, attributeFilter: ['data-source'] });
    window.fetch = Object.assign((...args: Parameters<typeof fetch>) => {
      const [input] = args;
      const url = input instanceof Request ? input.url : String(input);
      if (!url.includes('/api/history?') || !url.includes('pinned=true')) return original(...args);
      return new Promise<Response>(resolve => {
        state.release = () => { resolve(original(...args)); };
      });
    }, original);
    return state;
  });
  await action(page, 'Scope, Unsorted').click();
  await page.getByRole('menuitemradio', { name: 'Pinned 1' }).click();
  await expect(page.locator('[data-stale] [data-strip]')).toBeVisible();
  expect(await held.evaluate(value => value.unfolded)).toBe(false);
  await expect(strip(page)).toHaveAttribute('data-rest', 'studio-tile-4-1');
  await expect(page.locator('[data-desk]')).toHaveAttribute('data-source', 'front');
  await held.evaluate(value => { value.release(); });
  await expect(strip(page)).toHaveAttribute('data-rest', 'studio-tile-1-2');
  await expect(page.locator('[data-desk]')).toHaveAttribute('data-source', 'front');
  expect(await held.evaluate(value => value.unfolded)).toBe(false);
});

test('a followed arrival returns keyboard focus when Cancel goes away', async ({ page }) => {
  await start(page);
  await page.evaluate(() => { window.__studioMotion?.insert('working', 2); });
  await action(page, 'Newer pictures').click();
  await expect(strip(page)).toHaveAttribute('data-rest', 'working-tile');
  const cancel = strip(page).getByRole('button', { name: 'Cancel generation' });
  await cancel.focus();
  await expect(cancel).toBeFocused();
  await queue(page, 'following');
  await queue(page, 'accepted');
  await expect(strip(page)).toHaveAttribute('data-rest', 'queued-tile');
  await expect(target(page)).toBeFocused();
  await page.keyboard.press('ArrowLeft');
  await expect(strip(page)).toHaveAttribute('data-rest', 'working-tile');
});

test.describe('New on a touch phone', () => {
  test.use({ hasTouch: true, isMobile: true });
  for (const width of [360, 390]) {
    test('a tap on New leaves the prompt ready at ' + String(width), async ({ page }) => {
      await page.setViewportSize({ width, height: width === 360 ? 740 : 844 });
      await start(page);
      await target(page).press('ArrowRight');
      await expect(strip(page)).toHaveAttribute('data-rest', ':draft');
      const point = await strip(page).evaluate(node => {
        const front = node.querySelector('[data-front]')?.getBoundingClientRect();
        if (!front) throw new Error('Missing New frame');
        return { x: front.x + front.width / 2, y: node.getBoundingClientRect().top + 8 };
      });
      await page.touchscreen.tap(point.x, point.y);
      const field = page.getByRole('textbox', { name: 'Prompt', exact: true });
      await expect(field).toBeFocused();
      // Include the touch click and the full dock transition.
      await page.evaluate(() => new Promise<void>(resolve => { setTimeout(resolve, 600); }));
      await expect(field).toBeVisible();
      await expect(field).toBeFocused();
      await page.keyboard.type('Winter lake');
      await expect(field).toHaveValue('Winter lake');
    });
  }
});

for (const state of ['finished', 'failed']) {
  test('Cancel returns keyboard focus when a picture ' + state + ' in place', async ({ page }) => {
    await start(page);
    await page.evaluate(() => { window.__studioMotion?.insert('working', 2); });
    await action(page, 'Newer pictures').click();
    await expect(strip(page)).toHaveAttribute('data-rest', 'working-tile');
    const cancel = action(page, 'Cancel generation');
    await cancel.focus();
    await expect(cancel).toBeFocused();
    await page.evaluate(status => {
      if (status === 'finished') window.__studioMotion?.complete('working');
      else window.__studioMotion?.fail('working');
    }, state);
    await expect(cancel).toHaveCount(0);
    await expect(target(page)).toBeFocused();
    await page.keyboard.press('ArrowLeft');
    await expect(strip(page)).toHaveAttribute('data-rest', latest);
  });
}

test('a late acceptance keeps the word menu on the picture being read', async ({ page }) => {
  await start(page, '&fork=words');
  await queue(page, 'following');
  const word = page.getByRole('spinbutton', { name: 'lighting' });
  await word.press('Enter');
  const filter = page.getByRole('dialog').getByRole('textbox');
  await filter.fill('light');
  await queue(page, 'accepted');
  await expect(strip(page).locator('[data-tile="queued-tile"]')).toBeAttached();
  await expect(strip(page)).toHaveAttribute('data-rest', latest);
  await expect(filter).toBeFocused();
  await expect(filter).toHaveValue('light');
  await page.keyboard.press('Escape');
  await expect(word).toBeFocused();
  await expect(action(page, 'Newer pictures')).toBeVisible();
});
