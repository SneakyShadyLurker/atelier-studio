import { expect, test } from '@playwright/test';

// A touch-capable desktop accepts both wheel and touch input.
test.use({ hasTouch: true });
test('a diagonal trackpad gesture follows the dominant axis', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto('/e2e/zoetrope/proof.html');
  const body = page.locator('body');
  await expect(body).toHaveAttribute('data-settled', '960', { timeout: 20_000 });
  await page.mouse.move(640, 200);
  await page.mouse.wheel(-1, 100);
  await expect(body).toHaveAttribute('data-settled', '961');
  await page.mouse.wheel(-100, 1);
  await expect(body).toHaveAttribute('data-settled', '960');
});
