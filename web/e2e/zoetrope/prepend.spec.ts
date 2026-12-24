import { expect, test } from '@playwright/test';

for (const look of ['classic', 'zoetrope']) {
  test(`a last-moment return to the bottom survives an older page in ${look}`, async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    if (look === 'zoetrope') {
      await page.addInitScript(() => { localStorage.setItem('atelier.ui', 'zoetrope'); });
    }
    await page.goto('/e2e/studio/index.html?paged=1&batches=40' + (look === 'zoetrope' ? '&layout=lines' : ''));
    const canvas = page.getByTestId('canvas-scroller');
    await expect(canvas.locator('[data-index]').first()).toBeAttached();
    const older = await page.evaluateHandle(() => {
      const pending = Promise.withResolvers<undefined>();
      const original = window.fetch.bind(window);
      window.fetch = Object.assign(async (...args: Parameters<typeof fetch>) => {
        const input = args[0];
        const url = new URL(input instanceof Request ? input.url : String(input), location.href);
        if (url.pathname === '/api/history' && url.searchParams.has('cursor')) await pending.promise;
        return original(...args);
      }, original);
      return () => { pending.resolve(undefined); };
    });
    const feeds = look === 'classic' ? ['canvas-scroller', 'sidebar-feed'] : ['canvas-scroller'];
    for (const id of feeds) {
      const feed = page.getByTestId(id);
      await feed.hover();
      await page.mouse.wheel(0, -200);
      await feed.evaluate(el => { el.scrollTop = 0; });
    }
    await expect(canvas.getByRole('status').filter({ hasText: 'Loading more' })).toBeAttached();
    // The browser can apply a scrollbar jump before its next scroll event.
    // Deliver that event after the page commit, regardless of machine speed.
    const bottom = await page.evaluateHandle(async ids => {
      const elements = ids.map(id => {
        const el = document.querySelector<HTMLElement>(`[data-testid="${id}"]`);
        if (!el || el.scrollHeight <= el.clientHeight || el.scrollTop > 1) throw new Error('Expected the older end of ' + id);
        return el;
      });
      const heights = elements.map(el => el.scrollHeight);
      await Promise.all(elements.map(el => new Promise<void>(resolve => {
        const defer = (event: Event) => {
          if (event.target !== el) return;
          event.stopImmediatePropagation();
          // Rows measured on the way down can move the end further.
          if (el.scrollHeight - el.clientHeight - el.scrollTop > 1) {
            el.scrollTop = el.scrollHeight;
            return;
          }
          window.removeEventListener('scroll', defer, true);
          resolve();
        };
        window.addEventListener('scroll', defer, true);
        el.scrollTop = el.scrollHeight;
      })));
      return () => {
        for (const el of elements) el.dispatchEvent(new Event('scroll'));
        return elements.map((el, i) => ({
          grew: el.scrollHeight > (heights[i] ?? Infinity),
          fromEnd: el.scrollHeight - el.clientHeight - el.scrollTop,
        }));
      };
    }, feeds);
    await older.evaluate(release => { release(); });
    for (const id of feeds) {
      await expect(page.getByTestId(id).getByRole('status').filter({ hasText: 'Start, 41 batches' })).toBeAttached();
    }
    await expect(canvas.locator('[data-batch-id="studio-batch-4"]').first()).toBeInViewport();
    for (const { grew, fromEnd } of await bottom.evaluate(deliver => deliver())) {
      expect(grew).toBe(true);
      expect(Math.abs(fromEnd)).toBeLessThanOrEqual(1);
    }
  });
}
