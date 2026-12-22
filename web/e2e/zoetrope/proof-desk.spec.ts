import { expect, test } from '@playwright/test';

for (const [width, height] of [[1440, 900], [1024, 768], [390, 844]] as const) {
  for (const room of ['black', 'white']) {
    test(`sentence fit at ${width} px in ${room}`, async ({ page }, info) => {
      await page.setViewportSize({ width, height });
      await page.goto('/e2e/zoetrope/proof.html?desk');
      const desk = page.locator('#proof-desk');
      await expect(desk).toBeVisible({ timeout: 15_000 });
      await page.evaluate(async () => { await document.fonts.ready; });
      expect(await page.evaluate(() => [...document.fonts].filter(font => font.status === 'loaded').length)).toBe(2);
      const full = desk.getByRole('button', { name: 'Show full prompt' });
      if (room === 'white') await desk.getByRole('button', { name: 'White room' }).click();
      const baseline = await desk.locator('.proof-settings').boundingBox();
      for (const [i, label] of ['60', '600', '2000', '6000', 'caption', 'script', 'words', '120', '190', 'caption50'].entries()) {
        await expect(desk).toHaveAttribute('data-sample', String(i));
        await expect(desk).toHaveAttribute('data-white', String(room === 'white'));
        const black = 'rgb(0, 0, 0)';
        const white = 'rgb(255, 255, 255)';
        await expect(page.locator('body')).toHaveCSS('background-color', room === 'white' ? white : black);
        await expect(desk.locator('p')).toHaveCSS('color', room === 'white' ? black : white);
        const promptBox = await desk.locator('p').boundingBox();
        const actions = await desk.locator('.proof-batch').boundingBox();
        if (!promptBox || !actions) throw new Error('Missing prompt or actions');
        if (width >= 768) expect(promptBox.x + promptBox.width + 16).toBeLessThanOrEqual(actions.x);
        else expect(actions.y + actions.height).toBeLessThanOrEqual(promptBox.y);
        const midLength = label === '120' || label === '190';
        if (midLength || label === 'caption50') {
          const rest = desk.locator('p > span + span');
          await expect(rest).toBeVisible();
          await expect(rest).toHaveCSS('font-size', height < 850 ? '17px' : '18px');
          const text = await desk.locator('p').textContent() ?? '';
          if (midLength) expect(text).toHaveLength(Number(label));
          else expect(text.split(' ')).toHaveLength(50);
        }
        const needsFull = midLength ? width === 390 && label === '190' : i > 0;
        if (needsFull) await expect(full).toBeVisible();
        else await expect(full).toBeHidden();
        expect(await desk.locator('.proof-settings').boundingBox()).toEqual(baseline);
        expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(width);
        expect(await page.evaluate(() => document.documentElement.scrollHeight)).toBe(height);
        expect(await desk.locator('p').evaluate(p => [...p.children].every(span =>
          span.getBoundingClientRect().bottom <= p.getBoundingClientRect().bottom))).toBe(true);
        await page.screenshot({ path: info.outputPath(`${room}-${label}.png`) });
        if (needsFull) {
          await full.click();
          const dialog = page.getByRole('dialog');
          if (label === 'words') {
            await expect(dialog).toContainText(await desk.locator('p').textContent() ?? '');
            await dialog.getByRole('button', { name: 'Close' }).click();
            await desk.getByRole('button', { name: '30 words' }).click();
            await expect(dialog.getByRole('listitem')).toHaveCount(30);
            await dialog.getByRole('listitem').last().scrollIntoViewIfNeeded();
            await expect(dialog.getByRole('listitem').last()).toBeInViewport();
          } else if (label === 'caption' || label === 'caption50') {
            await expect(dialog).toContainText('high_level_description');
            await expect(desk.locator('p')).not.toContainText('high_level_description');
          } else if (label !== 'script') {
            expect((await dialog.locator('pre').innerText()).length).toBe(Number(label));
          }
          await dialog.getByRole('button', { name: 'Close' }).click();
        }
        await desk.getByRole('button', { name: 'Next prompt' }).click();
      }
    });
  }
}
