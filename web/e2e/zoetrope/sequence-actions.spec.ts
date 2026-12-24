import { expect, test, type Page } from '@playwright/test';
import { openDesk, strip } from './deskPage';

async function more(page: Page, name: string) {
  await page.getByRole('button', { name: 'More actions', exact: true }).click();
  await page.getByRole('menuitem', { name, exact: true }).click();
}

async function actions(page: Page) {
  return page.evaluateHandle(() => {
    const original = window.fetch.bind(window);
    const calls: string[] = [];
    window.fetch = Object.assign((...args: Parameters<typeof fetch>) => {
      const url = args[0] instanceof Request ? args[0].url : String(args[0]);
      const path = new URL(url, location.href).pathname;
      if (!path.startsWith('/api/sequences/') && !path.startsWith('/api/stories/')) return original(...args);
      calls.push((args[1]?.method ?? 'GET') + ' ' + path);
      if (path === '/api/sequences/strip-sequence/master' && window.__stripMaster) {
        return Promise.resolve(new Response(window.__stripMaster));
      }
      if (path === '/api/sequences/strip-sequence/tail') return Promise.resolve(new Response(null, { status: 204 }));
      if (path === '/api/stories/held-story/cancel') return Promise.resolve(Response.json({ inflightBatchId: null }));
      return Promise.reject(new Error('Unexpected story or sequence request'));
    }, original);
    return calls;
  });
}

test('the sequence menu plays, downloads and confirms before discarding the right tail', async ({ page }) => {
  await page.route('**/sequences/strip-sequence/master*', async route => {
    const data = await page.evaluate(async () => {
      if (!window.__stripMaster) throw new Error('Missing master');
      return Array.from(new Uint8Array(await window.__stripMaster.arrayBuffer()));
    });
    const body = Buffer.from(data);
    const range = /^bytes=(\d+)-(\d*)$/.exec(route.request().headers().range ?? '');
    if (!range) return route.fulfill({ contentType: 'video/mp4', body });
    const start = Number(range[1]);
    const end = Math.min(range[2] ? Number(range[2]) : body.length - 1, body.length - 1);
    await route.fulfill({
      status: 206, contentType: 'video/mp4', body: body.subarray(start, end + 1),
      headers: { 'Accept-Ranges': 'bytes', 'Content-Range': `bytes ${start}-${end}/${body.length}` },
    });
  });
  await page.goto('/e2e/studio/index.html?defaultLook=1&stripBench=1&video=1&handoffs=1&sequence=actions');
  await expect(strip(page)).toHaveAttribute('data-rest', '960');
  const sent = await actions(page);
  await more(page, 'Play master');
  const viewer = page.getByRole('dialog', { name: /Sequence master preview/ });
  await expect(viewer.locator('video')).toHaveAttribute('src', /strip-sequence\/master/);
  await expect.poll(() => viewer.locator('video').evaluate(video => (video as HTMLVideoElement).readyState)).toBeGreaterThan(0);
  await viewer.getByRole('button', { name: 'Close lightbox' }).click();
  await expect(viewer).toHaveCount(0);
  const started = page.waitForEvent('download');
  await more(page, 'Download master');
  const download = await started;
  expect(download.suggestedFilename()).toMatch(/-sequence\.mp4$/);
  expect(await download.failure()).toBeNull();
  const master = 'GET /api/sequences/strip-sequence/master';
  await more(page, 'Discard tail');
  const dialog = page.getByRole('dialog', { name: 'Discard sequence tail?' });
  await expect(dialog).toBeVisible();
  expect(await sent.jsonValue()).toEqual([master]);
  await dialog.getByRole('button', { name: 'Discard tail' }).click();
  await expect.poll(() => sent.jsonValue()).toEqual([master, 'DELETE /api/sequences/strip-sequence/tail']);
  await expect(page.getByRole('status').filter({ hasText: 'Tail discarded' })).toBeVisible();
});

test('Cancel story stops the story behind the displayed picture', async ({ page }) => {
  await openDesk(page, '&video=1');
  const sent = await actions(page);
  await page.evaluate(() => {
    const fields = {
      prompt: 'A lantern in the fog',
      story: { id: 'held-story', status: 'rendering', segmentIndex: 0, segmentCount: 2, logline: 'At sea', etaMs: 12000 },
    };
    window.__studioMotion?.insert('in-progress', undefined, fields);
  });
  await page.getByRole('button', { name: 'Newer pictures' }).click();
  await expect(strip(page)).toHaveAttribute('data-rest', 'in-progress-tile');
  await more(page, 'Cancel story');
  await expect.poll(() => sent.jsonValue()).toEqual(['POST /api/stories/held-story/cancel']);
  await expect(page.getByRole('status').filter({ hasText: 'Story canceled' })).toBeVisible();
});
