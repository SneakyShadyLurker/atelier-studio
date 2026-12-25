import { expect, test } from '@playwright/test';
import type * as ClientGuards from '../../src/api/client';
import type * as DiagnosisGuards from '../../src/api/libraryDiagnosis';
import type * as CoverageGuards from '../../src/api/libraryCoverage';
import { batches, library, models, promptLibrary } from './fixture';

for (const viewport of [{ width: 1440, height: 900 }, { width: 820, height: 1040 }]) {
  test.describe(`gallery at ${String(viewport.width)}px`, () => {
    test.use({ viewport, hasTouch: viewport.width === 820 });

    test('a cold studio visit reveals both images in the newest pair', async ({ page }) => {
      await page.goto('/e2e/studio/index.html?video=1');
      const grid = page.getByTestId('batch-grid');
      const pair = grid.locator('[data-feed-tile] img');
      await expect(pair).toHaveCount(2);
      for (const image of await pair.all()) {
        await expect(image).toBeInViewport();
        await expect(image).toHaveCSS('opacity', '1');
      }
      const [left, right] = await pair.evaluateAll((images) => images.map((image) => image.getBoundingClientRect()));
      const row = await grid.boundingBox();
      if (!left || !right || !row) throw new Error('Missing image pair');
      expect(left.top).toBeCloseTo(right.top, 0);
      expect(left.width).toBeCloseTo(right.width, 0);
      expect(right.left - left.right).toBeCloseTo(12, 0); // --grid-gap; a picture has no frame
      expect(Math.abs(left.width - left.height)).toBeLessThan(1);
      const cap = viewport.width === 820 ? viewport.height * 0.72 : Math.max(200, viewport.height / 2);
      expect(left.width).toBeCloseTo(Math.min((row.width - 12) / 2, cap), 0);
      await grid.getByRole('button', { name: /^Open image 1/ }).click();
      await expect(page.getByRole('button', { name: 'Close lightbox' })).toBeVisible();
    });
  });
}

for (const width of [820, 834]) {
  test(`the tablet library keeps Help beside the title above the tabs at ${String(width)}px`, async ({ page }) => {
    await page.setViewportSize({ width, height: 1040 });
    await page.goto('/e2e/studio/index.html?view=prompts');
    const title = await page.getByRole('heading', { name: 'Prompt Library', exact: true }).boundingBox();
    const help = await page.getByRole('button', { name: 'How the Prompt Library works' }).boundingBox();
    const tabs = await page.getByRole('tablist', { name: 'Prompt Library sections' }).boundingBox();
    if (!title || !help || !tabs) throw new Error('Missing library header controls');
    expect(help.y + help.height / 2).toBeCloseTo(title.y + title.height / 2, 0);
    expect(tabs.y).toBeGreaterThanOrEqual(help.y + help.height);
  });
}

test('offline studio data satisfies the production read contracts', async ({ page }) => {
  await page.goto('/e2e/studio/index.html');
  const valid = await page.evaluate(async (data) => {
    // The validators live in Vite's browser module graph; importing them in
    // Playwright's Node process would evaluate import.meta.env without Vite.
    const moduleUrl = '/src/api/client.ts';
    const guards = await import(/* @vite-ignore */ moduleUrl) as typeof ClientGuards;
    const diagnosisUrl = '/src/api/libraryDiagnosis.ts';
    const diagnosisGuards = await import(/* @vite-ignore */ diagnosisUrl) as typeof DiagnosisGuards;
    const coverageUrl = '/src/api/libraryCoverage.ts';
    const coverageGuards = await import(/* @vite-ignore */ coverageUrl) as typeof CoverageGuards;
    const [diagnosis, coverage, generation] = await Promise.all([
      fetch('/api/prompts/library-diagnosis', { method: 'POST' }),
      fetch('/api/prompts/library-coverage', { method: 'POST' }),
      fetch('/api/generate', { method: 'POST' }),
    ]);
    return guards.isModelList(data.models)
      && guards.isCollectionsResponse(data.library)
      && guards.isPromptLibraryResponse(data.promptLibrary)
      && guards.isBatchHistoryPage({ items: data.batches, nextCursor: null })
      && diagnosis.status === 200 && diagnosisGuards.isLibraryDiagnosisResponse(await diagnosis.json())
      && coverage.status === 200 && coverageGuards.isLibraryCoverageResponse(await coverage.json())
      && generation.status === 405;
  }, { batches, library, models, promptLibrary });
  expect(valid).toBe(true);
});
