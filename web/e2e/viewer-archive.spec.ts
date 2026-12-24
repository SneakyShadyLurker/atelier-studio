import { expect, test } from '@playwright/test';

test('archiving from the viewer returns focus to the survivor even when archive completes before the grid reflows', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto('/e2e/studio/index.html?writable=1&writeDelay=0');
  const batch = page.locator('section[data-batch-id="studio-batch-4"]');
  const opener = batch.getByRole('button', { name: /^Open image 1/ });
  await expect(opener).toBeVisible();
  await opener.press('Enter');
  const archive = page.getByRole('button', { name: 'Archive expanded image' });
  await expect(archive).toBeVisible();
  const log = await page.evaluateHandle(() => {
    const events: string[] = [];
    const record = (event: Event) => {
      if (event.target instanceof Element) {
        const id = event.target.closest<HTMLElement>('[data-feed-tile]')?.dataset.feedTile;
        if (id) events.push(id);
      }
    };
    document.addEventListener('focusin', record);
    return () => {
      document.removeEventListener('focusin', record);
      return events;
    };
  });
  await archive.click();
  await expect(page.getByRole('dialog')).toHaveCount(0);
  await expect(batch.locator('[data-feed-tile]')).toHaveCount(1);
  const survivor = batch.getByRole('button', { name: /^Open image 1/ });
  await expect(survivor).toBeFocused();
  expect((await log.evaluate(read => read())).at(-1)).toBe('studio-tile-4-2');
});

test('the viewer keeps the original opener when a different picture is archived', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto('/e2e/studio/index.html?writable=1&writeDelay=0');
  const batch = page.locator('section[data-batch-id="studio-batch-4"]');
  const opener = batch.getByRole('button', { name: /^Open image 1/ });
  await opener.press('Enter');
  await page.getByRole('button', { name: 'Next image' }).click();
  await expect(page.getByRole('dialog')).toHaveAccessibleName(/2 of 2/);
  await page.getByRole('button', { name: 'Archive expanded image' }).click();
  await expect(page.getByRole('dialog')).toHaveCount(0);
  await expect(batch.locator('[data-feed-tile]')).toHaveCount(1);
  await expect(batch.locator('[data-feed-tile]')).toHaveAttribute('data-feed-tile', 'studio-tile-4-1');
  await expect(opener).toBeFocused();
});
