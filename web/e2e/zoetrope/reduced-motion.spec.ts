import { expect, test, type Page } from '@playwright/test';
import { button, desk, editDraft, openDesk, strip } from './deskPage';

test.use({ reducedMotion: 'reduce' });

async function still(page: Page) {
  await expect.poll(() => page.evaluate(() => document.getAnimations().filter(animation => {
    if (animation.playState !== 'running' || !(animation.effect instanceof KeyframeEffect)) return false;
    return animation.effect.getKeyframes().some(frame => 'filter' in frame || 'transform' in frame || 'translate' in frame);
  }).length)).toBe(0);
}

test('reduced motion steps, changes a word, opens and closes the viewer without travel', async ({ page }) => {
  await openDesk(page, '&batches=140');
  const target = page.locator('[data-strip-target]');
  await target.press('ArrowLeft');
  await expect(strip(page)).toHaveAttribute('data-rest', 'studio-tile-4-1');
  await still(page);
  await target.press('Enter');
  await expect(page.getByRole('button', { name: 'Close lightbox' })).toBeVisible();
  await still(page);
  await page.keyboard.press('Escape');
  await expect(target).toBeFocused();
  await still(page);
  await editDraft(page, 'A valley in {{var::lighting}}');
  await button(page, 'Done').press('Enter');
  const word = desk(page).getByRole('spinbutton', { name: /lighting/i });
  const before = await word.innerText();
  await word.press('ArrowDown');
  await expect(word).not.toHaveText(before);
  await expect(word).toHaveAttribute('aria-valuetext', /, locked$/);
  await still(page);
  await button(page, 'Generate').press('Enter');
  await expect(strip(page)).toHaveAttribute('data-rest', 'studio-generated-1-tile');
  await expect(desk(page)).toHaveAttribute('data-source', 'draft');
  await still(page);
});
