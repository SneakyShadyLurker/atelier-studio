import { expect, test } from '@playwright/test';

test.use({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true, deviceScaleFactor: 3 });

// This page boots the real session entry. Only these vertical feed and
// sidebar scenarios require the old look, including after a reload.
test.beforeEach(async ({ page }) => {
  await page.addInitScript(() => { localStorage.setItem('atelier.ui', 'classic'); });
});

test('phone feed limits offscreen rows and only mounts rail images while the menu is open', async ({ page }) => {
  await page.goto('/e2e/studio/session.html');
  const feed = page.getByTestId('canvas-scroller');
  await expect(feed.locator('[data-index][data-batch-id="studio-batch-4"]')).toBeInViewport();
  await expect.poll(() => feed.evaluate((el) => {
    const top = el.getBoundingClientRect().top;
    return [...el.querySelectorAll('[data-index][data-batch-id]')].filter((row) => row.getBoundingClientRect().bottom <= top).length;
  })).toBe(1);

  const rail = page.getByTestId('sidebar-feed');
  await expect(rail.locator('[aria-label^="Open batch"]').first()).toBeAttached();
  await expect(rail.locator('img')).toHaveCount(0);
  await page.getByRole('button', { name: 'Open menu' }).tap();
  await expect(rail.locator('img[data-loaded="true"]').last()).toBeVisible();
  await page.getByRole('button', { name: 'Close menu' }).tap();
  await expect(rail.locator('img')).toHaveCount(0);
});

test('a phone reload after generating and scrolling restores the latest text without submitting', async ({ page }) => {
  await page.goto('/e2e/studio/session.html');
  const expand = page.getByRole('button', { name: 'Expand composer', exact: true });
  const prompt = page.getByRole('textbox', { name: 'Prompt', exact: true });
  const feed = page.getByTestId('canvas-scroller');
  const generated = () => page.evaluate(() => (window as Window & { __studioGenerated?: number }).__studioGenerated);
  await expand.tap();
  await expect(page.locator('html')).toHaveCSS('overscroll-behavior-y', 'none');
  await prompt.fill('A lighthouse at dusk');
  for (const press of [1, 2]) {
    await page.getByRole('button', { name: 'Generate', exact: true }).tap();
    await expect.poll(generated).toBe(press);
    await expect(expand).toContainText('A lighthouse at dusk');
    await expect(feed.locator(`[data-feed-tile="studio-generated-${String(press)}-tile"] [data-media-ready="true"]`)).toBeInViewport();
    const position = await feed.evaluate((el) => el.scrollTop);
    expect(position).toBeGreaterThan(0);
    await feed.evaluate((el) => { el.scrollTop -= 320; });
    await expect.poll(() => feed.evaluate((el) => el.scrollTop)).toBeLessThan(position);
    await feed.evaluate((el) => { el.scrollTop = el.scrollHeight; });
    await expect.poll(() => feed.evaluate((el) => el.scrollHeight - el.clientHeight - el.scrollTop)).toBeLessThan(2);
  }

  await expand.tap();
  const latest = 'A lighthouse at dusk\nwith two boats  ';
  await prompt.fill(latest);
  await page.reload();
  await expand.tap();
  await expect(prompt).toHaveValue(latest);
  expect(await generated()).toBe(0);
  await prompt.fill('');
  await expect(prompt).toHaveValue('');
  await page.reload();
  await expand.tap();
  await expect(prompt).toHaveValue('');
  expect(await generated()).toBe(0);
});
