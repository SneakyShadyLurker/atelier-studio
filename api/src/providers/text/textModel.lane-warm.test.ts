import { afterEach, describe, expect, test } from 'bun:test';
import { buildResilientPolicy } from '../../lifecycle/resilient-call';
import { ENHANCE_SYSTEM_PROMPT } from '../../prompts/enhanceSystemPrompt';
import { restoreFetch } from '../../test/helpers';
import { genericTextModel, testTextModelProvider } from '../../test/textModelProvider';
import type { ProviderLogger } from '../types';
import { resetTextLanesForTests, setTextLaneClockForTests } from './lane';

afterEach(() => {
  resetTextLanesForTests();
  restoreFetch();
});

const encoder = new TextEncoder();

function sseFrame(value: unknown): string {
  return `data: ${typeof value === 'string' ? value : JSON.stringify(value)}\n\n`;
}

function completedResponse(text: string, finishReason: 'stop' | 'length' = 'stop'): Response {
  const body =
    sseFrame({ choices: [{ index: 0, delta: { content: text }, finish_reason: null }] })
    + sseFrame({ choices: [{ index: 0, delta: {}, finish_reason: finishReason }] })
    + sseFrame('[DONE]');
  return new Response(body, { status: 200, headers: { 'Content-Type': 'text/event-stream' } });
}

function captureLogger(): { logger: ProviderLogger; records: Record<string, unknown>[] } {
  const records: Record<string, unknown>[] = [];
  return {
    records,
    logger: {
      info: (fields) => { records.push({ level: 'info', ...fields }); },
      warn: (fields) => { records.push({ level: 'warn', ...fields }); },
    },
  };
}

