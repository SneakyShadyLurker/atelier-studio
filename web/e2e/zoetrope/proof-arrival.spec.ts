import { expect, test } from '@playwright/test';

for (const arrival of ['older', 'newer']) {
  test(`the reader stays put when ${arrival} pictures fill a wide strip`, async ({ page }, info) => {
    await page.setViewportSize({ width: 2560, height: 1440 });
    await page.goto('/e2e/zoetrope/proof.html?arrival=' + arrival);
    const strip = page.locator('#strip');
    const front = strip.locator('[data-front]');
    const id = arrival === 'older' ? '100' : '1975';
    await expect(front).toHaveAttribute('data-tile', id, { timeout: 20_000 });
    const before = await front.boundingBox();
    expect(before).toBeTruthy();
    await page.getByRole('button', { name: 'Load pictures' }).click();
    const slits = strip.locator('[data-tile]');
    await expect(slits.first()).toHaveAttribute('data-tile', arrival === 'older' ? '70' : '1940');
    await expect(slits.last()).toHaveAttribute('data-tile', arrival === 'older' ? '129' : '1999');
    await expect(slits).toHaveCount(60);
    await expect(front).toHaveAttribute('data-tile', id);
    expect(await front.boundingBox()).toEqual(before);
    const edges = await slits.evaluateAll(nodes => nodes.map(node => node.getBoundingClientRect()));
    expect(edges[0]?.left).toBeLessThanOrEqual(0);
    expect(edges.at(-1)?.right).toBeGreaterThanOrEqual(2560);
    await strip.screenshot({ path: info.outputPath('arrival.png') });
  });
}
