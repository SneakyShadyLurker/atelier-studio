import { expect, type Page } from '@playwright/test';
import type { GenerateRequest } from '@atelier/shared';

export const desk = (page: Page) => page.locator('[data-desk]');
export const button = (page: Page, name: string) => desk(page).getByRole('button', { name, exact: true });
export const prompt = (page: Page) => desk(page).getByRole('textbox', { name: 'Prompt', exact: true });
export const strip = (page: Page) => page.locator('[data-strip]');
export const requests = (page: Page) => page.evaluate(() =>
  (window as Window & { __studioRequests?: GenerateRequest[] }).__studioRequests ?? []);

export async function openDesk(page: Page, params = '') {
  await page.addInitScript(() => { localStorage.setItem('atelier.ui', 'zoetrope'); });
  await page.goto('/e2e/studio/index.html?generate=1&generateDelay=80&generateFinish=160&handoffs=1&modalMotion=1' + params);
  await expect(strip(page)).toHaveAttribute('data-rest', 'studio-tile-4-2');
  await expect(desk(page)).toHaveAttribute('data-desk-batch', 'studio-batch-4');
}

export async function editDraft(page: Page, text: string) {
  await button(page, 'Expand composer').click();
  await expect(prompt(page)).toBeFocused();
  await prompt(page).fill(text);
}

export async function step(page: Page, key: 'ArrowLeft' | 'ArrowRight', to: string) {
  await page.locator('[data-strip-target]').press(key);
  await expect(strip(page)).toHaveAttribute('data-rest', to);
}
