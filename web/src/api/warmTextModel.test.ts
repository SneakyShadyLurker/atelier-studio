import { afterEach, describe, expect, mock, test } from 'bun:test';
import {
  resetWarmTextModelForTests,
  setWarmTextModelClockForTests,
  warmTextModel,
} from './warmTextModel';

const originalFetch = globalThis.fetch;

afterEach(() => {
  globalThis.fetch = originalFetch;
  resetWarmTextModelForTests();
  mock.restore();
});

function urlOf(input: RequestInfo | URL): string {
  return typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
}

describe('warmTextModel', () => {
  test('the fill, vision and ordinary hints use independent throttle windows', () => {
    const bodies: unknown[] = [];
    globalThis.fetch = mock((_input: RequestInfo | URL, init?: RequestInit) => {
      if (typeof init?.body === 'string') bodies.push(JSON.parse(init.body) as unknown);
      return Promise.resolve(new Response(null, { status: 204 }));
    }) as unknown as typeof fetch;
    for (let i = 0; i < 2; i++) {
      warmTextModel('model-a');
      warmTextModel('model-a', 'vision');
      warmTextModel('model-a', 'ai-fill');
    }
    expect(bodies).toEqual([
      { modelId: 'model-a' },
      { modelId: 'model-a', intent: 'vision' },
      { modelId: 'model-a', intent: 'ai-fill' },
    ]);
  });

  test('posts once per 60 s per model id and tracks different models independently', () => {
    let now = 10_000;
    setWarmTextModelClockForTests(() => now);

    const calls: { url: string; method: string; body: unknown }[] = [];
    globalThis.fetch = mock((input: RequestInfo | URL, init?: RequestInit) => {
      calls.push({
        url: urlOf(input),
        method: init?.method ?? 'GET',
        body: typeof init?.body === 'string' ? JSON.parse(init.body) as unknown : undefined,
      });
      return Promise.resolve(new Response(null, { status: 204 }));
    }) as unknown as typeof fetch;

    warmTextModel('model-a');
    expect(calls).toHaveLength(1);
    expect(calls[0]).toEqual({ url: '/api/text-models/warm', method: 'POST', body: { modelId: 'model-a' } });

    // Within 60 s: throttled for model-a.
    now += 59_999;
    warmTextModel('model-a');
    expect(calls).toHaveLength(1);

    // Different model id (and undefined) have independent windows.
    warmTextModel('model-b');
    warmTextModel(undefined);
    expect(calls).toHaveLength(3);
    expect(calls[1]?.body).toEqual({ modelId: 'model-b' });
    expect(calls[2]?.body).toEqual({});

    // At 60 s since model-a's first call: allowed again.
    now += 1;
    warmTextModel('model-a');
    expect(calls).toHaveLength(4);
    expect(calls[3]?.body).toEqual({ modelId: 'model-a' });
  });

  test('swallows network rejections and synchronous fetch throws', async () => {
    let now = 1_000;
    setWarmTextModelClockForTests(() => now);

    globalThis.fetch = mock(() => Promise.reject(new Error('offline'))) as unknown as typeof fetch;
    expect(() => { warmTextModel('model-a'); }).not.toThrow();
    await Promise.resolve();

    now += 60_000;
    globalThis.fetch = mock(() => { throw new Error('sync failure'); }) as unknown as typeof fetch;
    expect(() => { warmTextModel('model-a'); }).not.toThrow();
  });
});
