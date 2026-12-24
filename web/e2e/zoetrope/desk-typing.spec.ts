import { expect, test } from '@playwright/test';
import { bar, evidence, field, focusLosses, instrument, state, transitionCount, writeFeed } from '../harness/composerTyping';
import { button, editDraft, openDesk, requests, strip } from './deskPage';
import { generated, openComposer, placeCaret, PROMPT } from './deskTyping';

test.afterEach(async ({ page }, info) => {
  if (!page.isClosed()) await evidence(page, info);
});

test('background batches and finished tiles start no view transition', async ({ page }) => {
  await openComposer(page);
  await instrument(page);
  await placeCaret(page, 6);
  const before = await transitionCount(page);
  await writeFeed(page, 'insert', 'typing-background');
  await page.keyboard.type('XY');
  await writeFeed(page, 'complete', 'typing-background');
  await page.keyboard.type('Z');
  expect(await transitionCount(page), 'a background write must not start a view transition').toBe(before);
  expect(await state(page)).toMatchObject({ dom: 'alpha XYZomega', store: 'alpha XYZomega', start: 9, end: 9, active: PROMPT });
});

// The feed follows a batch that enters at its newest end, which pushes every
// row up. With no view transition to interpolate them, lib/feedFollow eases
// that distance: the row that was newest travels over several frames and
// never moves back down.
test('rows ease up as a batch enters, with no view transition', async ({ page }) => {
  await openComposer(page);
  await instrument(page);
  const before = await transitionCount(page);
  const { frames: tops, margins } = await page.evaluate(async () => {
    const rows = document.querySelectorAll<HTMLElement>('[data-testid="canvas-scroller"] section[data-batch-id]');
    const row = rows[rows.length - 1];
    if (!row || !window.__studioMotion) throw new Error('Missing feed row or motion fixture');
    const scroller = document.querySelector<HTMLElement>('[data-testid="canvas-scroller"]');
    const list = document.querySelector<HTMLElement>('[data-virtualized="canvas"]');
    if (!scroller || !list) throw new Error('Missing feed scroller or list');
    const frames: number[] = [];
    const margins: number[] = [];
    let sampling = true;
    const sample = () => {
      if (!sampling) return;
      frames.push(Math.round(row.getBoundingClientRect().top));
      // Where the list starts inside the scroller: what Canvas measures as
      // the virtualizer's scroll margin.
      margins.push(Math.round(list.getBoundingClientRect().top - scroller.getBoundingClientRect().top + scroller.scrollTop));
      requestAnimationFrame(sample);
    };
    requestAnimationFrame(sample);
    await new Promise((resolve) => { setTimeout(resolve, 100); });
    window.__studioMotion.insert('typing-follow');
    // The eased steps, short of a late estimate correction by the virtualizer.
    await new Promise((resolve) => { setTimeout(resolve, 250); });
    sampling = false;
    return { frames, margins };
  });
  expect(await transitionCount(page), 'a batch entering must not start a view transition').toBe(before);
  // The ease moves the rows, never the list the scroll margin is measured from.
  expect(new Set(margins).size, `the list's scroll margin holds still: ${margins.join(',')}`).toBe(1);
  const start = tops[0] ?? 0;
  const moving = tops.findIndex((top) => top < start - 4);
  expect(moving, `the feed followed the new batch: ${tops.join(',')}`).toBeGreaterThan(0);
  // The eased motion: the 150 ms after the first step. (WebKit's virtualizer
  // may still correct an estimate later, a single step this does not ease.)
  const eased = tops.slice(moving - 1, moving + 9);
  expect(start - (eased[eased.length - 1] ?? start), 'the rows travelled').toBeGreaterThan(100);
  expect(new Set(eased).size, `the row travels through intermediate positions: ${tops.join(',')}`).toBeGreaterThanOrEqual(5);
  // An estimate correction eased on top of the follow can overlap it by a
  // pixel or two; a jump to the end and back (tens of pixels) must not happen.
  for (let index = 1; index < eased.length; index += 1) {
    expect((eased[index] ?? 0) <= (eased[index - 1] ?? 0) + 6, `the row never jumps back down: ${tops.join(',')}`).toBe(true);
  }
});

for (const change of ['unsent', 'submitted again', 'edited back'] as const) {
  test('the desk stays open after idle time with the prompt ' + change, async ({ page }) => {
    await openDesk(page);
    await editDraft(page, 'alpha omega');
    await button(page, 'Generate').click();
    await expect.poll(() => generated(page)).toBe(1);
    await expect(strip(page)).toHaveAttribute('data-rest', 'studio-generated-1-tile');
    await instrument(page);
    await page.clock.install();
    await placeCaret(page, 'alpha omega'.length);
    await page.keyboard.type('xy');
    if (change === 'edited back') {
      await page.keyboard.press('Backspace');
      await page.keyboard.press('Backspace');
    }
    if (change === 'submitted again') {
      await page.keyboard.press('ControlOrMeta+Enter');
      await expect.poll(() => generated(page)).toBe(2);
    }
    await page.mouse.move(800, 250);
    await page.clock.runFor(6100);
    expect(await state(page)).toMatchObject({
      active: PROMPT, collapsed: null, store: change === 'edited back' ? 'alpha omega' : 'alpha omegaxy',
    });
    await expect(field(page)).toBeFocused();
  });
}

test('Line up restores a selection when typing on the compact bar', async ({ page }) => {
  await openComposer(page);
  await instrument(page);
  await placeCaret(page, 6, 11);
  await page.keyboard.press('Escape');
  await expect(bar(page)).toBeFocused();
  await page.keyboard.type('X');
  await expect(field(page)).toBeFocused();
  expect(await state(page)).toMatchObject({ dom: 'alpha X', store: 'alpha X', start: 7, end: 7 });
});

test('a fresh compact bar appends after returning to Line up', async ({ page }) => {
  await openComposer(page);
  await page.getByRole('button', { name: 'Collections', exact: true }).click();
  await expect(field(page)).toHaveCount(0);
  await page.goBack();
  await expect(field(page)).toHaveValue('alpha omega');
  await instrument(page);
  await button(page, 'Minimize composer').click();
  await bar(page).focus();
  await page.keyboard.type('X');
  await expect(field(page)).toBeFocused();
  expect(await state(page)).toMatchObject({ dom: 'alpha omegaX', store: 'alpha omegaX', start: 12, end: 12 });
});

test('strip arrival and completion preserve the caret and every edit through the request', async ({ page }) => {
  await openDesk(page);
  await editDraft(page, 'alpha omega');
  await instrument(page);
  await placeCaret(page, 6);
  const before = await transitionCount(page);
  await page.evaluate(() => { window.__studioMotion?.insert('typing-background'); });
  const tile = strip(page).locator('[data-tile="typing-background-tile"]');
  await expect(tile).toBeAttached();
  await page.keyboard.type('XY');
  await page.evaluate(() => { window.__studioMotion?.complete('typing-background'); });
  await expect(tile.locator('img')).toBeAttached();
  await page.keyboard.type('Z');
  expect(await transitionCount(page)).toBe(before);
  expect(await focusLosses(page, PROMPT)).toBe(0);
  expect(await state(page)).toMatchObject({ dom: 'alpha XYZomega', store: 'alpha XYZomega', start: 9, end: 9, active: PROMPT });
  await page.keyboard.press('ControlOrMeta+Enter');
  await expect.poll(() => requests(page)).toEqual([expect.objectContaining({ prompt: 'alpha XYZomega' })]);
  await expect(strip(page)).toHaveAttribute('data-rest', 'studio-generated-1-tile');
  expect(await requests(page)).toHaveLength(1);
});
