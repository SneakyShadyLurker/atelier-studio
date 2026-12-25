import type { Locator, Page } from '@playwright/test';
import { expect, test } from '@playwright/test';
import { TEXT_TASKS } from '@atelier/shared';

/*
 * Settings (`?view=settings`) against the offline studio fixture. The image
 * models come from `imageSettings=1`, the text models from the populated setup
 * (`textModels=1`): Atlas (low/medium/high effort) is the
 * default at High effort, Enhance is assigned to Quill (fixed effort), Test
 * Alpha is always written by Atlas at Low effort, and the signed-in person
 * picked Quill for Story planner. `textAdmin=1` makes them a text admin;
 * without it the admin probe 404s.
 */

const STUDIO = '/e2e/studio/index.html?view=settings';
const ADMIN = `${STUDIO}&section=shared-setup&textAdmin=1&textModels=1`;
const PERSON = `${STUDIO}&section=text-models&textModels=1`;

interface TextWrite {
  readonly path: string;
  readonly body: unknown;
}

const textWrites = (page: Page) => page.evaluate(() =>
  (window as Window & { __studioTextWrites?: TextWrite[] }).__studioTextWrites ?? []);

const noHorizontalOverflow = (page: Page) => page.evaluate(() =>
  document.documentElement.scrollWidth <= window.innerWidth + 1);

const view = (page: Page) => page.getByRole('region', { name: 'Settings', exact: true });
const sections = (page: Page) => page.getByRole('navigation', { name: 'Settings sections', exact: true });
const section = (page: Page, name: string) => sections(page).getByRole('button', { name, exact: true });

async function box(locator: Locator) {
  const rect = await locator.boundingBox();
  if (!rect) throw new Error('element has no box');
  return rect;
}

/** Every feature row of Shared setup puts its controls under the label, full width, with nothing scrolling sideways. */
async function expectStackedRows(page: Page) {
  await page.goto(ADMIN);
  const features = page.getByRole('region', { name: 'Features', exact: true });
  await expect(features.getByRole('button', { name: 'Default model, currently Atlas', exact: true })).toBeVisible();
  const triggers = view(page).getByRole('button', { name: /^(Default model|Model for .+|Prompt writer for .+), currently / });
  // Default model, one row per feature and two image models.
  await expect(triggers).toHaveCount(1 + TEXT_TASKS.length + 2);
  const rows = await triggers.evaluateAll((buttons) => buttons.map((button) => {
    // Model chip → its slot → the controls grid → the feature row.
    const controls = button.parentElement?.parentElement;
    const row = controls?.parentElement;
    const main = row?.firstElementChild;
    if (!controls || !row || !main || main === controls) throw new Error('missing feature row');
    const label = button.getAttribute('aria-label') ?? '';
    const [controlsBox, mainBox, rowBox] = [controls, main, row].map((node) => node.getBoundingClientRect());
    if (!controlsBox || !mainBox || !rowBox) throw new Error('missing feature row box');
    return {
      label,
      below: controlsBox.top >= mainBox.bottom - 0.5,
      fullWidth: Math.abs(controlsBox.width - rowBox.width) <= 1,
      inside: controlsBox.right <= rowBox.right + 0.5 && controls.scrollWidth <= controls.clientWidth + 1,
    };
  }));
  for (const row of rows) {
    expect(row, row.label).toEqual({ label: row.label, below: true, fullWidth: true, inside: true });
  }
  expect(await noHorizontalOverflow(page)).toBe(true);
  expect(await view(page).evaluate((element) => [...element.querySelectorAll('[data-zone]')]
    .every((node) => node.scrollWidth <= node.clientWidth + 1))).toBe(true);
}

