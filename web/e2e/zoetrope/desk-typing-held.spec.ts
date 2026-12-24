import { expect, test, type Page } from '@playwright/test';
import {
  beginFeed, beginResolving, evidence, field, finishFrozen, focusLosses, instrument, releaseFeed, state,
} from '../harness/composerTyping';
import { generated, openComposer, placeCaret, PROMPT } from './deskTyping';

// A trace action snapshot waits for the very paint we are holding.
// As in composer-typing, keep the event and transition timeline instead.
test.use({ trace: 'off' });

async function promptBox(page: Page) {
  const box = await field(page).boundingBox();
  if (!box) throw new Error('Missing prompt');
  return box;
}

test.afterEach(async ({ page }, info) => {
  if (!page.isClosed()) await evidence(page, info);
});

test.describe('held feed', () => {
  test.afterEach(async ({ page }) => {
    const recorded = await page.evaluate(() => window.__typing?.transitions ?? []);
    expect(recorded.length, 'the probe must observe the held transition').toBeGreaterThan(0);
    const stalled = recorded.filter(entry => entry.skipped && /timeout|timed out/i.test(entry.skipped));
    expect(stalled, 'the held update must not run into the native deadline').toEqual([]);
  });

  test('mid-text typing during feed preparation reaches the draft and keeps the caret', async ({ page }) => {
    await openComposer(page);
    await instrument(page);
    await placeCaret(page, 6);
    await beginFeed(page);
    await page.keyboard.type('XYZ');
    const during = await state(page);
    await releaseFeed(page);
    expect.soft(await focusLosses(page, PROMPT), 'the prompt must keep focus throughout typing').toBe(0);
    expect.soft(during.store, 'every native input must reach draft.prompt during preparation').toBe('alpha XYZomega');
    expect.soft(await state(page)).toMatchObject({ dom: 'alpha XYZomega', store: 'alpha XYZomega', start: 9, end: 9, active: PROMPT });
  });

  test('the submit shortcut during feed preparation submits once', async ({ page }) => {
    await openComposer(page);
    await instrument(page);
    await field(page).focus();
    await beginFeed(page);
    await page.keyboard.press('ControlOrMeta+Enter');
    await releaseFeed(page);
    await expect.poll(() => generated(page), { message: 'the React submit shortcut must survive preparation' }).toBe(1);
  });

  test('a later background update keeps text typed during preparation', async ({ page }) => {
    await openComposer(page);
    await instrument(page);
    await placeCaret(page, 6);
    await beginFeed(page);
    await page.keyboard.type('XYZ');
    await releaseFeed(page);
    // Any Composer re-render rewrites the field from the draft: a draft that
    // missed the keystrokes used to erase them and throw the caret to the end.
    await beginResolving(page);
    await expect(field(page)).toHaveValue('alpha XYZomega');
    expect(await state(page)).toMatchObject({ store: 'alpha XYZomega', start: 9, end: 9 });
  });

  test('Generate after preparation submits the text visible in the field', async ({ page }) => {
    await openComposer(page);
    await instrument(page);
    await placeCaret(page, 6);
    await beginFeed(page);
    await page.keyboard.type('XYZ');
    await releaseFeed(page);
    await page.keyboard.press('ControlOrMeta+Enter');
    await expect.poll(() => generated(page)).toBe(1);
    const sent = await page.evaluate(async () => {
      const history = await (await fetch('/api/history')).json() as { items: { id: string; prompt: string }[] };
      return history.items.find(item => item.id === 'studio-generated-1')?.prompt;
    });
    expect(sent, 'Generate must submit every visible edit').toBe('alpha XYZomega');
  });

  for (const path of ['programmatic', 'keyboard'] as const) {
    test(`${path} focus entering the prompt during preparation survives the commit`, async ({ page }) => {
      await openComposer(page);
      await instrument(page);
      // React records the focused element when the commit begins and restores
      // it afterwards: start from Generate (or the prompt's Tab predecessor).
      await page.getByRole('button', { name: 'Generate', exact: true }).focus();
      if (path === 'keyboard') {
        await field(page).focus();
        await page.keyboard.press('Shift+Tab');
      }
      await beginFeed(page);
      if (path === 'programmatic') await field(page).focus();
      else await page.keyboard.press('Tab');
      await expect(field(page), 'focus entered the prompt before the mutation').toBeFocused();
      await releaseFeed(page);
      expect((await state(page)).active).toBe(PROMPT);
    });
  }

  test('a caret press during preparation keeps prompt focus and moves the caret', async ({ page }) => {
    await openComposer(page);
    await instrument(page);
    for (const text of ['alpha omega', '']) {
      await field(page).fill(text);
      await page.waitForTimeout(700);
      await placeCaret(page, text.length);
      const box = await promptBox(page);
      await beginFeed(page);
      // On the first text line: a press below the last line puts the caret at
      // the end of the text in WebKit.
      await page.mouse.click(box.x + 10, box.y + 12);
      const during = await state(page);
      await releaseFeed(page);
      expect.soft(during.active, 'focus must stay in the prompt even during preparation').toBe(PROMPT);
      if (text !== '') expect.soft(during.start, 'the press must move the caret to the pressed position').toBeLessThan(3);
      expect.soft((await state(page)).collapsed, 'a root-targeted inside press must not minimize even an empty draft').toBeNull();
      await expect(field(page)).toBeFocused();
    }
  });

  test('a press on another control during preparation activates it once', async ({ page }) => {
    await openComposer(page);
    await instrument(page);
    await field(page).focus();
    const box = await page.getByRole('button', { name: 'Generate', exact: true }).boundingBox();
    if (!box) throw new Error('Missing Generate');
    await beginFeed(page);
    await page.mouse.click(box.x + box.width / 2, box.y + box.height / 2);
    await releaseFeed(page);
    await expect.poll(() => generated(page), { message: 'the press must reach Generate' }).toBe(1);
    await page.waitForTimeout(300);
    expect(await generated(page), 'and activate it only once').toBe(1);
  });

  test('a prompt press while the dock is captured reaches the prompt', async ({ page }) => {
    await openComposer(page);
    await instrument(page);
    await placeCaret(page, 'alpha omega'.length);
    const box = await promptBox(page);
    await beginFeed(page, true);
    await releaseFeed(page, true);
    await page.mouse.click(box.x + 20, box.y + 12);
    const result = await state(page);
    await finishFrozen(page);
    expect(result.active, 'a press during the dock snapshot must reach the prompt').toBe(PROMPT);
    expect(result.start, 'a delivered press must reposition the caret').toBeLessThan('alpha omega'.length);
  });
});
