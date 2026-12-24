import { expect, test, type Page } from '@playwright/test';
import { button, desk, editDraft, openDesk, requests, strip } from './deskPage';

const destination = (page: Page) => desk(page).getByRole('button', { name: /^New pictures go in / });
const scope = (page: Page, name: string) => page.getByRole('button', { name: 'Scope, ' + name, exact: true });
const generated = 'studio-generated-1-tile';

async function expectUnsortedNotice(page: Page) {
  const message = 'Collection unavailable. New pictures are in Unsorted.';
  const displayed = page.locator('[aria-hidden="true"]').getByText(message, { exact: true });
  const spoken = page.locator('[role="status"][aria-live="polite"]').getByText(message, { exact: true });
  await expect(displayed).toHaveCount(1);
  await expect(displayed).toBeVisible();
  await expect(spoken).toHaveCount(1);
  await expect(page.getByText(message, { exact: true })).toHaveCount(2);
}

async function choose(page: Page, name: string) {
  await destination(page).click();
  await page.getByRole('option', { name, exact: true }).click();
  await expect(destination(page)).toHaveAccessibleName('New pictures go in ' + name);
}

test('the sentence selects a destination without moving the picture or forking the draft', async ({ page }) => {
  await openDesk(page);
  await expect(destination(page)).toHaveText('Unsorted');
  await choose(page, 'Campaign studies');
  await expect(desk(page)).toHaveAttribute('data-source', 'front');
  await expect(strip(page)).toHaveAttribute('data-rest', 'studio-tile-4-2');
  await expect(scope(page, 'Unsorted')).toBeVisible();
  expect(await requests(page)).toEqual([]);
  await button(page, 'Generate').click();
  await expect(scope(page, 'Campaign studies')).toBeVisible();
  await expect(strip(page)).toHaveAttribute('data-rest', generated);
  await expect(strip(page).locator('[data-front] img')).toBeVisible();
  expect((await requests(page)).map(r => r.collectionId)).toEqual(['campaign']);
  await scope(page, 'Campaign studies').click();
  await page.getByRole('menuitemradio', { name: /^Unsorted/ }).click();
  await expect(strip(page)).toHaveAttribute('data-rest', 'studio-tile-4-2');
  await expect(strip(page).locator('[data-tile="' + generated + '"]')).toHaveCount(0);
  await expect(destination(page)).toHaveText('Unsorted');
});

test('Generate defaults to the current collection, clears search, and Re-roll keeps the original destination', async ({ page }) => {
  await openDesk(page);
  await scope(page, 'Unsorted').click();
  await page.getByRole('menuitemradio', { name: 'Campaign studies 2' }).click();
  await expect(destination(page)).toHaveText('Campaign studies');
  await page.getByRole('button', { name: 'Search prompts' }).click();
  await page.getByRole('searchbox').fill('coastal');
  await expect(page).toHaveURL(/q=coastal/);
  await expect(strip(page)).toHaveAttribute('data-rest', 'studio-tile-1-2');
  await choose(page, 'Moodboards');
  await button(page, 'Re-roll').press('Enter');
  await expect(page).not.toHaveURL(/q=/);
  await expect(strip(page)).toHaveAttribute('data-rest', generated);
  await expect(destination(page)).toHaveText('Moodboards');
  await expect(scope(page, 'Campaign studies')).toBeVisible();
  await expect(page.locator('[data-strip-target]')).toBeFocused();
  expect((await requests(page)).map(request => request.collectionId)).toEqual(['campaign']);
});

for (const setup of ['legacyDestination=1', 'destinationGoneAfter=0']) {
  test('an unavailable destination reports Unsorted once for ' + setup, async ({ page }) => {
    await openDesk(page, '&' + setup);
    await choose(page, 'Campaign studies');
    await button(page, 'Generate').click();
    await expect(strip(page)).toHaveAttribute('data-rest', generated);
    await expect(scope(page, 'Unsorted')).toBeVisible();
    await expect(destination(page)).toHaveText('Unsorted');
    await expectUnsortedNotice(page);
    expect((await requests(page)).map(r => r.collectionId)).toEqual(['campaign']);
  });
}

