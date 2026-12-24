import { expect, type Page } from '@playwright/test';
import { field } from '../harness/composerTyping';

// Line up can reshape its rows in a React transition. Repeat the original
// typing probes there with the new desk, then check the strip independently.
export async function openComposer(page: Page) {
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.emulateMedia({ reducedMotion: 'no-preference' });
  await page.addInitScript(() => { localStorage.setItem('atelier.ui', 'zoetrope'); });
  await page.goto('/e2e/studio/index.html?layout=lines&modalMotion=1&generate=1&generateDelay=80');
  await expect(page.getByTestId('canvas-scroller')).toBeVisible();
  await field(page).fill('alpha omega');
  await page.waitForTimeout(700);
}

export const PROMPT = 'TEXTAREA#atelier-composer-prompt[Prompt]';

export const generated = (page: Page) => page.evaluate(() => (window as Window & { __studioGenerated?: number }).__studioGenerated ?? 0);

export async function placeCaret(page: Page, start: number, end = start) {
  await field(page).focus();
  await field(page).evaluate((input, range) => {
    if (input instanceof HTMLTextAreaElement) input.setSelectionRange(range.start, range.end);
  }, { start, end });
}
