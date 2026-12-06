import { afterEach, describe, expect, test } from 'bun:test';
import type { LanguageModelV4, LanguageModelV4StreamPart } from '@ai-sdk/provider';
import { genericTextModel, testTextModelProvider, testTextProviderRow } from '../../test/textModelProvider';
import { testTextPolicies } from '../../test/textPolicies';
import type { ProviderLogger } from '../types';
import type { BrainstormChunk, EnhanceChunk } from './featureHelpers';
import { textAdapterFor } from './registry';
import { createTextModelProvider, type TextModelProvider } from './textModel';

// In-stream failures of the streamed generators (enhance, brainstorm) and the
// accumulating calls: error-frame classification and the stall watchdog.

const original = globalThis.fetch;

afterEach(() => {
  globalThis.fetch = original;
});

const encoder = new TextEncoder();
const contentFrame = (text: string): string => `data: {"choices":[{"delta":{"content":${JSON.stringify(text)}}}]}\n\n`;
const stopFrame = 'data: {"choices":[{"delta":{},"finish_reason":"stop"}]}\n\ndata: [DONE]\n\n';

/** A 200 SSE response whose body the script writes over time. */
function scriptedResponse(script: (send: (text: string) => void, signal: AbortSignal) => Promise<void>): Response {
  const cancelled = new AbortController();
  const body = new ReadableStream<Uint8Array>({
    async start(controller) {
      await script((text) => {
        if (!cancelled.signal.aborted) controller.enqueue(encoder.encode(text));
      }, cancelled.signal);
      if (!cancelled.signal.aborted) controller.close();
    },
    cancel() {
      cancelled.abort();
    },
  });
  return new Response(body, { status: 200, headers: { 'Content-Type': 'text/event-stream' } });
}

const wait = (ms: number, signal?: AbortSignal) => new Promise<void>((resolve) => {
  const timer = setTimeout(resolve, ms);
  signal?.addEventListener('abort', () => {
    clearTimeout(timer);
    resolve();
  }, { once: true });
});

/** Sends one content frame, then nothing until the reader gives up. */
const stalledAfterContent = () => scriptedResponse(async (send, signal) => {
  send(contentFrame('partial'));
  await wait(60_000, signal);
});

function useFetch(respond: (call: number) => Response): { readonly calls: () => number } {
  let calls = 0;
  globalThis.fetch = (() => {
    calls += 1;
    return Promise.resolve(respond(calls));
  }) as unknown as typeof fetch;
  return { calls: () => calls };
}

/** A provider with the stall watchdog on (testTextModelProvider has no idle option). */
function watchedProvider(streamIdleMs: number): TextModelProvider {
  const provider = testTextProviderRow('http://x');
  return createTextModelProvider({
    ...testTextPolicies(),
    adapter: textAdapterFor(provider.protocol),
    provider,
    credential: () => Promise.resolve('sk-test'),
    model: genericTextModel('m'),
    maxResponseBytes: 1_000_000,
    streamIdleMs,
  });
}

async function enhanceChunks(provider: TextModelProvider): Promise<EnhanceChunk[]> {
  const chunks: EnhanceChunk[] = [];
  for await (const chunk of provider.enhance('hi', [], new AbortController().signal)) chunks.push(chunk);
  return chunks;
}

async function brainstormChunks(provider: TextModelProvider): Promise<BrainstormChunk[]> {
  const chunks: BrainstormChunk[] = [];
  for await (const chunk of provider.brainstormCharacters(
    { count: 2, modelId: 'gpt-image-2.6-sunburst' },
    new AbortController().signal,
  )) chunks.push(chunk);
  return chunks;
}

describe('enhance classifies in-stream error frames', () => {
  const plain = () => testTextModelProvider({ origin: 'http://x', model: genericTextModel('m') });

  test('a quota error frame yields a quota failure', async () => {
    useFetch(() => scriptedResponse((send) => {
      send(contentFrame('Hello'));
      send('data: {"error":{"message":"weekly limit reached"}}\n\n');
      return Promise.resolve();
    }));
    const chunks = await enhanceChunks(plain());
    expect(chunks.at(-1)).toMatchObject({ type: 'failed', kind: 'quota', status: null });
  });

  test('a 5xx error frame yields a transient failure', async () => {
    useFetch(() => scriptedResponse((send) => {
      send(contentFrame('Hello'));
      send('data: {"error":{"code":503,"message":"upstream unavailable"}}\n\n');
      return Promise.resolve();
    }));
    const chunks = await enhanceChunks(plain());
    expect(chunks.at(-1)).toEqual({
      type: 'failed',
      kind: 'transient',
      status: null,
      detail: '{"code":503,"message":"upstream unavailable"}',
    });
  });
});

