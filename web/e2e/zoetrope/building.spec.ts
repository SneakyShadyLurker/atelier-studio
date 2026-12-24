import { expect, test, type Page } from '@playwright/test';
import { button, desk, editDraft, openDesk, prompt } from './deskPage';

/** Mean grey of the letters' own ink in a strip of a screenshot. The wall
 * is hidden, so what is left is only the cut lettering. */
async function ink(page: Page, clip: { x: number; y: number; width: number; height: number }) {
  const shot = (await page.screenshot({ clip })).toString('base64');
  return page.evaluate(async data => {
    const image = new Image();
    image.src = 'data:image/png;base64,' + data;
    await image.decode();
    const canvas = Object.assign(document.createElement('canvas'), { width: image.width, height: image.height });
    const context = canvas.getContext('2d');
    if (!context) throw new Error('No canvas');
    context.drawImage(image, 0, 0);
    const { data: bytes } = context.getImageData(0, 0, canvas.width, canvas.height);
    let light = 0;
    let dark = 0;
    for (let i = 0; i < bytes.length; i += 4) {
      const value = bytes[i] ?? 0;
      if (value > 215) light++;
      else if (value < 45) dark++;
    }
    return { light, dark };
  }, shot);
}

test('the prompt is one run of text that the sunbeam splits into light and dark letters', async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.setViewportSize({ width: 1440, height: 900 });
  await openDesk(page);
  const lead = page.locator('[data-sentence] [data-lead]');
  await expect(lead).toHaveCount(1);
  await page.addStyleTag({ content: '[data-scene]{visibility:hidden!important} body, #root > div{background:#808080!important} [data-cut]{filter:none!important}' });
  for (const sun of [37, 55]) {
    await page.addStyleTag({ content: `:root{--sun:${String(sun)}deg!important}` });
    const box = await lead.boundingBox();
    if (!box) throw new Error('Missing prompt');
    const first = { x: box.x, y: box.y + box.height * 0.6, width: 70, height: box.height * 0.36 };
    const last = { x: box.x + box.width - 190, y: box.y, width: 190, height: Math.min(110, box.height * 0.4) };
    const shade = await ink(page, first);
    const lit = await ink(page, last);
    expect(shade.light).toBeGreaterThan(50);
    expect(shade.dark).toBe(0);
    expect(lit.dark).toBeGreaterThan(50);
  }
});

test('whatever can be pressed stands on light, fixed words do not, and nothing has a frame', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await openDesk(page);
  const found = await page.evaluate(() => {
    const controls = [...document.querySelectorAll<HTMLElement>('[data-zoetrope-bar] button, [data-desk] button')]
      .filter(node => node.checkVisibility() && !node.hasAttribute('data-unlit') && !node.matches(':disabled, [aria-disabled="true"]'));
    return {
      count: controls.length,
      dark: controls.filter(node => {
        const slot = getComputedStyle(node, '::after');
        return slot.content === 'none' || slot.opacity === '0' || parseFloat(slot.height) < 1;
      }).map(node => node.outerHTML.slice(0, 120)),
      framed: controls.filter(node => {
        const style = getComputedStyle(node);
        return parseFloat(style.borderTopWidth) > 0 || parseFloat(style.borderTopLeftRadius) > 0;
      }).map(node => node.outerHTML.slice(0, 120)),
      fixed: getComputedStyle(document.querySelector('[data-joint]') ?? document.body, '::after').content,
    };
  });
  expect(found.count).toBeGreaterThan(12);
  expect(found.dark).toEqual([]);
  expect(found.framed).toEqual([]);
  expect(found.fixed).toBe('none');
});

