import { expect, test } from '@playwright/test';
import { button, openDesk, requests } from './deskPage';

for (const writer of [true, false]) {
  test('coverage reaches its list and diagnosis ' + (writer ? 'reviews a proposal without applying it' : 'explains the missing writer'), async ({ page }) => {
    await page.setViewportSize({ width: writer ? 1440 : 390, height: 844 });
    await openDesk(page, writer ? '&textModels=1' : '&noTextModels=1');
    const calls = await page.evaluateHandle(() => {
      const original = window.fetch.bind(window);
      const writes: string[] = [];
      window.fetch = Object.assign((...args: Parameters<typeof fetch>) => {
        const input = args[0];
        const path = new URL(input instanceof Request ? input.url : String(input), location.href).pathname;
        const hash = { librarySnapshotHash: 'synthetic', templatesDigest: 'sample' };
        if (path === '/api/prompts/library-coverage') return Promise.resolve(Response.json({
          ...hash, lowCoverageLists: [], orphanTags: [], missingDimensions: [],
          untaggedByList: [{ listId: 'lighting', listName: 'lighting', dim: 'Atmosphere', untaggedCount: 3 }],
        }));
        if (path === '/api/prompts/library-diagnosis') return Promise.resolve(Response.json({
          ...hash, templates: [{ templateName: 'Editorial portrait', satisfiable: false, reason: 'Conflicting dimension choices' }],
        }));
        if (path.startsWith('/api/prompts/dimensions/')) writes.push(path);
        if (path.endsWith('/dimensions/diagnose-selection')) return Promise.resolve(Response.json({ conflicts: [] }));
        if (path.endsWith('/dimensions/infer')) {
          const proposal = { proposalId: 'sky', baseSnapshotHash: 'synthetic', warnings: [], coverage: [], rejected: [], conflicts: [],
            proposal: { bundles: [{ key: 'create:Sky', kind: 'create', title: 'New dimension: Sky', dimensionName: 'Sky',
              detail: 'Tags one option', impact: '', destructive: false, defaultChecked: true,
              dependsOn: [], optionCount: 1, listCount: 1 }] } };
          return Promise.resolve(new Response('event: done\ndata: ' + JSON.stringify(proposal) + '\n\n', {
            headers: { 'Content-Type': 'text/event-stream' },
          }));
        }
        return original(...args);
      }, original);
      return writes;
    });
    await button(page, 'Templates').click();
    const tab = (name: RegExp) => page.getByRole('tab', { name });
    const action = (name: RegExp) => page.getByRole('button', { name });
    await tab(/Dimensions/).click();
    await action(/Coverage.*3 untagged/).click();
    const dialog = page.getByRole('dialog', { name: 'Library coverage' });
    await dialog.getByRole('button', { name: /jump to list/ }).click();
    await expect(tab(/Variable lists/)).toHaveAttribute('aria-selected', 'true');
    await expect(page.getByRole('textbox', { name: /^Option 1/ })).toHaveValue('soft window light');
    await tab(/Templates/).click();
    await action(/Editorial portrait: unsatisfiable/).click();
    await expect(page.getByRole('heading', { name: /1 template currently unsatisfiable/ })).toBeVisible();
    await action(/^Fix Template$/).click();
    if (writer) {
      await expect(action(/^Apply 1 of 1$/)).toBeEnabled();
      await expect.poll(() => calls.evaluate(paths => paths.slice())).toEqual([
        '/api/prompts/dimensions/infer', '/api/prompts/dimensions/diagnose-selection',
      ]);
      // The diagnosis leaves in its own transition once the fix is on its way.
      await expect(action(/^Cancel$/)).toHaveCount(1);
      await action(/^Cancel$/).click();
      await expect(action(/^Apply 1 of 1$/)).toHaveCount(0);
      expect(await calls.evaluate(paths => paths.length)).toBe(2);
    } else {
      await expect(page.getByRole('dialog', { name: /Fix Template needs a text model/ })).toBeVisible();
      await page.keyboard.press('Escape');
      await expect(page.getByRole('dialog', { name: /Fix Template needs a text model/ })).toHaveCount(0);
      await expect(action(/^Fix Template$/)).toBeFocused();
      expect(await calls.evaluate(paths => paths.slice())).toEqual([]);
    }
    expect(await requests(page)).toEqual([]);
  });
}
