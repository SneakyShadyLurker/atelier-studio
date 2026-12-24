import { afterEach, describe, expect, test } from 'bun:test';
import { restoreFetch } from '../../test/helpers';
import * as fc from 'fast-check';
import { isLocalWriter } from './retry';
import { genericTextModel, testTextModelProvider } from '../../test/textModelProvider';

// `rewrite` accumulates a whole answer inside its policy, so a transient
// mid-stream fault is retried before any text reaches the caller, unlike
// `enhance`, whose deltas are already out.

afterEach(() => { restoreFetch(); });

const encoder = new TextEncoder();

function frame(value: unknown): string {
  return `data: ${typeof value === 'string' ? value : JSON.stringify(value)}\n\n`;
}

function delta(text: string): string {
  return frame({ choices: [{ index: 0, delta: { content: text }, finish_reason: null }] });
}

function sse(body: string): Response {
  return new Response(body, { status: 200, headers: { 'Content-Type': 'text/event-stream' } });
}

/** One delta, then the socket drops. */
function droppedAfterFirstDelta(): Response {
  return new Response(new ReadableStream<Uint8Array>({
    start(controller) {
      controller.enqueue(encoder.encode(delta('half')));
      controller.error(new TypeError('connection reset'));
    },
  }), { status: 200, headers: { 'Content-Type': 'text/event-stream' } });
}

function completed(text: string): Response {
  return sse(delta(text) + frame({ choices: [{ index: 0, delta: {}, finish_reason: 'stop' }] }) + frame('[DONE]'));
}

function scripted(responses: (() => Response)[]): { calls: () => number } {
  let calls = 0;
  const original = globalThis.fetch;
  globalThis.fetch = Object.assign(() => {
    const next = responses[Math.min(calls, responses.length - 1)];
    calls += 1;
    if (next === undefined) throw new Error('no scripted response');
    return Promise.resolve(next());
  }, { preconnect: original.preconnect });
  return { calls: () => calls };
}

function provider() {
  return testTextModelProvider({ origin: 'http://x', token: 't', model: genericTextModel('m') });
}

describe('text model retry policy', () => {
  test.each([
    ['http://127.0.0.1:8317/v1', 'cliproxy-seed', false],
    ['http://host.docker.internal:1234/v1', 'openai', false],
    ['http://host.docker.internal:1234/v1', 'custom-openai', true],
    ['https://my-server.example/v1', 'ollama', true],
    ['https://my-server.example/v1', 'lm-studio', true],
    ['http://192.168.10.1/v1', null, true],
    ['http://172.31.0.1/v1', null, true],
    ['http://172.32.0.1/v1', null, false],
    ['https://127.0.0.1.example.org/v1', null, false],
    ['http://[::1]:11434/v1', null, true],
    ['https://cloud.example/v1', null, false],
  ] as const)('classifies %s (%s)', (baseUrl, preset, local) => {
    expect(isLocalWriter({ baseUrl, preset })).toBe(local);
  });

  test('mixed transient failures and refusals share a cap and stop on the first terminal outcome', async () => {
    const outcomes = fc.constantFrom('transient', 'refusal', 'success', 'auth', 'filter');
    await fc.assert(fc.property(fc.boolean(), fc.array(outcomes, { minLength: 6, maxLength: 6 }), async (local, sequence) => {
      const expected = sequence.findIndex((kind) => kind === 'success' || kind === 'auth'
        || (!local && (kind === 'refusal' || kind === 'filter')));
      const upstream = scripted(sequence.map((kind) => () => {
        if (kind === 'refusal') return completed('I cannot fulfill this request.');
        if (kind === 'success') return completed('golden dunes');
        if (kind === 'filter') return new Response('{"error":{"message":"content_filter"}}', { status: 503 });
        return new Response('unavailable', { status: kind === 'auth' ? 401 : 503 });
      }));
      const writer = testTextModelProvider({ origin: 'http://127.0.0.1', provider: { preset: local ? 'ollama' : 'cliproxy-seed' } });
      const result = await writer.rewrite({ prompt: 'desert' }, new AbortController().signal);
      const last = expected < 0 ? 5 : expected;
      expect(upstream.calls()).toBe(last + 1);
      const kind = sequence[last];
      if (kind === 'success') expect(result).toEqual({ type: 'ok', text: 'golden dunes' });
      else expect(result).toMatchObject({ type: 'failed', kind: kind === 'auth' ? 'permanent' : kind === 'transient' ? 'transient' : 'content-filter' });
      restoreFetch();
    }), { numRuns: 35 });
  });

  test.each([['cliproxy-seed', 1], ['ollama', 6]] as const)('a long HTTP error preserves the filter decision for %s', async (preset, calls) => {
    const upstream = scripted([() => Response.json({
      error: { message: 'x'.repeat(3000), code: 'content_policy_violation' },
    }, { status: 400 })]);
    const writer = testTextModelProvider({ origin: 'http://localhost', provider: { preset } });
    const result = await writer.rewrite({ prompt: 'desert' }, new AbortController().signal);
    expect(result).toMatchObject({ type: 'failed', kind: 'content-filter', status: 400 });
    if (result.type === 'failed') expect(result.detail).toEndWith('[truncated]');
    expect(upstream.calls()).toBe(calls);
  });

  test('five local refusal streams leave no deltas in the successful Enhance answer', async () => {
    const upstream = scripted([...Array.from({ length: 5 }, () => () => completed('I cannot help with this.')), () => completed('golden dunes')]);
    const writer = testTextModelProvider({ origin: 'http://localhost:1234', provider: { preset: 'lm-studio' } });
    const chunks = [];
    for await (const chunk of writer.enhance('desert', [], new AbortController().signal)) chunks.push(chunk);
    expect(chunks).toEqual([{ type: 'delta', text: 'golden dunes' }, { type: 'done' }]);
    expect(upstream.calls()).toBe(6);
  });

  test('a persistent local filter stops after five retries without opening the breaker', async () => {
    const upstream = scripted([() => sse(frame({ choices: [{ index: 0, delta: {}, finish_reason: 'content_filter' }] }) + frame('[DONE]'))]);
    const writer = testTextModelProvider({ origin: 'http://localhost:11434', provider: { preset: 'ollama' } });
    for (let i = 0; i < 2; i++) {
      expect(await writer.rewrite({ prompt: 'desert' }, new AbortController().signal))
        .toMatchObject({ type: 'failed', kind: 'content-filter' });
    }
    expect(upstream.calls()).toBe(12);
  });
});