test.describe('Settings for someone who is not a text admin', () => {
  test('lists only their own sections, and Text models leaves out a gated Prompt Library', async ({ page }) => {
    await page.goto(`${PERSON}&libraryGated=1`);
    await expect(view(page).getByRole('heading', { level: 2, name: 'Settings', exact: true })).toBeVisible();
    await expect(sections(page).getByRole('button')).toHaveText(['Image models', 'Text models', 'Appearance']);
    const picks = page.getByRole('region', { name: 'Your picks', exact: true });
    await expect(picks.getByRole('heading', { level: 3, name: 'Your picks', exact: true })).toBeVisible();
    await expect(page.getByRole('region', { name: 'Features', exact: true })).toHaveCount(0);
    await expect(page.getByRole('button', { name: 'Add provider', exact: true })).toHaveCount(0);
    await expect(picks.getByRole('group', { name: 'Composer', exact: true })).toBeVisible();
    await expect(picks.getByRole('group', { name: 'Stories', exact: true })).toBeVisible();
    await expect(picks.getByRole('group', { name: 'Prompt Library', exact: true })).toHaveCount(0);
    await expect(picks.getByRole('button', { name: /^Text model for AI fill,/ })).toHaveCount(0);
    // The locked prompt writer is named above the rows.
    await expect(view(page).getByRole('note')).toHaveText('Test Alpha is always written by Atlas, whichever model you pick.');
    // An unset row follows the shared setup: ↳ and the model it inherits.
    const motion = picks.getByRole('button', { name: /^Text model for Motion writer,/ });
    await expect(motion).toHaveAccessibleName('Text model for Motion writer, currently Shared setup (Atlas)');
    await expect(motion.locator('span').first()).toHaveText('↳ Atlas');
    await expect(picks.getByRole('button', { name: 'Text model for Enhance, currently Shared setup (Quill)', exact: true })).toBeVisible();
    await expect(picks.getByRole('button', { name: 'Text model for Story planner, currently Quill', exact: true })).toBeVisible();
    await motion.click();
    const menu = page.getByRole('listbox', { name: /^Text model for Motion writer,/ });
    await expect(menu.getByRole('option').first()).toHaveAccessibleName('Shared setup (Atlas)');
    await menu.getByRole('option', { name: 'Atlas', exact: true }).click();
    await expect(menu).toHaveCount(0);
    await expect(motion).toHaveAccessibleName('Text model for Motion writer, currently Atlas');
    const effort = picks.getByRole('button', { name: /^Reasoning effort for Motion writer,/ });
    await expect(effort).toHaveAccessibleName('Reasoning effort for Motion writer, currently Default effort');
    expect(await textWrites(page)).toEqual([{ path: '/api/text-models/tasks/motion', body: { modelId: 'text-model-atlas' } }]);
  });

  test('lists the Prompt Library features once the Library answers', async ({ page }) => {
    await page.goto(PERSON);
    const picks = page.getByRole('region', { name: 'Your picks', exact: true });
    await expect(picks.getByRole('group', { name: 'Prompt Library', exact: true })).toBeVisible();
    await expect(picks.getByRole('button', { name: 'Text model for AI fill, currently Shared setup (Atlas)', exact: true })).toBeVisible();
  });

  test('a link to a section for everyone lands on their own Text models', async ({ page }) => {
    await page.goto(`${STUDIO}&section=providers&textModels=1`);
    await expect(page.getByRole('region', { name: 'Your picks', exact: true })).toBeVisible();
    await expect(section(page, 'Text models')).toHaveAttribute('aria-current', 'page');
    expect(new URL(page.url()).searchParams.get('section')).toBe('text-models');
  });

  test('steps and sizes need no Prompt Library access', async ({ page }) => {
    await page.goto(`${STUDIO}&imageSettings=1&libraryGated=1`);
    await expect(page.getByRole('button', { name: 'Prompt Library', exact: true })).toHaveCount(0);
    await expect(page.getByRole('spinbutton', { name: /^Steps for Studio Draft,/ })).toHaveValue('8');
  });
});