for (const [width, height] of [[360, 640], [390, 844], [768, 1024], [820, 1180], [844, 390], [1024, 768], [1280, 720], [1440, 900], [1920, 1080], [2560, 1200]] as const) {
  test(`the building fits ${String(width)} by ${String(height)} without a sideways scroll or an overlap`, async ({ page }) => {
    await page.setViewportSize({ width, height });
    await openDesk(page);
    await expect.poll(() => page.locator('[data-sentence]').getAttribute('data-type')).not.toBeNull();
    const seen = await page.evaluate(() => {
      const box = (selector: string) => document.querySelector(selector)?.getBoundingClientRect();
      const groups = ['[data-sentence] [data-lead]', '[aria-label="Generation settings"]', '[data-desk-tools]', '[data-generate]', '[aria-label="Batch actions"]']
        .map(selector => ({ selector, box: box(selector) }));
      const hit: string[] = [];
      for (const [i, a] of groups.entries()) for (const b of groups.slice(i + 1)) {
        if (!a.box || !b.box) continue;
        const x = Math.min(a.box.right, b.box.right) - Math.max(a.box.left, b.box.left);
        const y = Math.min(a.box.bottom, b.box.bottom) - Math.max(a.box.top, b.box.top);
        // The lead's clip reaches a little past its letters.
        if (x > 2 && y > 14) hit.push(a.selector + ' and ' + b.selector + ' by ' + y.toFixed(0));
      }
      const front = box('[data-front]');
      return { sideways: document.documentElement.scrollWidth - innerWidth, hit, front: front ? front.height : 0, bottom: box('[data-generate]')?.bottom ?? 0 };
    });
    expect(seen.sideways).toBeLessThanOrEqual(0);
    expect(seen.hit).toEqual([]);
    expect(seen.front).toBeGreaterThanOrEqual(86);
    expect(seen.bottom).toBeLessThanOrEqual(height + 1);
  });
}

/** Every control in sight: at least 44 by 44 px, not covered and clear of its
 * neighbours. In rows that scroll only the part in view counts. */
const crowding = (page: Page) => page.evaluate(() => {
  const scrollers = '[data-runs-out], [data-desk-tools], [aria-label="Generation settings"], [data-desk], [data-testid="canvas-scroller"]';
  const name = (node: Element) => (node.getAttribute('aria-label') ?? node.textContent).slice(0, 24);
  const bar = document.querySelector('[data-keyboard]') ? '' : '[data-zoetrope-bar] :is(button, a, input), ';
  const wrong: string[] = [];
  const boxes = Array.from(document.querySelectorAll<HTMLElement>(bar + '[data-desk] :is(button, textarea)'))
    .filter(node => node.checkVisibility({ visibilityProperty: true }) && !node.closest('[inert]') && node.offsetWidth > 0)
    .map(node => {
      const box = node.getBoundingClientRect();
      if (box.width < 43.5 || box.height < 43.5) wrong.push('small: ' + name(node));
      let { left, top, right, bottom } = box;
      for (let host = node.parentElement?.closest(scrollers); host; host = host.parentElement?.closest(scrollers)) {
        if (getComputedStyle(host).overflowX === 'visible') continue;
        const edge = host.getBoundingClientRect();
        left = Math.max(left, edge.left);
        top = Math.max(top, edge.top);
        right = Math.min(right, edge.right);
        bottom = Math.min(bottom, edge.bottom);
      }
      return { node, left, top, right, bottom };
    }).filter(box => box.right - box.left > 4 && box.bottom - box.top > 4);
  for (const [i, box] of boxes.entries()) {
    if (box.left < -1 || box.right > innerWidth + 1 || box.bottom > innerHeight + 1) wrong.push('outside: ' + name(box.node));
    const top = document.elementFromPoint((box.left + box.right) / 2, (box.top + box.bottom) / 2);
    if (top && !box.node.contains(top) && !top.contains(box.node)) wrong.push('covered: ' + name(box.node) + ' by ' + name(top));
    for (const other of boxes.slice(i + 1)) {
      const x = Math.min(box.right, other.right) - Math.max(box.left, other.left);
      const y = Math.min(box.bottom, other.bottom) - Math.max(box.top, other.top);
      if (x > 2 && y > 2) wrong.push('overlap: ' + name(box.node) + ' and ' + name(other.node));
    }
  }
  return wrong;
});

