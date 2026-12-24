import { expect, test, type Page } from '@playwright/test';

const studio = '/e2e/studio/index.html?paper=1&batches=140&modalMotion=1';
const root = (page: Page) => page.locator('html');
const strip = (page: Page) => page.locator('[data-strip]');
const target = (page: Page) => page.locator('[data-strip-target]');

async function choose(page: Page, name: string) {
  await page.getByRole('button', { name: 'Room', exact: true }).click();
  await page.getByRole('menuitemradio', { name }).click();
  await expect(page.getByRole('menu')).toHaveCount(0);
}

test.beforeEach(async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.addInitScript(() => {
    if (sessionStorage.getItem('room-initialized')) return;
    sessionStorage.setItem('room-initialized', '1');
    localStorage.setItem('atelier.ui', 'zoetrope');
    localStorage.setItem('atelier.room', 'black');
    localStorage.setItem('atelier.theme', 'dark');
  });
  await page.goto(studio);
  await expect(strip(page)).toHaveAttribute('data-rest', 'studio-tile-4-2');
  await expect(root(page)).toHaveAttribute('data-room', 'black');
});

test('the room samples a resting poster and keeps contrast throughout both fades', async ({ page }) => {
  const recorder = await page.evaluateHandle(() => {
    const canvas = document.createElement('canvas');
    canvas.width = canvas.height = 1;
    const context = canvas.getContext('2d', { willReadFrequently: true });
    if (!context) throw new Error('No 2D context');
    const grey = (color: string) => {
      context.fillStyle = color;
      context.fillRect(0, 0, 1, 1);
      const [r, g, b] = context.getImageData(0, 0, 1, 1).data;
      if (r === undefined || r !== g || g !== b) throw new Error('Non-neutral ink or paper ' + color);
      return r;
    };
    const light = (g: number) => {
      const c = g / 255;
      return (c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4) + 0.05;
    };
    const frames: { room: string | undefined; paper: number; ink: number; ratio: number }[] = [];
    const changes: number[] = [];
    const samples: number[] = [];
    const original = Object.getOwnPropertyDescriptor(CanvasRenderingContext2D.prototype, 'getImageData')
      ?.value as CanvasRenderingContext2D['getImageData'];
    CanvasRenderingContext2D.prototype.getImageData = function (...args) {
      if (this.canvas !== canvas && args[2] === 16 && args[3] === 16) samples.push(performance.now());
      return original.apply(this, args);
    };
    const observer = new MutationObserver(() => { changes.push(performance.now()); });
    observer.observe(document.documentElement, { attributes: true, attributeFilter: ['data-room'] });
    let request = 0;
    const record = () => {
      const text = document.querySelector('[data-sentence]') ?? document.body;
      const paper = grey(getComputedStyle(document.body).backgroundColor);
      const ink = grey(getComputedStyle(text).color);
      const ratio = light(Math.max(paper, ink)) / light(Math.min(paper, ink));
      frames.push({ room: document.documentElement.dataset.room, paper, ink, ratio });
      request = requestAnimationFrame(record);
    };
    record();
    return { frames, changes, samples, stop: () => { cancelAnimationFrame(request); observer.disconnect(); } };
  });
  await choose(page, 'Follow the picture');
  await expect(root(page)).toHaveAttribute('data-room', 'white');
  await expect(page.locator('body')).toHaveCSS('background-color', 'rgb(255, 255, 255)');
  await target(page).focus();
  await page.keyboard.press('ArrowLeft');
  await page.keyboard.press('ArrowLeft');
  await expect(strip(page)).toHaveAttribute('data-rest', 'studio-extra-tile-140-2');
  await expect(root(page)).toHaveAttribute('data-room', 'black');
  await expect(page.locator('body')).toHaveCSS('background-color', 'rgb(0, 0, 0)');
  await page.keyboard.press('ArrowRight');
  await page.keyboard.press('ArrowRight');
  await expect(root(page)).toHaveAttribute('data-room', 'white');
  const log = await recorder.evaluate(({ frames, changes, samples, stop }) => {
    stop();
    return { frames, changes, samples };
  });
  expect(log.changes).toHaveLength(3);
  expect(log.samples).toHaveLength(2);
  for (const [i, change] of log.changes.entries()) {
    if (i) expect(change - (log.changes[i - 1] ?? change)).toBeGreaterThanOrEqual(1000);
  }
  for (const room of ['black', 'white']) {
    const tones = log.frames.filter(frame => frame.room === room && frame.paper > 0 && frame.paper < 255);
    expect(new Set(tones.map(frame => frame.paper)).size).toBeGreaterThan(2);
  }
  const worst = log.frames.reduce((a, b) => a.ratio < b.ratio ? a : b);
  console.log({ worst, changes: log.changes, samples: log.samples, frames: log.frames.length });
  expect(worst.ratio).toBeGreaterThanOrEqual(4.5);
  expect(await page.evaluate(() => [localStorage.getItem('atelier.room'), localStorage.getItem('atelier.tone'),
    localStorage.getItem('atelier.theme')])).toEqual(['follow', 'white', 'dark']);
});