describe('stream stall watchdog', () => {
  test('enhance fails transient when the upstream goes silent', async () => {
    useFetch(stalledAfterContent);
    const chunks = await enhanceChunks(watchedProvider(50));
    expect(chunks[0]).toEqual({ type: 'delta', text: 'partial' });
    expect(chunks.at(-1)).toMatchObject({ type: 'failed', kind: 'transient' });
  });

  test('brainstorm fails transient when the upstream goes silent', async () => {
    useFetch(stalledAfterContent);
    const chunks = await brainstormChunks(watchedProvider(50));
    expect(chunks.at(-1)).toMatchObject({ type: 'failed', kind: 'transient' });
  });

  test('an accumulating call retries a stalled stream', async () => {
    const fetchState = useFetch((call) => call === 1
      ? stalledAfterContent()
      : scriptedResponse((send) => {
        send(contentFrame(JSON.stringify({ kind: 'options', options: [{ value: 'teal', weight: 1 }], question: null })));
        send(stopFrame);
        return Promise.resolve();
      }));
    const result = await watchedProvider(50).draftList(
      { mode: 'extend', name: 'colours', options: [{ value: 'red', weight: 1 }], addLimit: 1 },
      new AbortController().signal,
    );
    expect(result).toEqual({ type: 'ok', payload: { kind: 'changes', baseCount: 1, changes: [{ id: 0, op: 'add', value: 'teal', weight: 1, why: '' }], unplaced: [], summary: null } });
    expect(fetchState.calls()).toBe(2);
  });

  test('SSE comment keepalives without content do not cut the stream', async () => {
    useFetch(() => scriptedResponse(async (send, signal) => {
      // 200 ms of keepalives, each well inside the 50 ms idle limit.
      for (let i = 0; i < 10 && !signal.aborted; i += 1) {
        send(': keepalive\n\n');
        await wait(20, signal);
      }
      send(contentFrame('Hello'));
      send(stopFrame);
    }));
    const chunks = await enhanceChunks(watchedProvider(50));
    expect(chunks).toEqual([{ type: 'delta', text: 'Hello' }, { type: 'done' }]);
  });

  test('without an idle limit the watchdog is off', async () => {
    useFetch(() => scriptedResponse(async (send, signal) => {
      send(contentFrame('Hel'));
      await wait(120, signal);
      send(contentFrame('lo'));
      send(stopFrame);
    }));
    const chunks = await enhanceChunks(testTextModelProvider({ origin: 'http://x', model: genericTextModel('m') }));
    expect(chunks.at(-1)).toEqual({ type: 'done' });
  });

  test('ping stream parts produce no output and do not reset the stall watchdog or set ttfbMs', async () => {
    const records: Record<string, unknown>[] = [];
    const logger: ProviderLogger = {
      info: (fields) => { records.push({ level: 'info', ...fields }); },
      warn: (fields) => { records.push({ level: 'warn', ...fields }); },
    };
    const scripted: LanguageModelV4 = {
      specificationVersion: 'v4',
      provider: 'scripted',
      modelId: 'scripted',
      supportedUrls: {},
      doGenerate: () => Promise.reject(new Error('not used')),
      doStream: () => {
        const cancelled = new AbortController();
        const stream = new ReadableStream<LanguageModelV4StreamPart>({
          async start(controller) {
            controller.enqueue({ type: 'stream-start', warnings: [] });
            for (let i = 0; i < 10 && !cancelled.signal.aborted; i += 1) {
              controller.enqueue({ type: 'ping' });
              await wait(20, cancelled.signal);
            }
            if (!cancelled.signal.aborted) controller.close();
          },
          cancel() {
            cancelled.abort();
          },
        });
        return Promise.resolve({ stream });
      },
    };
    const providerRow = testTextProviderRow('http://x');
    const provider = createTextModelProvider({
      ...testTextPolicies(),
      adapter: { ...textAdapterFor(providerRow.protocol), languageModel: () => scripted },
      provider: providerRow,
      credential: () => Promise.resolve('sk-test'),
      model: genericTextModel('m'),
      maxResponseBytes: 1_000_000,
      streamIdleMs: 50,
      logger,
    });
    const chunks = await enhanceChunks(provider);
    expect(chunks).toHaveLength(1);
    expect(chunks[0]).toMatchObject({ type: 'failed', kind: 'transient' });
    const call = records.find((r) => r.event === 'text_call');
    expect(call).toBeDefined();
    expect(call !== undefined && 'ttfbMs' in call).toBe(false);
  });

  test('a leading ping part does not produce output or count as first-token latency', async () => {
    const records: Record<string, unknown>[] = [];
    const logger: ProviderLogger = {
      info: (fields) => { records.push({ level: 'info', ...fields }); },
      warn: (fields) => { records.push({ level: 'warn', ...fields }); },
    };
    const scripted: LanguageModelV4 = {
      specificationVersion: 'v4',
      provider: 'scripted',
      modelId: 'scripted',
      supportedUrls: {},
      doGenerate: () => Promise.reject(new Error('not used')),
      doStream: () => {
        const stream = new ReadableStream<LanguageModelV4StreamPart>({
          async start(controller) {
            controller.enqueue({ type: 'stream-start', warnings: [] });
            controller.enqueue({ type: 'ping' });
            await wait(35);
            controller.enqueue({ type: 'text-start', id: 't' });
            controller.enqueue({ type: 'text-delta', id: 't', delta: 'Hello' });
            controller.enqueue({ type: 'text-end', id: 't' });
            controller.enqueue({
              type: 'finish',
              finishReason: { unified: 'stop', raw: 'stop' },
              usage: {
                inputTokens: { total: undefined, noCache: undefined, cacheRead: undefined, cacheWrite: undefined },
                outputTokens: { total: undefined, text: undefined, reasoning: undefined },
              },
            });
            controller.close();
          },
        });
        return Promise.resolve({ stream });
      },
    };
    const providerRow = testTextProviderRow('http://x');
    const provider = createTextModelProvider({
      ...testTextPolicies(),
      adapter: { ...textAdapterFor(providerRow.protocol), languageModel: () => scripted },
      provider: providerRow,
      credential: () => Promise.resolve('sk-test'),
      model: genericTextModel('m'),
      maxResponseBytes: 1_000_000,
      logger,
    });
    const chunks = await enhanceChunks(provider);
    expect(chunks).toEqual([{ type: 'delta', text: 'Hello' }, { type: 'done' }]);
    const call = records.find((r) => r.event === 'text_call');
    expect(typeof call?.ttfbMs).toBe('number');
    expect(call?.ttfbMs as number).toBeGreaterThanOrEqual(25);
  });
});
