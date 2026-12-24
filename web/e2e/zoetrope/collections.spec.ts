import { expect, test, type Page } from '@playwright/test';

const studio = '/e2e/studio/index.html?editCollections=1';
const direct = studio + '&view=collections';
const desk = (page: Page) => page.getByRole('region', { name: 'Collections' });
const button = (page: Page, name: string) => desk(page).getByRole('button', { name, exact: true });
const more = (page: Page, name: string) => button(page, 'More for ' + name);
const item = (page: Page, name: string) => page.getByRole('menuitem', { name, exact: true });
const field = (page: Page) => page.getByRole('textbox', { name: 'Collection name' });
const requests = (page: Page) => page.evaluate(() => window.__collectionRequests ?? []);
const writes = async (page: Page) => (await requests(page)).filter(request => request.startsWith('DELETE /api/history'));
const campaign = 'Campaign studies';
const mood = 'Moodboards';

async function start(page: Page, width = 1440, url = direct) {
  await page.setViewportSize({ width, height: 900 });
  await page.addInitScript(() => { localStorage.setItem('atelier.ui', 'zoetrope'); });
  await page.goto(url);
}

async function order(page: Page) {
  return desk(page).locator('li[data-kind="collection"] > button:first-of-type').allTextContents();
}

test('Classic never opens the collections manager, including on a switch', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto(direct);
  await expect(page.getByTestId('canvas-scroller')).toBeVisible();
  await expect(page).toHaveURL(/index\.html$/);
  await expect(desk(page)).toHaveCount(0);
  await start(page);
  await expect(button(page, campaign)).toBeVisible();
  await expect(page).toHaveURL(/\?view=collections$/);
  await page.getByRole('button', { name: 'Open menu' }).click();
  await page.getByRole('menuitem', { name: 'Back to the old look' }).click();
  await expect(page.getByTestId('canvas-scroller')).toBeVisible();
  await expect(page).toHaveURL(/index\.html$/);
});

test('scopes load near the viewport and keyboard selection opens the chosen picture', async ({ page }) => {
  await start(page, 1440, direct + '&moreCollections=32');
  const pictures = desk(page).getByRole('button', { name: /^Open Campaign studies,/ });
  await expect(pictures).toHaveAccessibleName(/picture 4 of 4/);
  const last = button(page, 'Study 31');
  await expect(last).toBeAttached();
  expect((await requests(page)).some(request => request.includes('collectionId=scope-31'))).toBe(false);
  // Approach without revealing the row. The preload band belongs to the
  // scrolling region, whose clip is inside the browser viewport.
  await last.evaluate(node => {
    const region = node.closest('section');
    const row = node.closest('li');
    if (!region || !row) throw new Error('Missing collection row or scrolling region');
    region.scrollTop += row.getBoundingClientRect().top - region.getBoundingClientRect().bottom - 50;
  });
  await expect.poll(async () => (await requests(page)).some(request => request.includes('collectionId=scope-31'))).toBe(true);
  await expect(last).not.toBeInViewport();
  await expect(desk(page).getByRole('button', { name: /^Open Study 31,/ })).toBeAttached();
  await last.scrollIntoViewIfNeeded();
  await expect(desk(page).getByRole('button', { name: /^Open Study 31,/ })).toBeVisible();
  expect((await requests(page)).some(request => request.includes('collectionId=scope-31'))).toBe(true);
  await button(page, campaign).scrollIntoViewIfNeeded();
  await pictures.focus();
  await page.keyboard.press('ArrowLeft');
  await page.keyboard.press('ArrowLeft');
  await expect(pictures).toHaveAccessibleName(/picture 2 of 4/);
  await page.keyboard.press('Enter');
  await expect(page).toHaveURL(/\?c=campaign$/);
  await expect(page.locator('[data-feed-tile="studio-tile-1-2"]')).toBeInViewport({ ratio: 0.6 });
});