const states: Record<string, { params: string; go?: (page: Page) => Promise<void> }> = {
  'a picture': { params: '&fork=words' },
  'its prompt in the editor': { params: '&fork=words', go: async page => { await button(page, 'Edit prompt').click(); } },
  'a long draft': { params: '', go: async page => {
    await editDraft(page, 'A lighthouse above the bay. ' + 'the light and the water and '.repeat(30));
    await button(page, 'Done').click();
    await expect(button(page, 'Show full prompt')).toBeVisible();
  } },
  'no models': { params: '&fork=words&modelsFail=9', go: async page => { await expect(button(page, 'Retry loading models')).toBeVisible({ timeout: 10_000 }); } },
  'a failed refresh': { params: '&fork=words', go: async page => {
    await page.evaluate(() => {
      const original = window.fetch.bind(window);
      window.fetch = Object.assign((...args: Parameters<typeof fetch>) => {
        const input = args[0];
        const url = new URL(input instanceof Request ? input.url : String(input), location.href);
        return url.pathname === '/api/history' ? Promise.resolve(Response.json({ error: 'History unavailable' }, { status: 400 })) : original(...args);
      }, original);
      // What another tab says after it changed something.
      new BroadcastChannel('atelier-history').postMessage({ type: 'invalidate', batchId: 'studio-batch-4' });
    });
    const retry = button(page, 'Retry');
    await expect(retry).toBeVisible();
    await retry.click({ trial: true });
  } },
  'an older picture': { params: '&batches=12', go: async page => {
    for (let i = 0; i < 18; i++) await page.locator('[data-strip-target]').press('ArrowLeft');
    const newest = button(page, 'Newest');
    await expect(newest).toBeVisible();
    await newest.click({ trial: true });
  } },
  'an older picture and no models': { params: '&batches=12&modelsFail=9', go: async page => {
    for (let i = 0; i < 18; i++) await page.locator('[data-strip-target]').press('ArrowLeft');
    await expect(button(page, 'Newest')).toBeVisible();
    await expect(button(page, 'Retry loading models')).toBeVisible({ timeout: 10_000 });
    await button(page, 'Edit prompt').click();
    await expect(desk(page).locator('textarea')).toBeInViewport({ ratio: 1 });
  } },
  'a keyboard': { params: '', go: async page => {
    await editDraft(page, 'A lighthouse');
    await page.evaluate(() => {
      const height = Math.round(innerHeight * 0.45);
      Object.defineProperty(window, 'innerHeight', { configurable: true, value: height });
      Object.defineProperty(window.visualViewport, 'height', { configurable: true, value: height });
      window.visualViewport?.dispatchEvent(new Event('resize'));
    });
    await expect(desk(page)).toHaveAttribute('data-keyboard');
    await expect(prompt(page)).toBeFocused();
  } },
};

for (const [width, height, among] of [
  [320, 390, ['a picture', 'its prompt in the editor']],
  [320, 480, ['a picture']],
  [320, 568, ['a picture', 'no models', 'an older picture', 'a failed refresh']],
  [320, 640, ['an older picture and no models']],
  [360, 568, ['a picture', 'its prompt in the editor', 'a long draft']],
  [390, 520, ['a failed refresh']],
  [390, 844, ['its prompt in the editor', 'a long draft', 'no models', 'a keyboard']],
  [640, 480, ['its prompt in the editor', 'a long draft', 'a keyboard']],
  [820, 560, ['its prompt in the editor', 'a failed refresh']],
  [844, 390, ['a failed refresh']],
  [1024, 768, ['no models', 'an older picture']],
] as const) {
  for (const name of among) {
    test(`no control is crowded at ${String(width)} by ${String(height)} with ${name}`, async ({ page }) => {
      await page.emulateMedia({ reducedMotion: 'reduce' });
      await page.setViewportSize({ width, height });
      await openDesk(page, states[name]?.params);
      await states[name]?.go?.(page);
      await expect.poll(() => crowding(page)).toEqual([]);
    });
  }
}

test('all five settings fit the narrowest phone without scrolling', async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 568 });
  await openDesk(page, '&batches=12');
  await states['an older picture']?.go?.(page);
  const settings = desk(page).getByRole('group', { name: 'Generation settings' });
  await expect(settings.getByRole('button')).toHaveCount(5);
  expect(await settings.evaluate(node => node.scrollWidth - node.clientWidth)).toBe(0);
});

test('letters on the docked desk of Line up stay light, where no sunbeam falls', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.addInitScript(() => { localStorage.setItem('atelier.ui', 'zoetrope'); });
  await page.goto('/e2e/studio/index.html?layout=lines&handoffs=1');
  await prompt(page).fill('A long sentence about a lighthouse above the bay that runs over the whole first line');
  await button(page, 'Done').click();
  const lead = desk(page).locator('[data-lead]');
  expect(await lead.evaluate(node => [getComputedStyle(node).getPropertyValue('--cut-sun'), getComputedStyle(node).getPropertyValue('--cut-shade')])).toEqual(['#f7f7f7', '#f7f7f7']);
});