describe('textModel lane integration', () => {
  test('maxConcurrency 1 holds a second rewrite until the first settles, does not run its per-attempt timeout while queued, and logs queuedMs', async () => {
    const firstOpened = Promise.withResolvers<undefined>();
    const releaseFirst = Promise.withResolvers<undefined>();
    let upstreamCalls = 0;

    const original = globalThis.fetch;
    globalThis.fetch = Object.assign((_input: string | URL | Request, _init?: RequestInit) => {
      upstreamCalls += 1;
      const callNumber = upstreamCalls;
      if (callNumber === 1) {
        firstOpened.resolve(undefined);
        return releaseFirst.promise.then(() => completedResponse('first answer'));
      }
      return Promise.resolve(completedResponse('second answer'));
    }, { preconnect: original.preconnect });

    const { logger, records } = captureLogger();
    // Holder runs without the 60ms timeout; the queued rewrite carries a 60ms
    // per-attempt timeout so it would fail if its attempt timer started while
    // waiting 120ms in the lane. Both instances share the same provider id.
    const holderProvider = testTextModelProvider({
      origin: 'http://x',
      provider: { id: 'prov-cap-1', maxConcurrency: 1 },
      model: genericTextModel('m'),
      logger,
    });
    const shortPolicy = buildResilientPolicy({
      timeoutPerAttemptMs: 60,
      maxAttempts: 1,
      initialBackoffMs: 1,
      maxBackoffMs: 1,
      breakerThreshold: 10,
      halfOpenAfterMs: 100,
    });
    const waiterProvider = testTextModelProvider({
      origin: 'http://x',
      provider: { id: 'prov-cap-1', maxConcurrency: 1 },
      model: genericTextModel('m'),
      rewritePolicy: shortPolicy,
      logger,
    });

    const p1 = holderProvider.rewrite({ prompt: 'one' }, new AbortController().signal);
    await firstOpened.promise;

    const p2 = waiterProvider.rewrite({ prompt: 'two' }, new AbortController().signal);
    await Bun.sleep(120);
    // Second call must not have hit upstream while first is still active.
    expect(upstreamCalls).toBe(1);

    releaseFirst.resolve(undefined);
    const [r1, r2] = await Promise.all([p1, p2]);
    expect(r1).toEqual({ type: 'ok', text: 'first answer' });
    expect(r2).toEqual({ type: 'ok', text: 'second answer' });
    expect(upstreamCalls).toBe(2);

    const callEvents = records.filter((r) => r.event === 'text_call');
    expect(callEvents).toHaveLength(2);
    // First call did not wait (no queuedMs); second call waited in the lane.
    const firstEvent = callEvents[0];
    const secondEvent = callEvents[1];
    expect(firstEvent !== undefined && 'queuedMs' in firstEvent).toBe(false);
    expect(typeof secondEvent?.queuedMs).toBe('number');
    expect((secondEvent?.queuedMs as number) > 0).toBe(true);
  });

  test('an enhance stream whose consumer stops early releases the lane', async () => {
    const streamStarted = Promise.withResolvers<undefined>();
    let upstreamCalls = 0;

    const original = globalThis.fetch;
    globalThis.fetch = Object.assign(() => {
      upstreamCalls += 1;
      if (upstreamCalls === 1) {
        return Promise.resolve(new Response(new ReadableStream<Uint8Array>({
          start(controller) {
            controller.enqueue(encoder.encode(
              sseFrame({ choices: [{ index: 0, delta: { content: 'chunk-1' }, finish_reason: null }] }),
            ));
            streamStarted.resolve(undefined);
          },
        }), { status: 200, headers: { 'Content-Type': 'text/event-stream' } }));
      }
      return Promise.resolve(completedResponse('after early close'));
    }, { preconnect: original.preconnect });

    const provider = testTextModelProvider({
      origin: 'http://x',
      provider: { id: 'prov-stream-release', maxConcurrency: 1 },
      model: genericTextModel('m'),
    });

    const iter = provider.enhance('hi', [], new AbortController().signal)[Symbol.asyncIterator]();
    const firstChunk = await iter.next();
    await streamStarted.promise;
    expect(firstChunk).toEqual({ done: false, value: { type: 'delta', text: 'chunk-1' } });

    // Queue a second call while the enhance stream is still open.
    const secondPromise = provider.rewrite({ prompt: 'next' }, new AbortController().signal);
    await Bun.sleep(20);
    expect(upstreamCalls).toBe(1);

    // Consumer stops reading early; generator return() must release the lane.
    await iter.return?.();
    const secondResult = await secondPromise;
    expect(secondResult).toEqual({ type: 'ok', text: 'after early close' });
    expect(upstreamCalls).toBe(2);
  });

  test('an older provider instance cannot restore its higher cap after a newer revision lowers maxConcurrency', async () => {
    const firstOlderOpened = Promise.withResolvers<undefined>();
    const releaseFirstOlder = Promise.withResolvers<undefined>();
    let upstreamCalls = 0;
    let inFlight = 0;
    let maxInFlight = 0;

    const original = globalThis.fetch;
    globalThis.fetch = Object.assign(async () => {
      upstreamCalls += 1;
      inFlight += 1;
      maxInFlight = Math.max(maxInFlight, inFlight);
      const callNumber = upstreamCalls;
      try {
        if (callNumber === 1) {
          return completedResponse('newer answer');
        }
        if (callNumber === 2) {
          firstOlderOpened.resolve(undefined);
          await releaseFirstOlder.promise;
          return completedResponse('older one');
        }
        return completedResponse('older two');
      } finally {
        inFlight -= 1;
      }
    }, { preconnect: original.preconnect });

    const olderProvider = testTextModelProvider({
      origin: 'http://x',
      configRevision: 1,
      provider: { id: 'prov-stale-rev', maxConcurrency: 4 },
      model: genericTextModel('m'),
    });
    const newerProvider = testTextModelProvider({
      origin: 'http://x',
      configRevision: 2,
      provider: { id: 'prov-stale-rev', maxConcurrency: 1 },
      model: genericTextModel('m'),
    });

    const newerResult = await newerProvider.rewrite({ prompt: 'newer' }, new AbortController().signal);
    expect(newerResult).toEqual({ type: 'ok', text: 'newer answer' });
    expect(upstreamCalls).toBe(1);

    const p1 = olderProvider.rewrite({ prompt: 'older-1' }, new AbortController().signal);
    await firstOlderOpened.promise;
    const p2 = olderProvider.rewrite({ prompt: 'older-2' }, new AbortController().signal);
    await Bun.sleep(50);
    // Cap 1 from revision 2 stays in force, so the second call through the older instance waits.
    expect(upstreamCalls).toBe(2);
    expect(maxInFlight).toBe(1);

    releaseFirstOlder.resolve(undefined);
    const [r1, r2] = await Promise.all([p1, p2]);
    expect(r1).toEqual({ type: 'ok', text: 'older one' });
    expect(r2).toEqual({ type: 'ok', text: 'older two' });
    expect(upstreamCalls).toBe(3);
    expect(maxInFlight).toBe(1);
  });
});

