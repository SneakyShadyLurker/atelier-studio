import { expect, test, type Page } from '@playwright/test';
import type { useAtelierStore as Store } from '../../src/store/atelier';

const strip = (page: Page) => page.locator('[data-strip]');
const target = (page: Page) => page.locator('[data-strip-target]');

async function start(page: Page, state: 'idle' | 'ready') {
  await page.addInitScript(() => { localStorage.setItem('atelier.ui', 'zoetrope'); });
  await page.goto('/e2e/studio/index.html?stripBench=1&video=1&handoffs=1&sequence=' + state);
  await expect(strip(page)).toHaveAttribute('data-rest', '960');
}

for (const from of ['toolbar', 'More']) {
  test('Extend survives a change of batch from ' + from, async ({ page }) => {
    await start(page, 'idle');
    const frame = await page.evaluateHandle(() => {
      const original = window.fetch.bind(window);
      const frame = { started: false, release: (): void => { throw new Error('No request to release'); }, signal: null as AbortSignal | null };
      window.fetch = Object.assign((...args: Parameters<typeof fetch>) => {
        const [input, init] = args;
        const url = input instanceof Request ? input.url : String(input);
        if (!url.endsWith('/tiles/960/handoff-frame')) return original(...args);
        frame.started = true;
        frame.signal = init?.signal ?? (input instanceof Request ? input.signal : null);
        return new Promise<Response>(resolve => {
          frame.release = () => { resolve(Response.json({ uploadId: 'source-studio-960' })); };
        });
      }, original);
      return frame;
    });
    if (from === 'toolbar') {
      await target(page).press('ArrowDown');
      await expect(page.getByRole('button', { name: /^Extend video/ })).toBeFocused();
      await page.keyboard.press('Enter');
    } else {
      await page.getByRole('button', { name: 'More actions', exact: true }).click();
      await page.getByRole('menuitem', { name: 'Extend', exact: true }).click();
      await expect(page.getByRole('menu')).toHaveCount(0);
    }
    await expect.poll(() => frame.evaluate(value => value.started)).toBe(true);
    await target(page).press('ArrowLeft');
    await expect(strip(page)).toHaveAttribute('data-rest', '959');
    expect(await frame.evaluate(value => value.signal?.aborted)).toBe(false);
    await frame.evaluate(value => { value.release(); });
    await expect.poll(() => page.evaluate(async () => {
      const path = '/src/store/atelier.ts';
      const { useAtelierStore } = await import(/* @vite-ignore */ path) as { useAtelierStore: typeof Store };
      const { extendsTileId, i2vSourceUploadId } = useAtelierStore.getState().draft;
      return { extendsTileId, i2vSourceUploadId };
    })).toEqual({ extendsTileId: '960', i2vSourceUploadId: 'source-studio-960' });
    await expect(page.getByRole('textbox', { name: 'Motion prompt' })).toBeFocused();
  });
}

test('a ready tail previews the whole master', async ({ page }) => {
  const hold = Promise.withResolvers<undefined>();
  await page.route('**/sequences/strip-sequence/master*', async route => {
    await hold.promise;
    await route.abort();
  });
  try {
    await start(page, 'ready');
    await expect(strip(page).locator('video')).toHaveAttribute('src', /\/sequences\/strip-sequence\/master/);
  } finally {
    hold.resolve(undefined);
  }
});
