import { writeFile } from 'node:fs/promises';
import { expect, test } from '@playwright/test';

for (const live of [false, true]) {
  const title = live ? 'live strip, 500 batches, drag across 60 pictures' : '500 batches, drag across 60 pictures';
  test(title, async ({ browserName, page }, info) => {
    test.setTimeout(90_000);
    await page.setViewportSize({ width: 1440, height: 900 });
    if (live) await page.addInitScript(() => { localStorage.setItem('atelier.ui', 'zoetrope'); });
    const errors: string[] = [];
    page.on('pageerror', error => errors.push(error.message));
    // A 60 Hz frame (16.667 ms) is too close to the 16.7 ms limit for
    // a jittered 100 us clock. Isolate only this benchmark document.
    if (browserName === 'chromium') {
      await page.route(live ? '**/studio/index.html?stripBench=1' : '**/zoetrope/proof.html', async route => {
        const response = await route.fetch();
        await route.fulfill({ response, headers: {
          ...response.headers(),
          'Cross-Origin-Opener-Policy': 'same-origin',
          'Cross-Origin-Embedder-Policy': 'require-corp',
        } });
      });
    }
    await page.goto(live ? '/e2e/studio/index.html?stripBench=1' : '/e2e/zoetrope/proof.html');
    if (browserName === 'chromium') expect(await page.evaluate(() => crossOriginIsolated)).toBe(true);
    if (live) {
      await expect.poll(() => page.evaluate(() => window.__stripCounts?.()), { timeout: 20_000 })
        .toEqual({ batches: 500, pictures: 2000, clips: 167 });
    } else {
      await expect(page.locator('body')).toHaveAttribute('data-count', '2000', { timeout: 20_000 });
      await expect(page.locator('body')).toHaveAttribute('data-batches', '500');
      await expect(page.locator('body')).toHaveAttribute('data-clips', '167');
    }
    const strip = page.locator(live ? '[data-strip]' : '#strip');
    await expect(strip.locator('[data-front]')).toHaveAttribute('data-tile', '960');
    await expect.poll(() => strip.locator('[data-front] video').evaluate((v: HTMLVideoElement) => v.currentTime)).toBeGreaterThan(0);
    await strip.evaluate(async el => {
      await Promise.all([...el.querySelectorAll('img')].map(img => img.decode()));
    });
    const cdp = browserName === 'chromium' ? await page.context().newCDPSession(page) : null;
    await cdp?.send('Emulation.setCPUThrottlingRate', { rate: 4 });
    const result = await strip.evaluate(async el => {
      const longTasks: number[] = [];
      const canObserve = PerformanceObserver.supportedEntryTypes.includes('longtask');
      const observer = new PerformanceObserver(entries => {
        longTasks.push(...entries.getEntries().map(entry => entry.duration));
      });
      const frame = () => new Promise<number>(resolve => requestAnimationFrame(resolve));
      const intervals: number[] = [];
      const crossed = new Set<string>();
      const fire = (type: string, x: number) => el.dispatchEvent(new PointerEvent(type, {
        pointerId: 1, pointerType: 'mouse', clientX: x, clientY: 200, bubbles: true, buttons: type === 'pointerup' ? 0 : 1,
      }));
      let maxMounted = 0;
      let minMounted = Infinity;
      let maxDecodedBytes = 0;
      let minDecoded = Infinity;
      const sizes = new Set<number>();
      const pictures = el.getElementsByTagName('img');
      // The live stage also owns a persistent keyboard control.
      const mounted = () => el.hasAttribute('data-strip') ? el.querySelectorAll('[data-tile]').length : el.childElementCount;
      // Count intrinsic RGBA bytes of loaded mounted images, including posters.
      // This is a working-set estimate, not the browser's GPU allocation.
      function sample() {
        const current = el.querySelector<HTMLElement>('[data-front]')?.dataset.tile;
        if (current) crossed.add(current);
        maxMounted = Math.max(maxMounted, mounted());
        minMounted = Math.min(minMounted, mounted());
        let bytes = 0;
        let decoded = 0;
        for (const img of pictures) {
          if (!img.complete || !img.naturalWidth) continue;
          decoded++;
          sizes.add(img.naturalWidth);
          bytes += img.naturalWidth * img.naturalHeight * 4;
        }
        maxDecodedBytes = Math.max(maxDecodedBytes, bytes);
        minDecoded = Math.min(minDecoded, decoded);
      }
      await frame();
      await frame();
      if (canObserve) observer.observe({ type: 'longtask' });
      let last = await frame();
      sample();
      fire('pointerdown', 1200);
      for (let i = 1; i <= 240; i++) {
        fire('pointermove', 1200 - i * 170 / 4);
        const now = await frame();
        intervals.push(Math.round(1000 * now) - Math.round(1000 * last));
        last = now;
        sample();
      }
      // Hold before releasing so the drag ends without a fling.
      const holdStart = last;
      while (last - holdStart < 100) {
        const now = await frame();
        intervals.push(Math.round(1000 * now) - Math.round(1000 * last));
        sample();
        last = now;
      }
      fire('pointerup', 1200 - 60 * 170);
      await frame();
      await frame();
      longTasks.push(...observer.takeRecords().map(entry => entry.duration));
      observer.disconnect();
      return { intervals, longTasks, canObserve, maxMounted, minMounted, maxDecodedBytes, minDecoded,
        sizes: [...sizes], crossed: [...crossed] };
    });
    await cdp?.send('Emulation.setCPUThrottlingRate', { rate: 1 });
    const path = info.outputPath('frame-times-us.json');
    await writeFile(path, JSON.stringify(result));
    await info.attach('frame-times-us', { path, contentType: 'application/json' });
    const sorted = [...result.intervals].sort((a, b) => a - b);
    const p95 = (sorted[Math.ceil(sorted.length * 0.95) - 1] ?? Infinity) / 1000;
    console.log({ live, browserName, p95, max: Math.max(...sorted) / 1000, frames: sorted.length,
      longTasks: result.canObserve ? result.longTasks : 'unavailable', mounted: result.maxMounted,
      decodedMiB: result.maxDecodedBytes / 2 ** 20, minLoaded: result.minDecoded, crossed: result.crossed.length });
    expect(errors).toEqual([]);
    if (live) await expect(strip).toHaveAttribute('data-rest', '1020');
    else await expect(page.locator('body')).toHaveAttribute('data-settled', '1020');
    expect(result.crossed).toEqual(Array.from({ length: 61 }, (_, i) => String(i + 960)));
    expect(result.sizes).toEqual([1536]);
    expect(result.minDecoded).toBe(60);
    expect(result.minMounted).toBe(60);
    expect(result.maxMounted).toBeLessThanOrEqual(60);
    if (browserName === 'chromium') {
      expect(result.canObserve).toBe(true);
      expect(result.longTasks.filter(duration => duration > 50)).toEqual([]);
      expect(p95).toBeLessThanOrEqual(16.7);
    }
  });
}