test.describe('Image models', () => {
  const IMAGES = `${STUDIO}&imageSettings=1`;

  test('one entry holds a model’s steps and sizes, and its Reset leaves with the last change', async ({ page }) => {
    await page.goto(IMAGES);
    const h3 = page.getByRole('group', { name: 'MiniMax H3 Image', exact: true });
    const steps = h3.getByRole('spinbutton');
    await expect(steps).toHaveValue('20');
    await expect(h3.getByRole('button', { name: 'Size for MiniMax H3 Image, currently 8 MP', exact: true })).toBeVisible();
    await expect(h3.getByRole('switch', { name: 'Downsize MiniMax H3 Image to 2K', exact: true })).toBeChecked();
    const before = await box(steps);
    await steps.fill('32');
    await steps.press('Enter');
    await expect(h3.getByText('Default 20', { exact: true })).toBeVisible();
    // The notice grows into the free space: the field itself does not move.
    expect(await box(steps)).toEqual(before);
    const reset = h3.getByRole('button', { name: 'Reset MiniMax H3 Image to its defaults', exact: true });
    await reset.focus();
    await page.keyboard.press('Enter');
    await expect(reset).toHaveCount(0);
    await expect(steps).toHaveValue('20');
    await expect(steps).toBeFocused();
    await expect(h3.getByRole('button', { name: 'Size for MiniMax H3 Image, currently 16 MP (default)', exact: true })).toBeVisible();
  });

  test('a switch keeps keyboard focus while its change saves', async ({ page }) => {
    await page.goto(IMAGES);
    const fast = page.getByRole('switch', { name: 'MOSS fast mode', exact: true });
    await fast.focus();
    await page.keyboard.press('Space');
    await expect(fast).toBeChecked();
    await expect(fast).toBeFocused();
  });

  test('the key panel opens the key dialog and takes focus back', async ({ page }) => {
    await page.goto(IMAGES);
    const add = page.getByRole('button', { name: 'Add key', exact: true });
    await add.focus();
    await page.keyboard.press('Enter');
    const dialog = page.getByRole('dialog', { name: 'Add your Google API key', exact: true });
    await expect(dialog).toBeVisible();
    await dialog.getByRole('button', { name: 'Cancel', exact: true }).click();
    await expect(dialog).toHaveCount(0);
    await expect(add).toBeFocused();
  });
});

test.describe('Appearance', () => {
  test('System follows the device again after the rail’s theme button chose one', async ({ page }) => {
    await page.emulateMedia({ colorScheme: 'dark' });
    await page.goto(`${STUDIO}&section=appearance`);
    const theme = page.getByRole('radiogroup', { name: 'Theme', exact: true });
    const root = page.locator('html');
    await expect(theme.getByRole('radio', { name: 'System', exact: true })).toBeChecked();
    await expect(root).toHaveAttribute('data-theme', 'dark');
    await page.getByRole('button', { name: 'Switch to light theme', exact: true }).click();
    await expect(theme.getByRole('radio', { name: 'Light', exact: true })).toBeChecked();
    await expect(root).toHaveAttribute('data-theme', 'light');
    await theme.getByText('System', { exact: true }).click();
    await expect(root).toHaveAttribute('data-theme', 'dark');
    await page.emulateMedia({ colorScheme: 'light' });
    await expect(root).toHaveAttribute('data-theme', 'light');
  });
});

