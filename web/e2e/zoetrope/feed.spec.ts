import { expect, test } from '@playwright/test';

for (const look of ['classic', 'zoetrope']) {
  test(`a held Expand press stays over its tile as the Composer yields in ${look}`, async ({ page }) => {
    await page.setViewportSize({ width: 1280, height: 800 });
    if (look === 'zoetrope') {
      await page.addInitScript(() => { localStorage.setItem('atelier.ui', 'zoetrope'); });
    }
    await page.route('**/e2e/motion-image.svg?*', route => route.fulfill({
      contentType: 'image/svg+xml',
      body: '<svg xmlns="http://www.w3.org/2000/svg" width="960" height="960"><rect width="960" height="960"/></svg>',
    }));
    await page.goto('/e2e/studio/index.html?motionMedia=1' + (look === 'zoetrope' ? '&layout=lines' : ''));
    const expand = page.getByRole('button', { name: 'Expand tile 1', exact: true }).first();
    await expect(page.getByRole('button', { name: 'Minimize composer', exact: true })).toBeVisible();
    await expand.hover();
    const reserve = () => page.evaluate(() => Number.parseFloat(document.documentElement.style.getPropertyValue('--composer-top')));
    const expanded = await reserve();
    await page.mouse.down();
    await expect(page.getByRole('button', { name: 'Expand composer', exact: true })).toBeVisible();
    // Hold until the dock's height transition has finished. The release
    // must reach the original control with no corrective mouse movement.
    await page.waitForTimeout(300);
    await page.mouse.up();
    await expect(page.getByRole('button', { name: 'Close lightbox' })).toBeVisible();
    await expect.poll(reserve).toBeLessThan(expanded);
  });
}

for (const width of [1440, 1024, 768, 390]) {
  for (const room of ['black', 'white']) {
    test(`the ${room} feed and Composer at ${String(width)} px`, async ({ page }, info) => {
      await page.setViewportSize({ width, height: width === 390 ? 844 : 900 });
      await page.addInitScript(value => {
        localStorage.setItem('atelier.ui', 'zoetrope');
        localStorage.setItem('atelier.room', value);
      }, room);
      await page.goto('/e2e/studio/index.html?c=campaign&textModels=1&layout=lines');
      const feed = page.getByTestId('canvas-scroller');
      const batch = feed.locator('section[data-batch-id="studio-batch-2"]');
      const dock = page.locator('#atelier-composer');
      await expect(batch).toBeVisible();
      await expect(batch.locator('[data-feed-tile]')).toHaveCount(2);
      await expect(batch).toHaveCSS('background-color', 'rgba(0, 0, 0, 0)');
      await expect(batch).toHaveCSS('box-shadow', 'none');
      await expect(batch.locator('[data-feed-tile]').first()).toHaveCSS('filter', 'none');
      // A desktop starts expanded. Exercise the actual minimize press
      // before comparing its compact and expanded footprints with a phone.
      if (width >= 768) {
        await expect(dock.getByRole('textbox', { name: 'Prompt', exact: true })).toBeVisible();
        await dock.getByRole('button', { name: 'Minimize composer', exact: true }).click();
      }
      await expect(dock).toHaveAttribute('data-collapsed', 'true');
      await page.evaluate(() => document.fonts.ready.then(() => undefined));
      for (const state of ['rest', 'writing']) {
        if (state === 'writing') {
          await page.getByRole('button', { name: 'Expand composer', exact: true }).click();
          const prompt = dock.getByRole('textbox', { name: 'Prompt', exact: true });
          await prompt.fill('A copper observatory at dusk');
          await expect(prompt).toHaveValue('A copper observatory at dusk');
        }
        await page.screenshot({ path: info.outputPath(state + '.png'), animations: 'disabled' });
        const geometry = await page.evaluate(() => {
          const rect = (selector: string) => {
            const node = document.querySelector(selector);
            if (!node) throw new Error('Missing ' + selector);
            return node.getBoundingClientRect();
          };
          const bar = rect('[data-zoetrope-bar]');
          const grid = rect('section[data-batch-id="studio-batch-2"] [data-testid="batch-grid"]');
          const canvas = rect('[data-testid="canvas-scroller"]');
          const composer = rect('#atelier-composer');
          return {
            overflow: document.documentElement.scrollWidth - innerWidth,
            width: canvas.width, top: canvas.top, barBottom: bar.bottom,
            inset: grid.x - rect('h1 button').x, dockLeft: composer.left,
            dockTop: composer.top, dockRight: composer.right, dockWidth: composer.width,
          };
        });
        expect(geometry.overflow).toBeLessThanOrEqual(0);
        expect(geometry.width).toBe(width);
        expect(geometry.top).toBe(geometry.barBottom);
        expect(Math.abs(geometry.inset)).toBeLessThan(1);
        expect(geometry.dockLeft).toBeGreaterThanOrEqual(0);
        expect(geometry.dockTop).toBeGreaterThanOrEqual(geometry.barBottom);
        expect(geometry.dockRight).toBeLessThanOrEqual(width);
        expect(geometry.dockWidth).toBeLessThanOrEqual(920);
      }
    });
  }
}
