import { afterAll, afterEach, beforeAll, describe, expect, test } from 'bun:test';
import { TEST_SERVER_HOSTNAME } from '../../test/server';
import { Database } from 'bun:sqlite';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { migrate } from '../../db/migrate';
import { createTextProviderStore, type TextProviderStore } from '../../db/textProviders';
import { createTextSecretsForKey } from '../../keystore/instanceSecrets';
import { restoreFetch, testConfig } from '../../test/helpers';
import { hostPortProbeResponse, isHostPortProbe } from '../../test/hostProbe';
import { resetTextLanesForTests } from './lane';
import { setTextModelProviderForTests, TextModelNotFoundError, textModelProviderFor } from './registry';

// Spec § 5.5: one cached feature provider per model row, rebuilt when the
// text config revision moves; the test override wins.

let server: ReturnType<typeof Bun.serve>;
let origin = '';
const seen: { authorization: string | null; body: Record<string, unknown> }[] = [];

beforeAll(() => {
  server = Bun.serve({
    port: 0,
    hostname: TEST_SERVER_HOSTNAME,
    async fetch(req) {
      if (isHostPortProbe(req)) return hostPortProbeResponse();
      const body = await req.json() as Record<string, unknown>;
      seen.push({ authorization: req.headers.get('authorization'), body });
      if (JSON.stringify(body.messages).includes('STALL_ME')) {
        // One content frame, then silence until the client gives up.
        let sent = false;
        return new Response(new ReadableStream<Uint8Array>({
          pull: (controller) => {
            if (sent) return new Promise<void>((resolve) => setTimeout(resolve, 60_000));
            sent = true;
            controller.enqueue(new TextEncoder().encode('data: {"choices":[{"index":0,"delta":{"content":"partial"}}]}\n\n'));
            return Promise.resolve();
          },
        }), { headers: { 'content-type': 'text/event-stream' } });
      }
      const frame = JSON.stringify({ choices: [{ index: 0, delta: { content: '{"kind":"options","options":[{"value":"navy","weight":1}],"question":null}' }, finish_reason: 'stop' }] });
      return new Response(`data: ${frame}\n\ndata: [DONE]\n\n`, { headers: { 'content-type': 'text/event-stream' } });
    },
  });
  origin = `http://127.0.0.1:${server.port}`;
});

afterAll(() => {
  void server.stop(true);
});

afterEach(() => {
  setTextModelProviderForTests(null);
  resetTextLanesForTests();
  restoreFetch();
});

function sseFrame(value: unknown): string {
  return `data: ${typeof value === 'string' ? value : JSON.stringify(value)}\n\n`;
}

function completedResponse(text: string): Response {
  const body =
    sseFrame({ choices: [{ index: 0, delta: { content: text }, finish_reason: null }] })
    + sseFrame({ choices: [{ index: 0, delta: {}, finish_reason: 'stop' }] })
    + sseFrame('[DONE]');
  return new Response(body, { status: 200, headers: { 'Content-Type': 'text/event-stream' } });
}

async function setup(
  opts: { maxConcurrency?: number | null } = {},
): Promise<{ store: TextProviderStore; providerId: string; modelRowId: string }> {
  const db = new Database(':memory:');
  migrate(db, mkdtempSync(join(tmpdir(), 'atelier-text-registry-')));
  const secrets = createTextSecretsForKey('e'.repeat(64));
  if (secrets === undefined) throw new Error('no secrets');
  const store = createTextProviderStore({ db, secrets });
  const provider = await store.createProvider({
    name: 'Local',
    protocol: 'openai-compatible',
    baseUrl: `${origin}/v1`,
    apiKey: 'sk-stored-key',
    ...(opts.maxConcurrency === undefined ? {} : { maxConcurrency: opts.maxConcurrency }),
  });
  const [model] = store.createModels(provider.id, [{ modelId: 'local-model', reasoningLevels: ['low', 'high'], reasoningDefault: 'low' }]);
  if (model === undefined) throw new Error('model not created');
  return { store, providerId: provider.id, modelRowId: model.id };
}