test('a surface opens without a moving edge under reduced motion', async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await openDesk(page, '&fork=words');
  await desk(page).getByRole('spinbutton', { name: 'lighting' }).click();
  const menu = page.locator('[role=dialog][data-axis-menu]');
  await expect(menu).toBeVisible();
  const reveal = await menu.evaluate(node => {
    const find = (rules: CSSRuleList): string[] => Array.from(rules).flatMap(rule =>
      rule instanceof CSSMediaRule ? matchMedia(rule.conditionText).matches ? find(rule.cssRules) : []
        : rule instanceof CSSKeyframesRule && rule.name === getComputedStyle(node).animationName ? [rule.cssText] : []);
    return Array.from(document.styleSheets).flatMap(sheet => find(sheet.cssRules)).at(-1) ?? 'none';
  });
  expect(reveal).toContain('opacity');
  expect(reveal).not.toContain('clip-path');
});

test('a search that still filters keeps its light on after the field closes', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await openDesk(page, '&batches=4');
  const search = page.getByRole('button', { name: 'Search prompts' });
  await search.click();
  await page.getByRole('searchbox').fill('harbour');
  await page.getByRole('searchbox').blur();
  await expect(search).toHaveAttribute('aria-description', 'Showing pictures that match harbour');
  expect(await search.evaluate(node => getComputedStyle(node, '::after').transform)).toBe('matrix(1, 0, 0, 2.4, 0, 0)');
});

test('a compact Generate still says how many prompts it sends', async ({ page }) => {
  await page.setViewportSize({ width: 360, height: 568 });
  await openDesk(page);
  await editDraft(page, 'Sea {{var::lighting}}');
  await button(page, 'Done').click();
  await desk(page).getByRole('spinbutton').click();
  await page.getByRole('button', { name: 'Queue one of each (3)' }).click();
  const generate = button(page, 'Generate 4 prompts');
  await expect(generate).toBeVisible();
  expect(await generate.innerText()).toMatch(/Generate\s*4$/);
  // A queue holds up to 200 prompts.
  expect(await generate.evaluate(node => {
    const count = node.querySelector('[data-prompts]')?.firstChild;
    if (!count) throw new Error('Missing number');
    count.textContent = '200';
    const inside = document.createRange();
    inside.selectNodeContents(node);
    const boxes = Array.from(inside.getClientRects()).filter(box => box.width > 1);
    const button = node.getBoundingClientRect();
    return Math.max(...boxes.map(box => box.right)) <= button.right && Math.min(...boxes.map(box => box.left)) >= button.left;
  })).toBe(true);
});

test.describe('on a touch screen', () => {
  test.use({ hasTouch: true, isMobile: true, viewport: { width: 390, height: 844 } });
  test('short words side by side each keep 44 px to tap', async ({ page }) => {
    await openDesk(page);
    await editDraft(page, '{{var::lighting}} {{var::lighting}} over the bay');
    await button(page, 'Done').click();
    await expect(desk(page).getByRole('spinbutton')).toHaveCount(2);
    const reach = await desk(page).getByRole('spinbutton').evaluateAll(words => {
      // The shortest values a list can hold.
      for (const word of words) {
        word.setAttribute('data-short', 'true');
        if (word.firstElementChild) word.firstElementChild.textContent = '1';
      }
      return words.map(word => {
        const box = word.getBoundingClientRect();
        return Array.from({ length: innerWidth }, (_, x) => x)
          .filter(x => word.contains(document.elementFromPoint(x, box.top + box.height / 2))).length;
      });
    });
    for (const width of reach) expect(width).toBeGreaterThanOrEqual(44);
  });
});

// WebKit can finish a face without saying so. The size measured in the
// fallback face would then stay.
test('the prompt takes its full size once its own face has loaded', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await openDesk(page, '&fork=words');
  await expect.poll(async () => Number(await desk(page).locator('[data-sentence]').getAttribute('data-type'))).toBeGreaterThan(90);
});