test.describe('the section list', () => {
  const EVERYTHING = `${STUDIO}&textAdmin=1&textModels=1&imageSettings=1`;

  test('keeps focus on the pressed row, has an address per section, and Back returns through them', async ({ page }) => {
    await page.goto(EVERYTHING);
    await expect(sections(page).getByRole('group', { name: 'For you', exact: true }).getByRole('button')).toHaveText(['Image models', 'Text models', 'Appearance']);
    await expect(sections(page).getByRole('group', { name: 'Text models for everyone', exact: true }).getByRole('button')).toHaveText(['Shared setup', 'Providers']);
    const providers = section(page, 'Providers');
    await providers.focus();
    await page.keyboard.press('Enter');
    await expect(providers).toHaveAttribute('aria-current', 'page');
    // Add provider is the section's first row, above the inventory.
    const add = page.getByRole('button', { name: 'Add provider', exact: true });
    const provider = page.getByRole('region', { name: 'Preview provider', exact: true });
    await expect(provider).toBeVisible();
    expect((await box(add)).y).toBeLessThan((await box(provider)).y);
    await expect(providers).toBeFocused();
    expect(new URL(page.url()).search).toContain('section=providers');
    await page.goBack();
    await expect(section(page, 'Image models')).toHaveAttribute('aria-current', 'page');
    await expect(page.getByRole('region', { name: 'Local models', exact: true })).toBeVisible();
  });

  test('each section starts at its top', async ({ page }) => {
    await page.setViewportSize({ width: 1280, height: 640 });
    await page.goto(ADMIN);
    const body = view(page).locator('[data-zone="body"]');
    await expect(page.getByRole('region', { name: 'Features', exact: true })).toBeVisible();
    await body.evaluate((element) => { element.scrollTop = 400; });
    await section(page, 'Text models').click();
    await expect(page.getByRole('region', { name: 'Your picks', exact: true })).toBeVisible();
    await expect(body).toHaveCount(1);
    expect(await body.evaluate((element) => element.scrollTop)).toBe(0);
  });

  test('stands beside the sheets when there is room and above them when there is not', async ({ page }) => {
    for (const [width, beside] of [[1440, true], [1180, true], [1024, false], [780, false], [390, false]] as const) {
      await page.setViewportSize({ width, height: 900 });
      await page.goto(EVERYTHING);
      await expect(page.getByRole('region', { name: 'Local models', exact: true })).toBeVisible();
      const [list, body] = await Promise.all([box(sections(page)), box(view(page).locator('[data-zone="body"]'))]);
      if (beside) expect(list.x + list.width, `beside at ${String(width)}`).toBeLessThanOrEqual(body.x);
      else expect(list.y + list.height, `above at ${String(width)}`).toBeLessThanOrEqual(body.y + 1);
      expect(await noHorizontalOverflow(page), `no sideways scroll at ${String(width)}`).toBe(true);
    }
  });

  test('a short window scrolls the list, so its last section can be pressed', async ({ page }) => {
    await page.setViewportSize({ width: 1280, height: 240 });
    await page.goto(EVERYTHING);
    const providers = section(page, 'Providers');
    await sections(page).hover();
    await page.mouse.wheel(0, 400);
    await expect(providers).toBeInViewport({ ratio: 1 });
    await providers.click();
    await expect(page.getByRole('button', { name: 'Add provider', exact: true })).toBeVisible();
    // A link straight to it brings it into view by itself.
    await page.goto(`${EVERYTHING}&section=providers`);
    await expect(providers).toBeInViewport({ ratio: 1 });
    // Not while the keyboard is on another row: that one stays in view.
    await page.goto(`${EVERYTHING}&section=providers&adminDelay=700`);
    const first = section(page, 'Image models');
    await first.focus();
    await expect(providers).toHaveCount(1);
    await expect(first).toBeFocused();
    await expect(first).toBeInViewport({ ratio: 1 });
  });

  test.describe('on a phone', () => {
    test.use({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true });

    test('scrolls the section in use into view, with full touch targets and nothing cut off', async ({ page }) => {
      // The admin's sections join the strip after it has settled.
      await page.goto(`${EVERYTHING}&section=providers&adminDelay=700`);
      await expect(section(page, 'Appearance')).toBeVisible();
      await expect(section(page, 'Providers')).toHaveCount(0);
      const strip = sections(page);
      const providers = section(page, 'Providers');
      await expect(providers).toHaveAttribute('aria-current', 'page');
      await expect.poll(async () => {
        const [outer, inner] = await Promise.all([box(strip), box(providers)]);
        return inner.x >= outer.x - 0.5 && inner.x + inner.width <= outer.x + outer.width + 0.5;
      }).toBe(true);
      for (const row of await strip.getByRole('button').all()) expect((await box(row)).height).toBeGreaterThanOrEqual(44);
      await section(page, 'Image models').tap();
      await expect(page.getByRole('region', { name: 'Local models', exact: true })).toBeVisible();
      for (const control of await view(page).locator('[data-zone="body"]').getByRole('spinbutton').all()) expect((await box(control)).height).toBeGreaterThanOrEqual(44);
      expect(await view(page).locator('[data-zone="body"]').evaluate((element) => element.scrollWidth <= element.clientWidth + 1)).toBe(true);
      expect(await noHorizontalOverflow(page)).toBe(true);
    });
  });
});

