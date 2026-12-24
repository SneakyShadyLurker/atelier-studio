import { expect, test } from '@playwright/test';
import { openDesk, strip } from './deskPage';

test.use({ hasTouch: true, viewport: { width: 390, height: 844 } });

test('zoom gives arrows to pan, fit restores navigation and dismissal', async ({ page, context, browserName }) => {
  await page.route('**/e2e/motion-image.svg*', route => route.fulfill({
    contentType: 'image/svg+xml',
    body: '<svg xmlns="http://www.w3.org/2000/svg" width="1600" height="1200"><path fill="#898989" d="M0 0h1600v1200H0z"/></svg>',
  }));
  await openDesk(page, '&motionMedia=1');
  await page.locator('[data-strip-target]').press('Enter');
  const dialog = page.getByRole('dialog', { name: /Image preview/ });
  const image = dialog.getByRole('img', { name: /Expanded generated image/ });
  const zoom = dialog.getByRole('button', { name: 'Zoom to full resolution' });
  await expect(image).toBeVisible();
  await expect(zoom).toBeEnabled();
  const width = () => image.evaluate(node => node.getBoundingClientRect().width);
  const x = () => image.evaluate(node => node.getBoundingClientRect().left);
  // Wait for the entrance transform to reach fit before measuring it.
  await expect.poll(() => image.evaluate(node =>
    Math.abs(node.getBoundingClientRect().width - node.clientWidth))).toBeLessThan(0.5);
  const fit = await width();
  await zoom.tap();
  await expect.poll(width).toBeCloseTo(1600, 0);
  const start = await x();
  await page.keyboard.press('ArrowLeft');
  await expect.poll(x).toBeGreaterThan(start + 10);
  await expect(strip(page)).toHaveAttribute('data-rest', 'studio-tile-4-2');
  await dialog.getByRole('button', { name: 'Fit image to the screen' }).tap();
  await expect.poll(width).toBeCloseTo(fit, 0);
  // Only Chromium exposes a native multi-event touch sequence to Playwright.
  // Synthetic dispatchEvent cannot take pointer capture.
  const touch = browserName === 'chromium' ? await context.newCDPSession(page) : null;
  async function move(dx: number, dy: number, key: string) {
    if (!touch) { await page.keyboard.press(key); return; }
    const box = await image.boundingBox();
    if (!box) throw new Error('Missing expanded image');
    const x = box.x + box.width / 2;
    const y = box.y + box.height / 2;
    await touch.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x, y, id: 1 }] });
    await touch.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [{ x: x + dx, y: y + dy, id: 1 }] });
    await touch.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
  }
  try {
    await move(120, 0, 'ArrowLeft');
    await expect(strip(page)).toHaveAttribute('data-rest', 'studio-tile-4-1');
    await expect(image).toHaveAttribute('src', /studio-tile-4-1/);
    await move(0, 120, 'Escape');
    await expect(dialog).toHaveCount(0);
    await expect(strip(page)).toHaveAttribute('data-rest', 'studio-tile-4-1');
  } finally {
    await touch?.detach();
  }
});
