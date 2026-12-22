import { expect, test } from '@playwright/test';

test.use({ hasTouch: true, isMobile: true });
test('one continuous touch surface with three tap targets', async ({ page }, info) => {
  await page.setViewportSize({ width: 360, height: 800 });
  await page.goto('/e2e/zoetrope/proof.html');
  const body = page.locator('body');
  await expect(body).toHaveAttribute('data-settled', '960', { timeout: 20_000 });
  for (const width of [360, 390, 768]) {
    await page.setViewportSize({ width, height: 844 });
    await expect.poll(() => page.locator('#strip').evaluate(el => el.clientWidth)).toBe(width);
    await page.touchscreen.tap(width - 23, 200);
    await expect(body).toHaveAttribute('data-settled', '961');
    const box = await page.locator('[data-front]').boundingBox();
    if (!box) throw new Error('Missing front');
    expect(box.x).toBeGreaterThanOrEqual(44);
    expect(width - box.x - box.width).toBeGreaterThanOrEqual(44);
    expect(10 * box.width).toBeLessThanOrEqual(7 * width);
    await body.evaluate(el => { delete el.dataset.opened; });
    await page.touchscreen.tap(box.x + box.width / 2, 200);
    await expect(body).toHaveAttribute('data-opened', '961');
    await page.locator('#strip').screenshot({ path: info.outputPath(`touch-${width}.png`) });
    await page.touchscreen.tap(22, 200);
    await expect(body).toHaveAttribute('data-settled', '960');
  }
});