test.describe('Text models for everyone', () => {
  test('Providers without a provider offers to add one', async ({ page }) => {
    await page.goto(`${STUDIO}&section=providers&textAdmin=1`);
    await expect(view(page).getByRole('heading', { name: 'No text model yet', exact: true })).toBeVisible();
    await expect(view(page).getByRole('button', { name: 'Add provider', exact: true })).toBeVisible();
  });

  test('Shared setup shows each assignment with its effort and the writer with its mode', async ({ page }) => {
    await page.goto(ADMIN);
    const features = page.getByRole('region', { name: 'Features', exact: true });
    await expect(features.getByRole('button', { name: 'Default model, currently Atlas', exact: true })).toBeVisible();
    await expect(features.getByRole('button', { name: 'Reasoning effort for Default model, currently High effort', exact: true })).toBeVisible();
    for (const group of ['Composer', 'Stories', 'Prompt Library']) {
      await expect(features.getByRole('group', { name: group, exact: true })).toBeVisible();
    }
    await expect(features.getByRole('button', { name: 'Model for Enhance, currently Quill', exact: true })).toBeVisible();
    await expect(features.getByText('Fixed effort', { exact: true })).toHaveCount(1);
    // An unassigned feature follows the default model and offers no effort of its own.
    await expect(features.getByRole('button', { name: 'Model for Motion writer, currently Default model (Atlas)', exact: true })).toBeVisible();
    await expect(features.getByRole('button', { name: /^Reasoning effort for Motion writer,/ })).toHaveCount(0);
    const writers = page.getByRole('region', { name: 'Prompt writers', exact: true });
    await expect(writers.getByRole('button', { name: 'Prompt writer for Test Alpha, currently Atlas', exact: true })).toBeVisible();
    await expect(writers.getByRole('button', { name: 'Reasoning effort for Test Alpha, currently Low effort', exact: true })).toBeVisible();
    const modes = writers.getByRole('radiogroup', { name: 'When Test Alpha uses Atlas', exact: true });
    await expect(modes.getByRole('radio', { name: 'Always', exact: true })).toBeChecked();
    await expect(modes.getByRole('radio', { name: 'Unless someone picked their own', exact: true })).not.toBeChecked();
    await expect(writers.getByRole('button', { name: 'Prompt writer for GPT Image, currently No writer', exact: true })).toBeVisible();
    await expect(writers.getByRole('radiogroup')).toHaveCount(1);
  });

  test('saving an effort on the Default model sends the model and the effort', async ({ page }) => {
    await page.goto(ADMIN);
    const effort = page.getByRole('button', { name: /^Reasoning effort for Default model,/ });
    await expect(effort).toHaveAccessibleName('Reasoning effort for Default model, currently High effort');
    await effort.click();
    const menu = page.getByRole('listbox', { name: /^Reasoning effort for Default model,/ });
    await expect(menu.getByRole('option')).toHaveText(['Default effort', 'Low', 'Medium', 'High']);
    await menu.getByRole('option', { name: 'Low', exact: true }).click();
    await expect(menu).toHaveCount(0);
    await expect(effort).toHaveAccessibleName('Reasoning effort for Default model, currently Low effort');
    expect(await textWrites(page)).toEqual([
      { path: '/api/text-routing/defaults/default', body: { modelId: 'text-model-atlas', effort: 'low' } },
    ]);
    await effort.click();
    await page.getByRole('option', { name: 'Default effort', exact: true }).click();
    await expect(effort).toHaveAccessibleName('Reasoning effort for Default model, currently Default effort');
    expect((await textWrites(page)).at(-1)).toEqual({ path: '/api/text-routing/defaults/default', body: { modelId: 'text-model-atlas', effort: null } });
  });

  test('"Use the shared model" clears the admin’s own pick', async ({ page }) => {
    await page.goto(ADMIN);
    const features = page.getByRole('region', { name: 'Features', exact: true });
    const note = features.getByText('Your own pick here is Quill.', { exact: false });
    await expect(note).toHaveCount(1);
    const stories = features.getByRole('group', { name: 'Stories', exact: true });
    await expect(stories.getByText('Your own pick here is Quill.', { exact: false })).toBeVisible();
    await stories.getByRole('button', { name: 'Use the shared model', exact: true }).click();
    await expect(note).toHaveCount(0);
    await expect(features.getByRole('button', { name: 'Use the shared model', exact: true })).toHaveCount(0);
    expect(await textWrites(page)).toEqual([{ path: '/api/text-models/tasks/storytelling', body: { modelId: null } }]);
    // Their own Text models now shows Story planner following the shared setup.
    await section(page, 'Text models').click();
    await expect(page.getByRole('button', { name: 'Text model for Story planner, currently Shared setup (Atlas)', exact: true })).toBeVisible();
  });

  test.describe('on a phone', () => {
    test.use({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true });

    test('Shared setup stacks each row with its controls below the label and never scrolls sideways', async ({ page }) => {
      await expectStackedRows(page);
    });
  });

  test.describe('in a narrow content column', () => {
    // Just past the phone breakpoint: the phone rules do not apply, and the
    // view's own column is under 640px beside the open sidebar.
    test.use({ viewport: { width: 900, height: 1000 } });

    test('Shared setup stacks its rows by the space the view has, not by the viewport', async ({ page }) => {
      await expectStackedRows(page);
    });
  });

  test.describe('on a wide window', () => {
    test.use({ viewport: { width: 1440, height: 900 } });

    test('Shared setup keeps label and controls on one line, the chips in one column', async ({ page }) => {
      await page.goto(ADMIN);
      const features = page.getByRole('region', { name: 'Features', exact: true });
      const defaultChip = features.getByRole('button', { name: 'Default model, currently Atlas', exact: true });
      await expect(defaultChip).toBeVisible();
      const chips = features.getByRole('button', { name: /^(Default model|Model for .+), currently / });
      await expect(chips).toHaveCount(1 + TEXT_TASKS.length);
      const geometry = await chips.evaluateAll((buttons) => buttons.map((button) => {
        const controls = button.parentElement?.parentElement;
        const main = controls?.parentElement?.firstElementChild;
        if (!controls || !main) throw new Error('missing feature row');
        const chipBox = button.getBoundingClientRect();
        const mainBox = main.getBoundingClientRect();
        return { left: Math.round(chipBox.left), width: Math.round(chipBox.width), beside: chipBox.left >= mainBox.right - 0.5 };
      }));
      const first = geometry[0];
      if (!first) throw new Error('no chips');
      for (const chip of geometry) expect(chip).toEqual({ left: first.left, width: first.width, beside: true });
      // Wide enough for a long model name behind the inherited-value arrow.
      expect(first.width).toBeGreaterThanOrEqual(220);
    });
  });
});