test('a sweep binds every item even when the collection disappears mid-queue', async ({ page }) => {
  await openDesk(page, '&destinationGoneAfter=1');
  await editDraft(page, 'A walk in {{var::lighting}}');
  await button(page, 'Done').click();
  await choose(page, 'Campaign studies');
  await desk(page).getByRole('spinbutton').click();
  await page.getByRole('button', { name: 'Queue one of each (3)' }).click();
  await button(page, 'Queue (3)').click();
  await page.getByRole('dialog', { name: 'Roll queue' }).getByRole('button', { name: 'Resume' }).click();
  await expect.poll(async () => (await requests(page)).map(req => req.collectionId))
    .toEqual(['campaign', 'campaign', 'campaign']);
  await expectUnsortedNotice(page);
  await expect(scope(page, 'Unsorted')).toBeVisible();
});

test('Stop keeps every destination visible and Resume honours the original press', async ({ page }) => {
  await openDesk(page, '&aiFillDelay=1600&textModels=1');
  await editDraft(page, 'The coast in {{var::lighting}}, {{ai-fill: describe the sky}}');
  await button(page, 'Done').click();
  await choose(page, 'Campaign studies');
  await desk(page).getByRole('spinbutton').click();
  await page.getByRole('button', { name: 'Queue one of each (3)' }).click();
  const dialog = page.getByRole('dialog', { name: 'Roll queue' });
  await button(page, 'Queue (3)').click();
  await expect(dialog).toContainText('per prompt in Campaign studies');
  await dialog.getByRole('button', { name: 'Resume' }).click();
  await button(page, 'Stop').click();
  await choose(page, 'Moodboards');
  await button(page, 'Queue (3)').click();
  await expect(dialog).toContainText('Saved rolls keep their settings');
  await expect(dialog).toContainText('per prompt in Moodboards');
  await page.setViewportSize({ width: 360, height: 740 });
  await expect(dialog.getByText(/New prompts use .*per prompt in Moodboards/)).toBeInViewport({ ratio: 1 });
  expect(await dialog.evaluate(node => node.scrollWidth <= node.clientWidth)).toBe(true);
  const rows = dialog.getByRole('listitem');
  await expect(rows).toHaveCount(3);
  for (const row of await rows.all()) {
    await expect(row).toHaveAccessibleName(/Campaign studies, The coast/);
    await expect(row).toContainText('Campaign studies');
  }
  await dialog.getByRole('button', { name: 'Resume' }).click();
  await expect.poll(async () => (await requests(page)).map(req => req.collectionId))
    .toEqual(['campaign', 'campaign', 'campaign']);
  await expect(destination(page)).toHaveText('Moodboards');
  await expect(scope(page, 'Campaign studies')).toBeVisible();
});

test('a reload sees work from an unopened collection without putting those pictures in Unsorted', async ({ page }) => {
  // The app normalises the address on startup, while the simulated server
  // still has its jobs when the reader reloads that clean address.
  await page.addInitScript(() => { Object.defineProperty(window, '__studioUnopenedWork', { value: true }); });
  await openDesk(page);
  for (const reload of [false, true]) {
    if (reload) await page.reload();
    await expect(scope(page, 'Unsorted')).toBeVisible();
    await expect(strip(page)).toHaveAttribute('data-rest', 'studio-tile-4-2');
    await expect(strip(page).locator('[data-tile^="campaign-"]')).toHaveCount(0);
    await expect(desk(page).locator('span:not([aria-live])').filter({ hasText: /tile slots in use/ }))
      .toContainText('1 of 1 tile slots in use, 1 queued');
  }
});

test('work remains counted outside its collection and a background completion clears it', async ({ page }) => {
  await openDesk(page);
  const slots = desk(page).locator('span:not([aria-live])').filter({ hasText: /tile slots in use/ });
  const other = desk(page).getByText('Other queues, 1 working, 1 queued', { exact: true });
  await page.evaluate(() => {
    window.__studioMotion?.insert('running-job');
    window.__studioMotion?.insert('waiting-job', 1);
  });
  await expect(slots).toContainText('1 of 1 tile slots in use, 1 queued');
  await expect(other).toHaveCount(0);
  await scope(page, 'Unsorted').click();
  await page.getByRole('menuitemradio', { name: /^Campaign studies/ }).click();
  await expect(scope(page, 'Campaign studies')).toBeVisible();
  await expect(button(page, 'Model')).toHaveText('GPT Image');
  await expect(other).toBeVisible();
  await expect(slots).toHaveCount(0);
  await button(page, 'Model').click();
  await page.getByRole('option', { name: /Test Alpha/ }).click();
  await expect(slots).toContainText('1 of 1 tile slots in use, 1 queued');
  await expect(other).toHaveCount(0);
  await page.evaluate(() => {
    window.__studioMotion?.complete('running-job');
    window.__studioMotion?.complete('waiting-job');
  });
  await expect(slots).toHaveCount(0);
  await expect(desk(page).getByText(/^Other queues/)).toHaveCount(0);
});