test('a repeating arrow cannot flash alternating pictures, and manual rooms persist', async ({ page }) => {
  await choose(page, 'Follow the picture');
  await expect(root(page)).toHaveAttribute('data-room', 'white');
  await expect(root(page)).not.toHaveAttribute('data-tone-shift', 'white');
  const moves = await target(page).evaluate(async node => {
    node.focus();
    const changes: number[] = [];
    const observer = new MutationObserver(() => { changes.push(performance.now()); });
    observer.observe(document.documentElement, { attributes: true, attributeFilter: ['data-room'] });
    for (let i = 0; i < 50; i++) {
      node.dispatchEvent(new KeyboardEvent('keydown', { bubbles: true, key: 'ArrowLeft', repeat: i > 0 }));
      await new Promise(resolve => setTimeout(resolve, 32));
    }
    observer.disconnect();
    return changes;
  });
  expect(moves).toEqual([]);
  await expect(strip(page)).toHaveAttribute('data-rest', 'studio-extra-tile-116-2');
  await expect(root(page)).toHaveAttribute('data-room', 'black');
  await choose(page, 'Always white');
  await expect(root(page)).toHaveAttribute('data-room', 'white');
  await page.reload();
  await expect(strip(page)).toHaveAttribute('data-rest', 'studio-tile-4-2');
  await expect(root(page)).toHaveAttribute('data-room', 'white');
  expect(await page.evaluate(() => localStorage.getItem('atelier.room'))).toBe('white');
  await choose(page, 'Always black');
  await expect(root(page)).toHaveAttribute('data-room', 'black');
  expect(await page.evaluate(() => localStorage.getItem('atelier.theme'))).toBe('dark');
});

test('while editing or looking at a pending picture keep the previous room', async ({ page }) => {
  await choose(page, 'Follow the picture');
  await expect(root(page)).toHaveAttribute('data-room', 'white');
  await page.evaluate(() => { window.__studioMotion?.insert('pending'); });
  await page.getByRole('button', { name: 'Newer pictures' }).click();
  await expect(strip(page)).toHaveAttribute('data-rest', 'pending-tile');
  await expect(root(page)).toHaveAttribute('data-room', 'white');
  await target(page).focus();
  for (let i = 0; i < 3; i++) await page.keyboard.press('ArrowLeft');
  await page.getByRole('button', { name: 'Expand composer', exact: true }).click();
  const field = page.getByRole('textbox', { name: 'Prompt', exact: true });
  await field.focus();
  await expect(strip(page)).toHaveAttribute('data-rest', 'studio-extra-tile-140-2');
  // Hold focus for longer than both the rest delay and the cooldown.
  await page.waitForTimeout(1250);
  await expect(root(page)).toHaveAttribute('data-room', 'white');
  await target(page).focus();
  await expect(root(page)).toHaveAttribute('data-room', 'black');
});
