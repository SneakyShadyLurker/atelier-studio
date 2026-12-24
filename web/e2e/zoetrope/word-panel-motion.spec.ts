import { expect, test } from '@playwright/test';

for (const reducedMotion of ['no-preference', 'reduce'] as const) {
  test('closing a word panel fades without movement and restores focus, ' + reducedMotion, async ({ page }) => {
    await page.emulateMedia({ reducedMotion });
    await page.goto('/e2e/zoetrope/words.html?boundary');
    const word = page.getByRole('spinbutton', { name: 'lighting' });
    await word.press('Enter');
    const panel = page.locator('[role="dialog"][data-axis-menu]');
    await expect(panel).toBeVisible();
    await expect(panel).toHaveCSS('opacity', '1');
    const sample = await panel.evaluateHandle(element => {
      const frames: { opacity: number; transform: string; hit: boolean }[] = [];
      const record = () => {
        if (!element.isConnected) return;
        const style = getComputedStyle(element);
        if (element.hasAttribute('data-closing')) frames.push({
          opacity: Number(style.opacity),
          transform: style.transform,
          hit: style.pointerEvents !== 'none',
        });
        requestAnimationFrame(record);
      };
      record();
      return frames;
    });
    await page.keyboard.press('Escape');
    await expect(panel).toHaveCount(0);
    await expect(word).toBeFocused();
    const frames = await sample.jsonValue();
    if (reducedMotion === 'no-preference') {
      expect(frames.some(frame => frame.opacity > 0 && frame.opacity < 1)).toBe(true);
    }
    for (const frame of frames) {
      expect(frame.transform).toBe('none');
      expect(frame.hit).toBe(false);
    }
  });
}