test('a later choice survives a pending Enhance and determines the next press', async ({ page }) => {
  await openDesk(page, '&textModels=1');
  await page.evaluate(() => {
    const original = window.fetch.bind(window);
    window.fetch = Object.assign(async (...args: Parameters<typeof fetch>) => {
      const url = args[0] instanceof Request ? args[0].url : String(args[0]);
      if (!url.endsWith('/enhance-prompt')) return original(...args);
      document.documentElement.dataset.writer = 'pending';
      await new Promise(resolve => { window.addEventListener('writer-ready', resolve, { once: true }); });
      return new Response('event: delta\ndata: {"text":"A river at dusk"}\n\nevent: done\ndata: {}\n\n',
        { headers: { 'Content-Type': 'text/event-stream' } });
    }, original);
  });
  await choose(page, 'Campaign studies');
  await button(page, 'Enhance and generate').click();
  await expect(page.locator('html')).toHaveAttribute('data-writer', 'pending');
  await choose(page, 'Moodboards');
  await page.evaluate(() => window.dispatchEvent(new Event('writer-ready')));
  await expect(scope(page, 'Campaign studies')).toBeVisible();
  await expect(strip(page)).toHaveAttribute('data-rest', generated);
  await expect(destination(page)).toHaveText('Moodboards');
  await button(page, 'Generate').click();
  await expect.poll(async () => (await requests(page)).map(r => r.collectionId)).toEqual(['campaign', 'moodboards']);
});

test('Templates returns to the chosen destination at phone width', async ({ page }) => {
  await page.setViewportSize({ width: 360, height: 740 });
  await openDesk(page, '&rollWords=3');
  await choose(page, 'Campaign studies');
  await button(page, 'Templates').click();
  await expect(page.getByText('Editorial portrait', { exact: true })).toBeVisible();
  await page.goBack();
  await expect(scope(page, 'Unsorted')).toBeVisible();
  await expect(destination(page)).toHaveText('Campaign studies');
  await expect(destination(page)).toBeInViewport({ ratio: 1 });
});

test('Retry after Enhance follows the failed picture and keeps the next choice', async ({ page }) => {
  await openDesk(page, '&textModels=1&failFirstGeneration=1');
  await page.evaluate(() => {
    const original = window.fetch.bind(window);
    window.fetch = Object.assign((...args: Parameters<typeof fetch>) => {
      const url = args[0] instanceof Request ? args[0].url : String(args[0]);
      if (!url.endsWith('/enhance-prompt')) return original(...args);
      const data = JSON.stringify({ text: 'Paint the hill at dusk' });
      return Promise.resolve(new Response('event: delta\ndata: ' + data + '\n\nevent: done\ndata: {}\n\n',
        { headers: { 'Content-Type': 'text/event-stream' } }));
    }, original);
  });
  await choose(page, 'Campaign studies');
  await button(page, 'Enhance and generate').click();
  await expect(scope(page, 'Campaign studies')).toBeVisible();
  await expect(strip(page)).toHaveAttribute('data-rest', generated);
  const retry = strip(page).getByRole('button', { name: 'Retry failed tile' });
  await expect(retry).toBeVisible();
  await choose(page, 'Moodboards');
  await retry.click();
  await expect(strip(page)).toHaveAttribute('data-rest', 'studio-generated-2-tile');
  await expect(strip(page).locator('[data-front] img')).toBeVisible();
  await expect(scope(page, 'Campaign studies')).toBeVisible();
  await expect(destination(page)).toHaveText('Moodboards');
  expect((await requests(page)).map(r => [r.collectionId, r.prompt])).toEqual([
    ['campaign', 'Paint the hill at dusk'],
    ['campaign', 'Paint the hill at dusk'],
  ]);
});