test('Back restores the search, New collection focuses a blank name, and edits and delete keep their target', async ({ page }) => {
  await start(page, 1440, studio + '&q=brass');
  // An open search moves the page links into the Menu.
  await page.getByRole('button', { name: 'Open menu' }).click();
  await page.getByRole('menuitemradio', { name: 'Collections' }).click();
  await expect(page).toHaveURL(/\?view=collections$/);
  await expect(button(page, 'Archive all')).toBeVisible();
  await page.goBack();
  await expect(page).toHaveURL(/\?q=brass$/);
  await expect(page.getByRole('searchbox', { name: 'Search prompts' })).toHaveValue('brass');
  await page.getByRole('button', { name: 'Scope, Unsorted' }).click();
  await item(page, 'New collection').click();
  await expect(field(page)).toBeFocused();
  await field(page).fill('Night studies');
  await field(page).press('Enter');
  await expect(button(page, 'Night studies')).toBeVisible();
  await more(page, 'Night studies').click();
  await expect(item(page, 'Archive all')).toHaveCount(0);
  await item(page, 'Rename').click();
  await expect(field(page)).toBeFocused();
  await field(page).fill('Winter studies');
  await field(page).press('Enter');
  await expect(button(page, 'Winter studies')).toBeVisible();
  await more(page, 'Winter studies').click();
  await item(page, 'Rename').click();
  await field(page).fill('Cancelled name');
  await field(page).press('Escape');
  await expect(button(page, 'Winter studies')).toBeFocused();
  await more(page, 'Winter studies').click();
  await item(page, 'Delete collection').click();
  const confirm = page.getByRole('dialog', { name: 'Delete “Winter studies”?' });
  await expect(confirm.getByRole('button', { name: 'Cancel' })).toBeFocused();
  await confirm.getByRole('button', { name: 'Delete collection' }).click();
  await expect(button(page, 'Winter studies')).toHaveCount(0);
  await expect(button(page, mood)).toBeFocused();
  await expect.poll(() => order(page)).toEqual([campaign, mood]);
});

test.describe('editing a collection name by touch', () => {
  test.use({ hasTouch: true });

  test('Cancel abandons create and rename without a blur committing either name', async ({ page }) => {
    await start(page, 360);
    for (const creating of [true, false]) {
      const opener = button(page, creating ? 'New collection' : campaign);
      if (creating) await opener.tap();
      else {
        await more(page, campaign).tap();
        await item(page, 'Rename').tap();
      }
      await expect(field(page)).toBeFocused();
      await field(page).fill('Changed name');
      const cancel = button(page, creating ? 'Cancel new collection' : 'Cancel rename');
      await expect(cancel).toBeInViewport({ ratio: 1 });
      const rect = await cancel.boundingBox();
      expect(rect?.height).toBeGreaterThanOrEqual(44);
      expect(rect?.width).toBeGreaterThanOrEqual(44);
      await cancel.tap();
      await expect(field(page)).toHaveCount(0);
      await expect(creating ? opener : more(page, campaign)).toBeFocused();
      await expect.poll(() => order(page)).toEqual([campaign, mood]);
      expect((await requests(page)).filter(line => /^(POST|PATCH) /.test(line))).toEqual([]);
    }
  });
});

test('blurring an empty collection name abandons creation and rename', async ({ page }) => {
  await start(page);
  for (const creating of [true, false]) {
    const opener = button(page, creating ? 'New collection' : campaign);
    if (creating) await opener.click();
    else {
      await more(page, campaign).click();
      await item(page, 'Rename').click();
    }
    await field(page).fill('   ');
    await field(page).blur();
    await expect(field(page)).toHaveCount(0);
    await expect(opener).toBeFocused();
    expect((await requests(page)).filter(line => /^(POST|PATCH) /.test(line))).toEqual([]);
  }
});

test('keyboard and drag use the same order and send the new sequence', async ({ page }) => {
  await start(page);
  await button(page, campaign).press('Alt+ArrowDown');
  await expect.poll(() => order(page)).toEqual([mood, campaign]);
  await expect.poll(async () => (await requests(page)).filter(line => line.startsWith('PUT ')).length).toBe(1);
  const grip = desk(page).locator('li[data-kind="collection"] > span[aria-hidden]').last();
  const to = await button(page, mood).boundingBox();
  const from = await grip.boundingBox();
  if (!from || !to) throw new Error('Missing grip or target');
  await page.mouse.move(from.x + from.width / 2, from.y + from.height / 2);
  await page.mouse.down();
  await page.mouse.move(to.x + 5, to.y + 2, { steps: 12 });
  await page.mouse.up();
  await expect.poll(() => order(page)).toEqual([campaign, mood]);
  await expect.poll(async () => (await requests(page)).filter(line => line.startsWith('PUT ')).length).toBe(2);
});