describe('textModel.rewrite', () => {
  test('a stream that drops after the first delta is retried once and succeeds', async () => {
    const upstream = scripted([droppedAfterFirstDelta, () => completed('a whole rewrite')]);
    const result = await provider().rewrite({ prompt: 'a fox' }, new AbortController().signal);
    expect(result).toEqual({ type: 'ok', text: 'a whole rewrite' });
    expect(upstream.calls()).toBe(2);
  });

  test('a repeatedly dropped stream stops after five retries', async () => {
    const upstream = scripted([droppedAfterFirstDelta]);
    const result = await provider().rewrite({ prompt: 'a fox' }, new AbortController().signal);
    expect(result).toMatchObject({ type: 'failed', kind: 'transient' });
    expect(upstream.calls()).toBe(6);
  });

  test('a quota frame returns kind quota without a retry', async () => {
    const upstream = scripted([() => sse(frame({ error: { message: 'You exceeded your usage limit' } }) + frame('[DONE]'))]);
    const result = await provider().rewrite({ prompt: 'a fox' }, new AbortController().signal);
    expect(result).toMatchObject({ type: 'failed', kind: 'quota' });
    expect(upstream.calls()).toBe(1);
  });

  test('a length finish maps as enhance maps it: permanent, detail length, no retry', async () => {
    const upstream = scripted([() => sse(delta('cut') + frame({ choices: [{ index: 0, delta: {}, finish_reason: 'length' }] }) + frame('[DONE]'))]);
    const result = await provider().rewrite({ prompt: 'a fox' }, new AbortController().signal);
    expect(result).toEqual({ type: 'failed', kind: 'permanent', status: null, detail: 'length' });
    expect(upstream.calls()).toBe(1);
  });

  test('an aborted caller signal rejects with the abort reason', async () => {
    scripted([() => completed('never read')]);
    const controller = new AbortController();
    const reason = new Error('caller gone');
    controller.abort(reason);
    let caught: unknown;
    try {
      await provider().rewrite({ prompt: 'a fox' }, controller.signal);
    } catch (error) {
      caught = error;
    }
    expect(caught).toBe(reason);
  });

  test('sends the system prompt, budget, images and response format it is given', async () => {
    let body: Record<string, unknown> = {};
    const original = globalThis.fetch;
    globalThis.fetch = Object.assign((_input: string | URL | Request, init?: RequestInit) => {
      body = JSON.parse(typeof init?.body === 'string' ? init.body : '{}') as Record<string, unknown>;
      return Promise.resolve(completed('{"a":1}'));
    }, { preconnect: original.preconnect });
    const result = await provider().rewrite({
      prompt: 'a fox',
      systemPrompt: 'rewrite system',
      images: [{ bytes: new Uint8Array([1, 2, 3]), mime: 'image/png' }],
      responseFormat: 'json_object',
      maxOutputTokens: 1234,
    }, new AbortController().signal);
    expect(result).toEqual({ type: 'ok', text: '{"a":1}' });
    expect(body).toMatchObject({
      stream: true,
      max_completion_tokens: 1234,
      response_format: { type: 'json_object' },
      messages: [
        { role: 'system', content: 'rewrite system' },
        { role: 'user', content: [{ type: 'text', text: 'a fox' }, { type: 'image_url' }] },
      ],
    });
    // No Anthropic cache marker leaks onto the OpenAI-compatible wire.
    expect((body.messages as unknown[])[0]).toEqual({ role: 'system', content: 'rewrite system' });
  });
});
