import { expect, test } from '@playwright/test';
import type { GenerateRequest } from '@atelier/shared';
import { button, editDraft, openDesk, requests } from './deskPage';

test('Brainstorm streams ideas into the shared queue without sending a picture', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await openDesk(page, '&textModels=1');
  const sent = await page.evaluateHandle(() => {
    const original = window.fetch.bind(window);
    const calls: string[] = [];
    window.fetch = Object.assign((...args: Parameters<typeof fetch>) => {
      const url = args[0] instanceof Request ? args[0].url : String(args[0]);
      if (!url.endsWith('/api/prompts/characters/brainstorm')) return original(...args);
      const body = args[1]?.body;
      if (typeof body !== 'string') throw new Error('Missing request body');
      calls.push(body);
      const frames = ['A sailor', 'An astronomer'].map((text, index) =>
        'event: prompt\ndata: ' + JSON.stringify({ text, index }) + '\n\n');
      return Promise.resolve(new Response(frames.join('') + 'event: done\ndata: {"count":2}\n\n', {
        headers: { 'Content-Type': 'text/event-stream' },
      }));
    }, original);
    return calls;
  });
  const action = (name: string) => page.getByRole('button', { name, exact: true });
  await action('Prompt Library').click();
  await action('Brainstorm').click();
  const panel = page.locator('[data-brainstorm]');
  await panel.getByRole('textbox').fill('Portraits at dawn');
  await panel.getByRole('button', { name: /Model/ }).click();
  await page.getByRole('option', { name: /Test Alpha/ }).click();
  await panel.getByRole('button', { name: /^Generate \d+/ }).click();
  await expect(panel.getByRole('listitem')).toHaveCount(2);
  expect(await sent.evaluate(calls => calls.map(body => JSON.parse(body) as unknown))).toEqual([
    expect.objectContaining({ brief: 'Portraits at dawn', modelId: 'local-test-alpha' }),
  ]);
  await action('Atelier').click();
  await button(page, 'Queue (2)').click();
  const queue = page.getByRole('dialog', { name: 'Roll queue' });
  await expect(queue.getByRole('listitem')).toContainText(['A sailor', 'An astronomer']);
  expect(await requests(page)).toEqual([]);
});

for (const reason of ['uncertain', 'full'] as const) {
  test((reason === 'full' ? 'a full queue' : 'an uncertain submission') + ' preserves the roll and does not duplicate it', async ({ page }) => {
    await openDesk(page);
    const sent = await page.evaluateHandle(reason => {
      const original = window.fetch.bind(window);
      const calls: string[] = [];
      window.fetch = Object.assign((...args: Parameters<typeof fetch>) => {
        const url = args[0] instanceof Request ? args[0].url : String(args[0]);
        if (url.endsWith('/api/generate')) {
          const body = args[1]?.body;
          if (typeof body !== 'string') throw new Error('Missing request body');
          calls.push(body);
          if (calls.length === 1) {
            if (reason === 'uncertain') return Promise.reject(new DOMException('Response lost', 'TimeoutError'));
            return Promise.resolve(Response.json({
              error: '60 batches already queued', code: 'QUEUE_FULL', retry_after_seconds: 1,
            }, { status: 429 }));
          }
        }
        return original(...args);
      }, original);
      return calls;
    }, reason);
    await editDraft(page, 'The coast in {{var::lighting}}');
    await button(page, 'Done').click();
    await button(page, 'Generate').click();
    if (reason === 'uncertain') {
      const notice = page.getByText(/Submission not confirmed/);
      await expect(notice).toBeVisible();
      expect(await sent.evaluate(calls => calls.length)).toBe(1);
      expect(await requests(page)).toEqual([]);
      await page.getByRole('button', { name: 'Resume queue' }).click();
    }
    await expect.poll(async () => (await requests(page)).length).toBe(1);
    const calls = await sent.evaluate(items => items.map(body => JSON.parse(body) as GenerateRequest));
    expect(calls).toHaveLength(2);
    expect(calls[0]?.prompt).toMatch(/^The coast in /);
    expect(calls[0]?.idempotencyKey).toBeTruthy();
    expect(calls[1]).toEqual(calls[0]);
    expect(await requests(page)).toEqual([calls[0]]);
  });
}
