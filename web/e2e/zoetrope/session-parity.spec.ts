import { expect, test, type BrowserContext } from '@playwright/test';
import { SESSION_SCOPE_HEADER } from '@atelier/shared';
import { batches, library, models, promptLibrary } from '../studio/fixture';
import { button, desk, editDraft, prompt, strip } from './deskPage';

// Exercise the real bootstrap, persistence boundary and mutation cache.
// Both pages see one synthetic server, including its response to a pin.
async function install(context: BrowserContext) {
  const first = '00000000-0000-4000-8000-000000000001';
  const next = '00000000-0000-4000-8000-000000000002';
  const picture = batches[3];
  if (!picture) throw new Error('Missing fixture picture');
  let session = first;
  let row = picture;
  let writes = 0;
  let down = false;
  await context.route(url => url.pathname.startsWith('/api/'), route => {
    const req = route.request();
    const path = new URL(req.url()).pathname;
    const headers = { [SESSION_SCOPE_HEADER]: session };
    const reply = (json: unknown, status = 200) => route.fulfill({ json, status, headers });
    if (path === '/api/session') return down ? reply({ error: 'Offline' }, 503) : reply({ cacheScope: session });
    if (path === '/api/models') return reply(models);
    if (path === '/api/history') return reply({ items: [row], nextCursor: null });
    if (path === '/api/history/' + row.id && req.method() === 'PATCH') {
      const body = req.postDataJSON() as { pinned: boolean };
      row = { ...row, pinned: body.pinned };
      writes += 1;
      return reply(row);
    }
    if (path === '/api/collections') return reply(library);
    if (path === '/api/prompts') return reply(promptLibrary);
    return reply({ error: 'Unavailable' }, 404);
  });
  return {
    changeSession() { session = next; row = { ...picture, prompt: 'A new morning' }; },
    online(value: boolean) { down = !value; },
    writes: () => writes,
  };
}

test('the fresh default recovers from a failed startup and resets the desk when the session changes', async ({ context, page }) => {
  const server = await install(context);
  server.online(false);
  await page.goto('/');
  await expect(page.getByRole('heading', { name: 'Atelier unavailable' })).toBeVisible();
  server.online(true);
  await page.getByRole('button', { name: 'Retry' }).click();
  await expect(strip(page)).toHaveAttribute('data-rest', 'studio-tile-4-2');
  await editDraft(page, 'Before the switch');
  await expect(prompt(page)).toHaveValue('Before the switch');
  server.changeSession();
  await page.evaluate(() => { window.dispatchEvent(new Event('focus')); });
  await expect(desk(page).locator('[data-sentence]')).toHaveText('A new morning');
  await button(page, 'Expand composer').click();
  await expect(prompt(page)).toHaveValue('');
  expect(server.writes()).toBe(0);
});

test('a pin made in another tab reaches the open strip without another write', async ({ context, page }) => {
  const server = await install(context);
  const other = await context.newPage();
  try {
    await Promise.all([page.goto('/'), other.goto('/')]);
    await expect(button(page, 'Pin batch')).toBeVisible();
    await button(other, 'Pin batch').click();
    await expect(button(other, 'Unpin batch')).toBeVisible();
    await page.bringToFront();
    await expect(button(page, 'Unpin batch')).toBeVisible();
    expect(server.writes()).toBe(1);
  } finally {
    await other.close();
  }
});

test('the oldest picture survives a failed refresh and Retry picks up the other tab’s pin', async ({ context, page }) => {
  const server = await install(context);
  const other = await context.newPage();
  try {
    await Promise.all([page.goto('/'), other.goto('/')]);
    const reader = strip(page);
    const target = reader.locator('[data-strip-target]');
    await expect(reader).toHaveAttribute('data-rest', 'studio-tile-4-2');
    await target.press('ArrowLeft');
    await expect(reader).toHaveAttribute('data-rest', 'studio-tile-4-1');
    await target.press('ArrowLeft');
    let down = true;
    await page.route(url => url.pathname === '/api/history', route => {
      if (!down) return route.fallback();
      return route.fulfill({ json: { error: 'History unavailable' }, status: 503,
        headers: { [SESSION_SCOPE_HEADER]: '00000000-0000-4000-8000-000000000001' } });
    });
    await button(other, 'Pin batch').click();
    await expect(button(other, 'Unpin batch')).toBeVisible();
    await page.bringToFront();
    const retry = page.getByRole('button', { name: 'Retry', exact: true });
    await expect(retry).toBeVisible();
    await expect(reader).toHaveAttribute('data-rest', 'studio-tile-4-1');
    down = false;
    await retry.click();
    await expect(retry).toHaveCount(0);
    await expect(button(page, 'Unpin batch')).toBeVisible();
    await expect(reader).toHaveAttribute('data-rest', 'studio-tile-4-1');
    await expect(target).toBeFocused();
    expect(server.writes()).toBe(1);
  } finally {
    await other.close();
  }
});