for (const width of [1440, 390]) {
  test('archive confirmation survives a history change and deletes only its captured scope at ' + String(width), async ({ page }) => {
    await start(page, width, studio + '&c=moodboards');
    if (width === 390) {
      await page.getByRole('button', { name: 'Open menu' }).click();
      await page.getByRole('menuitemradio', { name: 'Collections' }).click();
    } else await page.getByRole('button', { name: 'Collections', exact: true }).click();
    await expect(button(page, 'Pinned')).toBeVisible();
    await expect(more(page, 'Pinned')).toHaveCount(0);
    await more(page, campaign).click();
    await item(page, 'Archive all').click();
    const confirm = page.getByRole('dialog', { name: 'Archive all in “Campaign studies”?' });
    await expect(confirm.getByText(/still being made are cancelled/)).toBeVisible();
    await expect(confirm.getByRole('button', { name: 'Cancel' })).toBeFocused();
    await page.goBack();
    await expect(page).toHaveURL(/\?c=moodboards$/);
    await expect(confirm).toBeVisible();
    expect(await writes(page)).toHaveLength(0);
    await confirm.getByRole('button', { name: 'Archive all' }).click();
    await expect.poll(() => writes(page)).toEqual(['DELETE /api/history?collectionId=campaign']);
    const message = 'Archived everything in Campaign studies';
    await expect(page.locator('[aria-hidden="true"]').getByText(message, { exact: true })).toBeVisible();
    const announcement = page.locator('[role="status"][aria-live="polite"]').filter({ hasText: message });
    await expect(announcement).toHaveCount(1);
    await expect(announcement).toContainText(message);
    await expect(page.locator('[data-feed-tile="studio-tile-3-1"]')).toBeVisible();
    await page.goForward();
    await expect(more(page, campaign)).toBeVisible();
    await expect(desk(page).getByRole('button', { name: /^Open Moodboards,/ })).toBeVisible();
    await expect(desk(page).getByRole('button', { name: /^Open Unsorted,/ })).toBeVisible();
    await expect(desk(page).getByRole('button', { name: /^Open Campaign studies,/ })).toHaveCount(0);
    await more(page, campaign).click();
    await expect(item(page, 'Archive all')).toHaveCount(0);
    await page.keyboard.press('Escape');
    await expect(more(page, campaign)).toBeFocused();
    await button(page, 'Archive all').click();
    await page.getByRole('dialog', { name: 'Archive all in “Unsorted”?' }).getByRole('button', { name: 'Cancel' }).click();
    await expect(page.getByRole('dialog')).toHaveCount(0);
    expect(await writes(page)).toHaveLength(1);
  });

  test('responsive strips, menu reorder and row-local busy state at ' + String(width), async ({ page }, info) => {
    await start(page, width, direct + '&writeDelay=1200&longCollection=1');
    const long = 'W'.repeat(64);
    await expect(button(page, long)).toBeVisible();
    await expect(desk(page).getByRole('button', { name: /^Open W/ })).toHaveAccessibleName(/picture 4 of 4/);
    await page.evaluate(() => document.fonts.ready.then(() => undefined));
    expect(await desk(page).evaluate(node => node.scrollWidth <= node.clientWidth)).toBe(true);
    await page.screenshot({ path: info.outputPath('collections-' + String(width) + '.png'), animations: 'disabled' });
    await more(page, mood).click();
    await item(page, 'Move up').click();
    await expect.poll(() => order(page)).toEqual([mood, long]);
    await more(page, mood).click();
    await item(page, 'Archive all').click();
    await page.getByRole('dialog', { name: 'Archive all in “Moodboards”?' }).getByRole('button', { name: 'Archive all' }).click();
    await expect(desk(page).getByText('Archiving…')).toBeVisible();
    await expect(more(page, long)).toBeEnabled();
    await expect(desk(page).getByText('Archiving…')).toHaveCount(0);
    await expect(button(page, mood)).toBeFocused();
    await expect.poll(() => writes(page)).toEqual(['DELETE /api/history?collectionId=moodboards']);
  });
}

test('Tab stays inside the name edit until Cancel loses focus', async ({ page, browserName }) => {
  // Native keyboard navigation to buttons in macOS WebKit uses Option+Tab.
  const tab = browserName === 'webkit' ? 'Alt+Tab' : 'Tab';
  await start(page);
  await more(page, campaign).click();
  await item(page, 'Rename').click();
  await field(page).fill('Blue sky');
  const cancel = button(page, 'Cancel rename');
  await field(page).press(tab);
  await expect(cancel).toBeFocused();
  await cancel.press('Shift+' + tab);
  await expect(field(page)).toBeFocused();
  expect((await requests(page)).filter(line => line.startsWith('PATCH '))).toEqual([]);
  await field(page).press(tab);
  await cancel.press(tab);
  await expect(button(page, 'Blue sky')).toBeVisible();
  await expect(button(page, 'Blue sky')).not.toBeFocused();
  await expect(desk(page).getByRole('button', { name: /^Open Blue sky,/ })).toBeFocused();
  expect((await requests(page)).filter(line => line.startsWith('PATCH '))).toHaveLength(1);
});