describe('textModelProviderFor', () => {
  test('the same row twice is the same instance', async () => {
    const config = testConfig();
    const { store, modelRowId } = await setup();
    expect(textModelProviderFor(config, store, modelRowId)).toBe(textModelProviderFor(config, store, modelRowId));
  });

  test('a revision bump builds a new instance with the edited row', async () => {
    const config = testConfig();
    const { store, modelRowId } = await setup();
    const before = textModelProviderFor(config, store, modelRowId);
    store.updateModel(modelRowId, { fixedOutputTokens: 1234 });
    const after = textModelProviderFor(config, store, modelRowId);
    expect(after).not.toBe(before);
    expect(textModelProviderFor(config, store, modelRowId)).toBe(after);

    const result = await after.draftList({ mode: 'extend', name: 'Colours', options: [{ value: 'red', weight: 1 }], addLimit: 5 }, new AbortController().signal);
    expect(result).toEqual({ type: 'ok', payload: { kind: 'changes', baseCount: 1, changes: [{ id: 0, op: 'add', value: 'navy', weight: 1, why: '' }], unplaced: [], summary: null } });
    const request = seen.at(-1);
    // The stored key is decrypted at use time and the edited row is live.
    expect(request?.authorization).toBe('Bearer sk-stored-key');
    expect(request?.body).toMatchObject({ model: 'local-model', reasoning_effort: 'low', max_completion_tokens: 1234 });
  });

  test('TEXT_STREAM_IDLE_TIMEOUT_MS arms the stall watchdog on built providers', async () => {
    const config = testConfig({
      TEXT_STREAM_IDLE_TIMEOUT_MS: '50',
      RESILIENT_INITIAL_BACKOFF_MS: '100',
      RESILIENT_MAX_BACKOFF_MS: '500',
    });
    const { store, modelRowId } = await setup();
    const before = seen.length;
    const chunks = [];
    for await (const chunk of textModelProviderFor(config, store, modelRowId).enhance('STALL_ME', [], new AbortController().signal)) {
      chunks.push(chunk);
    }
    expect(seen.length - before).toBe(6);
    expect(chunks).toHaveLength(1);
    expect(chunks.at(-1)).toMatchObject({ type: 'failed', kind: 'transient' });
  });

  test('TEXT_STREAM_INCLUDE_USAGE asks streams for usage, on by default', async () => {
    const { store, modelRowId } = await setup();
    const signal = new AbortController().signal;
    await textModelProviderFor(testConfig(), store, modelRowId).draftList({ mode: 'extend', name: 'Colours', options: [{ value: 'red', weight: 1 }], addLimit: 5 }, signal);
    expect(seen.at(-1)?.body.stream_options).toEqual({ include_usage: true });
    const off = testConfig({ TEXT_STREAM_INCLUDE_USAGE: 'false' });
    await textModelProviderFor(off, store, modelRowId).draftList({ mode: 'extend', name: 'Colours', options: [{ value: 'red', weight: 1 }], addLimit: 5 }, signal);
    expect(seen.at(-1)?.body.stream_options).toBeUndefined();
  });

  test('the test override wins over every row', async () => {
    const config = testConfig();
    const { store, modelRowId } = await setup();
    const fake = {
      enhance: async function* () {
        await Promise.resolve();
        yield { type: 'done' as const };
      },
      draftList: () => Promise.resolve({ type: 'failed' as const, status: null, detail: 'fake' }),
      draftTemplate: () => Promise.resolve({ type: 'failed' as const, status: null, detail: 'fake' }),
      inferDimensions: () => Promise.resolve({ type: 'ok' as const, ops: [] }),
      inferDimensionsSingleAttempt: () => Promise.resolve({ type: 'ok' as const, ops: [] }),
      rescueDimension: () => Promise.resolve({ type: 'ok' as const, ops: [] }),
    };
    setTextModelProviderForTests(fake);
    const provider = textModelProviderFor(config, store, modelRowId);
    expect(await provider.draftList({ mode: 'extend', name: 'x', options: [{ value: 'red', weight: 1 }], addLimit: 1 }, new AbortController().signal))
      .toMatchObject({ type: 'failed', detail: 'fake' });
    // Omitted methods are back-filled as the legacy setter did.
    expect(await provider.inferTaxonomy('{}', new AbortController().signal)).toEqual({ type: 'ok', ops: [] });
    expect(await provider.aiFill({ systemPrompt: 's', userContent: 'u' }, new AbortController().signal))
      .toMatchObject({ type: 'failed', detail: 'not implemented' });
    expect(textModelProviderFor(config, store, 'no-such-row')).toBe(provider);
  });

  test('an unknown row id throws', async () => {
    const { store } = await setup();
    expect(() => textModelProviderFor(testConfig(), store, 'no-such-row')).toThrow(TextModelNotFoundError);
  });

  test('passes configRevision through textModelProviderFor so a provider built before a maxConcurrency edit cannot exceed the new cap', async () => {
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

    const config = testConfig();
    const { store, providerId, modelRowId } = await setup({ maxConcurrency: 4 });
    const before = textModelProviderFor(config, store, modelRowId);

    await store.updateProvider(providerId, { maxConcurrency: 1 });
    const after = textModelProviderFor(config, store, modelRowId);
    expect(after).not.toBe(before);

    const newerResult = await after.rewrite({ prompt: 'newer' }, new AbortController().signal);
    expect(newerResult).toEqual({ type: 'ok', text: 'newer answer' });
    expect(upstreamCalls).toBe(1);

    const p1 = before.rewrite({ prompt: 'older-1' }, new AbortController().signal);
    await firstOlderOpened.promise;
    const p2 = before.rewrite({ prompt: 'older-2' }, new AbortController().signal);
    await Bun.sleep(50);
    // Cap 1 from the newer revision stays in force, so the second call through the older instance waits.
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
