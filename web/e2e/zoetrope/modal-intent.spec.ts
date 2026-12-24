import { expect, test, type Page } from '@playwright/test';

const trigger = (page: Page) => page.locator('#open-dialog');
const host = (page: Page) => page.getByRole('button', { name: 'Dialog host' });
const label = (page: Page) => page.locator('[data-tip-label][data-open]');
const state = (page: Page) => page.locator('#dialog-state');

test.beforeEach(async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto('/e2e/harness/anchors.html?case=tips');
});

async function pointerOpen(page: Page) {
  await trigger(page).click();
  await expect(host(page)).toBeFocused();
  // Deliberately keep the pointer away past the 360 ms reveal deadline.
  await page.waitForTimeout(540);
  await expect(label(page)).toHaveCount(0);
  await expect(host(page)).not.toHaveAttribute('data-tip-dismissed');
}

test('mouse-opened dialog takes the first Escape even after a long pause before hover', async ({ page }) => {
  await pointerOpen(page);
  await host(page).evaluate(node => {
    node.addEventListener('pointerover', () => {
      window.setTimeout(() => {
        node.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }));
      }, 80);
    }, { once: true });
  });
  await host(page).hover();
  await expect(state(page)).toHaveText('closed');
});

test('hover on the auto-focused button starts its own label and gives it Escape', async ({ page }) => {
  await pointerOpen(page);
  await host(page).hover();
  await expect(label(page)).toHaveCSS('opacity', '1');
  await page.keyboard.press('Escape');
  await expect(host(page)).toHaveAttribute('data-tip-dismissed', '');
  await expect(state(page)).toHaveText('open');
  await page.keyboard.press('Escape');
  await expect(state(page)).toHaveText('closed');
});

test('Enter and subsequent keyboard focus still describe the active button', async ({ page }) => {
  await trigger(page).press('Enter');
  await expect(host(page)).toBeFocused();
  await expect(label(page)).toHaveText('Inside the dialog');
  await expect(label(page)).toHaveCSS('opacity', '1');
  await page.keyboard.press('Escape');
  await expect(state(page)).toHaveText('open');
  await page.keyboard.press('Escape');
  await expect(state(page)).toHaveText('closed');

  await pointerOpen(page);
  await host(page).evaluate(node => {
    const next = document.createElement('button');
    next.type = 'button';
    next.textContent = 'Next control';
    next.dataset.tip = 'Next label';
    node.after(next);
  });
  await page.keyboard.press(page.context().browser()?.browserType().name() === 'webkit' ? 'Alt+Tab' : 'Tab');
  await expect(page.getByRole('button', { name: 'Next control' })).toBeFocused();
  await expect(label(page)).toHaveText('Next label');
  await expect(label(page)).toHaveCSS('opacity', '1');
});

test('Escape restores pointer-opened nested dialogs without starting a focus label', async ({ page }) => {
  await pointerOpen(page);
  await host(page).evaluate(node => {
    const opener = document.createElement('button');
    opener.type = 'button';
    opener.textContent = 'Open inner';
    node.after(opener);
    opener.addEventListener('click', () => {
      const dialog = document.createElement('dialog');
      // Keep the new control away from the mouse that opened the dialog.
      // Landing under the pointer is a genuine hover, independent of focus.
      dialog.style.margin = '48px';
      const inner = document.createElement('button');
      inner.type = 'button';
      inner.textContent = 'Inner action';
      inner.dataset.tip = 'Inner label';
      dialog.append(inner);
      document.body.append(dialog);
      node.focus();
      dialog.showModal();
    });
  });
  await page.getByRole('button', { name: 'Open inner' }).click();
  const inner = page.getByRole('button', { name: 'Inner action' });
  await expect(inner).toBeFocused();
  await page.waitForTimeout(540);
  expect(await inner.evaluate(node => node.matches(':hover'))).toBe(false);
  await expect(label(page)).toHaveCount(0);
  await page.keyboard.press('Escape');
  await expect(host(page)).toBeFocused();
  await page.waitForTimeout(540);
  await expect(label(page)).toHaveCount(0);
  await page.keyboard.press('Escape');
  await expect(state(page)).toHaveText('closed');
});