describe('textModel warm', () => {
  test('is skipped when idleUnloadSeconds is null', async () => {
    let calls = 0;
    const original = globalThis.fetch;
    globalThis.fetch = Object.assign(() => {
      calls += 1;
      return Promise.resolve(completedResponse('.'));
    }, { preconnect: original.preconnect });

    const { logger, records } = captureLogger();
    const provider = testTextModelProvider({
      origin: 'http://x',
      provider: { id: 'prov-no-idle', idleUnloadSeconds: null },
      logger,
    });

    expect(await provider.warm(new AbortController().signal)).toBe('skipped');
    expect(calls).toBe(0);
    expect(records.filter((r) => r.event === 'text_warm')).toHaveLength(0);
  });

  test('is skipped while a call is active and while idle time is below half the unload period', async () => {
    let now = 100_000;
    setTextLaneClockForTests(() => now);

    const opened = Promise.withResolvers<undefined>();
    const release = Promise.withResolvers<undefined>();
    let calls = 0;
    const original = globalThis.fetch;
    globalThis.fetch = Object.assign(() => {
      calls += 1;
      if (calls === 1) {
        opened.resolve(undefined);
        return release.promise.then(() => completedResponse('ok'));
      }
      return Promise.resolve(completedResponse('.', 'length'));
    }, { preconnect: original.preconnect });

    const provider = testTextModelProvider({
      origin: 'http://x',
      provider: { id: 'prov-active-idle', maxConcurrency: 2, idleUnloadSeconds: 60 },
    });

    // While active, warm skips.
    const activeCall = provider.rewrite({ prompt: 'busy' }, new AbortController().signal);
    await opened.promise;
    expect(await provider.warm(new AbortController().signal)).toBe('skipped');
    expect(calls).toBe(1);

    release.resolve(undefined);
    await activeCall;

    // 29 s idle (< half of 60 s = 30 s) => still skipped.
    now += 29_999;
    expect(await provider.warm(new AbortController().signal)).toBe('skipped');
    expect(calls).toBe(1);

    // 30 s idle => warms once.
    now += 1;
    expect(await provider.warm(new AbortController().signal)).toBe('warmed');
    expect(calls).toBe(2);
  });

  test('sends one 1-token request (overriding fixedOutputTokens) with the system prompt when idle and logs text_warm', async () => {
    const bodies: Record<string, unknown>[] = [];
    const original = globalThis.fetch;
    globalThis.fetch = Object.assign((_input: string | URL | Request, init?: RequestInit) => {
      bodies.push(JSON.parse(typeof init?.body === 'string' ? init.body : '{}') as Record<string, unknown>);
      return Promise.resolve(completedResponse('x', 'length'));
    }, { preconnect: original.preconnect });

    const { logger, records } = captureLogger();
    const provider = testTextModelProvider({
      origin: 'http://x',
      provider: { id: 'prov-warm-ok', idleUnloadSeconds: 120 },
      model: genericTextModel('m', { id: 'row-warm', fixedOutputTokens: 32_768, screenRequests: true }),
      logger,
    });

    const outcome = await provider.warm(new AbortController().signal, 'custom warm system');
    expect(outcome).toBe('warmed');
    expect(bodies).toHaveLength(1);
    expect(bodies[0]).toMatchObject({
      stream: true,
      max_completion_tokens: 1,
      messages: [
        { role: 'system', content: 'custom warm system' },
        { role: 'user', content: '.' },
      ],
    });
    expect(bodies[0]?.response_format).toBeUndefined();

    const warmEvents = records.filter((r) => r.event === 'text_warm');
    expect(warmEvents).toEqual([
      {
        level: 'info',
        event: 'text_warm',
        textModelId: 'row-warm',
        outcome: 'warmed',
        durationMs: expect.any(Number) as unknown,
      },
    ]);
    expect(records.filter((r) => r.event === 'text_call')).toHaveLength(0);

    // Without a custom system prompt, uses ENHANCE_SYSTEM_PROMPT once idle again.
    resetTextLanesForTests();
    expect(await provider.warm(new AbortController().signal)).toBe('warmed');
    expect(bodies[1]).toMatchObject({
      max_completion_tokens: 1,
      messages: [
        { role: 'system', content: ENHANCE_SYSTEM_PROMPT },
        { role: 'user', content: '.' },
      ],
    });
  });

  test('resolves failed without throwing on upstream error or abort, with no retry', async () => {
    let calls = 0;
    const original = globalThis.fetch;
    globalThis.fetch = Object.assign(() => {
      calls += 1;
      return Promise.resolve(new Response('server error', { status: 503 }));
    }, { preconnect: original.preconnect });

    const { logger, records } = captureLogger();
    const provider = testTextModelProvider({
      origin: 'http://x',
      provider: { id: 'prov-warm-fail', idleUnloadSeconds: 60 },
      model: genericTextModel('m', { id: 'row-fail' }),
      logger,
    });

    expect(await provider.warm(new AbortController().signal)).toBe('failed');
    expect(calls).toBe(1);
    expect(records.find((r) => r.event === 'text_warm')).toMatchObject({
      textModelId: 'row-fail',
      outcome: 'failed',
    });

    // Aborted signal resolves 'failed' without throwing.
    resetTextLanesForTests();
    const ac = new AbortController();
    ac.abort(new Error('timed out'));
    expect(await provider.warm(ac.signal)).toBe('failed');
  });
});
