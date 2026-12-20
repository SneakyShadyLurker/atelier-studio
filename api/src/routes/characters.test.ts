import { afterEach, beforeEach, describe, expect, test } from 'bun:test';
import { TEST_SERVER_HOSTNAME } from '../test/server';
import type { Database } from 'bun:sqlite';
import { setTextModelProviderForTests } from '../providers/text/registry';
import { allowJevForProviderTests, resetJevForProviderTests } from '../test/jev-fixture';
import { type BrainstormCharactersInput, type TestTextFeatureProvider } from '../providers/text/featureHelpers';
import { resetLlmAdmissionForTests } from '../orchestrator/llmAdmission';
import { parseSse, restoreFetch, testRuntime, legacyTextUpstreamIds, pickLegacyTextModel, legacyTextModelId } from '../test/helpers';
import { BRAINSTORM_FIELD_SEPARATOR, BRAINSTORM_RECORD_SEPARATOR } from '../prompts/brainstormCharactersSystemPrompt';

const TEXT_MODELS = legacyTextUpstreamIds();

const servers: Bun.Server<unknown>[] = [];

beforeEach(() => {
  allowJevForProviderTests();
  restoreFetch();
});

afterEach(async () => {
  resetJevForProviderTests();
  restoreFetch();
  setTextModelProviderForTests(null);
  resetLlmAdmissionForTests();
  await Promise.all(servers.splice(0).map((server) => server.stop(true)));
});

function serveCapture(requests: Record<string, unknown>[]): string {
  return serveByModel(requests, Object.fromEntries(Object.values(TEXT_MODELS).map((id) => [id, 'record' as const])));
}

// Answers by upstream model: a status number replies with that error status
// (a 5xx maps to a transient failure), a string replies with a valid one-record
// brainstorm SSE stream. Every request body is captured for assertions.
function serveByModel(
  requests: Record<string, unknown>[],
  answers: Record<string, number | 'record' | 'stop' | 'content_filter' | 'insufficient_system_resource' | 'in_stream_timeout'>,
): string {
  const record = ['scene', 'subject', 'details'].join(`\n${BRAINSTORM_FIELD_SEPARATOR}\n`);
  const contentFrame = `data: ${JSON.stringify({ choices: [{ index: 0, delta: { content: `${record}\n${BRAINSTORM_RECORD_SEPARATOR}\n` }, finish_reason: null }] })}\n\n`;
  const finishFrame = (reason: string): string => `data: ${JSON.stringify({ choices: [{ index: 0, delta: {}, finish_reason: reason }] })}\n\n`;
  const server = Bun.serve({
    port: 0,
    hostname: TEST_SERVER_HOSTNAME,
    async fetch(request) {
      const body = (await request.json()) as Record<string, unknown>;
      requests.push(body);
      const answer = answers[String(body.model)] ?? 500;
      if (typeof answer === 'number') return new Response('upstream unavailable', { status: answer });
      const frames = answer === 'record'
        ? contentFrame
        : answer === 'in_stream_timeout'
          ? `data: ${JSON.stringify({ error: { message: 'upstream request timed out' } })}\n\n`
          : finishFrame(answer);
      return new Response(`${frames}data: [DONE]\n\n`, {
        status: 200,
        headers: { 'Content-Type': 'text/event-stream' },
      });
    },
  });
  servers.push(server);
  return `http://127.0.0.1:${server.port}`;
}

async function* emptyEnhance(): AsyncGenerator<never, void, unknown> {
  await Promise.resolve();
  if (Date.now() < 0) yield undefined as never;
}

function fakeProvider(inputs: BrainstormCharactersInput[] = []): TestTextFeatureProvider {
  return {
    enhance: emptyEnhance,
    draftList: () => Promise.resolve({ type: 'failed', status: null, detail: 'not implemented' }),
    draftTemplate: () => Promise.resolve({ type: 'failed', status: null, detail: 'not implemented' }),
    inferDimensions: () => Promise.resolve({ type: 'failed', kind: 'permanent', status: null, detail: 'not implemented' }),
    inferDimensionsSingleAttempt: () => Promise.resolve({ type: 'failed', kind: 'permanent', status: null, detail: 'not implemented' }),
    rescueDimension: () => Promise.resolve({ type: 'failed', kind: 'permanent', status: null, detail: 'not implemented' }),
    async *brainstormCharacters(input: BrainstormCharactersInput) {
      await Promise.resolve();
      inputs.push(input);
      yield { type: 'prompt', index: 0, text: 'prompt one' };
      yield { type: 'prompt', index: 1, text: 'prompt two' };
      yield { type: 'done', count: 2 };
    },
  };
}

function post(app: ReturnType<typeof testRuntime>['app'], userId: string, body: unknown) {
  return app.fetch(new Request('http://local/api/prompts/characters/brainstorm', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'Remote-User': userId },
    body: JSON.stringify(body),
  }));
}

describe('POST /api/prompts/characters/brainstorm', () => {
  test('streams prompt events then a done event for an allowlisted user', async () => {
    const inputs: BrainstormCharactersInput[] = [];
    setTextModelProviderForTests(fakeProvider(inputs));
    const { app } = testRuntime({ seedLegacyText: true, PROMPT_LIBRARY_USERS: 'alice' });
    const res = await post(app, 'alice', { count: 2, modelId: 'gpt-image-2.6-sunburst', variationSeed: 42 });
    expect(res.headers.get('content-type')).toContain('text/event-stream');
    const events = await parseSse(res);
    expect(events.map((e) => e.event)).toEqual(['prompt', 'prompt', 'done']);
    expect(events[0]?.data).toEqual({ index: 0, text: 'prompt one' });
    expect(events[2]?.data).toEqual({ count: 2 });
    expect(inputs[0]?.variationSeed).toBe(42);
  });

  test('routes H3 Image and MOSS brainstorm to Kimi and gpt-image brainstorm to GPT without classification', async () => {
    setTextModelProviderForTests(null);
    const requests: Record<string, unknown>[] = [];
    const upstream = serveCapture(requests);
    const { app } = testRuntime({
      seedLegacyText: true,
      PROMPT_LIBRARY_USERS: 'alice',
      LOCAL_MODELS_USERS: 'alice',
      CLIPROXY_BASE_URL: upstream,
      CLIPROXY_TOKEN: 'sk-test',
    });
    const body = { brief: 'A solitary adult cartographer.', count: 2 };
    await parseSse(await post(app, 'alice', { ...body, modelId: 'minimax-h3-image' }));
    await parseSse(await post(app, 'alice', { ...body, modelId: 'moss-base' }));
    await parseSse(await post(app, 'alice', { ...body, modelId: 'gpt-image-2.6-sunburst' }));

    expect(requests.map((request) => request.model)).toEqual([
      TEXT_MODELS.kimi,
      TEXT_MODELS.kimi,
      TEXT_MODELS.gpt,
    ]);
  });

  test('an explicit textModelId pin overrides the image-model routing', async () => {
    setTextModelProviderForTests(null);
    const requests: Record<string, unknown>[] = [];
    const upstream = serveCapture(requests);
    const { app, db } = testRuntime({
      seedLegacyText: true,
      PROMPT_LIBRARY_USERS: 'alice',
      LOCAL_MODELS_USERS: 'alice',
      CLIPROXY_BASE_URL: upstream,
      CLIPROXY_TOKEN: 'sk-test',
    });
    const body = { brief: 'A solitary adult cartographer.', count: 2 };
    await parseSse(await post(app, 'alice', { ...body, modelId: 'minimax-h3-image', textModelId: legacyTextModelId(db, 'kimi') }));
    await parseSse(await post(app, 'alice', { ...body, modelId: 'gemini-3-pro-image-preview', textModelId: legacyTextModelId(db, 'mimo') }));
    await parseSse(await post(app, 'alice', { ...body, modelId: 'gemini-3-pro-image-preview', textModelId: legacyTextModelId(db, 'grok') }));

    expect(requests.map((request) => request.model)).toEqual([
      TEXT_MODELS.kimi,
      TEXT_MODELS.mimo,
      TEXT_MODELS.grok,
    ]);
  });

  test('a deepseek-abliterated pin selects its configured model id', async () => {
    setTextModelProviderForTests(null);
    const requests: Record<string, unknown>[] = [];
    const upstream = serveCapture(requests);
    const { app, db } = testRuntime({
      seedLegacyText: true,
      PROMPT_LIBRARY_USERS: 'alice',
      LOCAL_MODELS_USERS: 'alice',
      CLIPROXY_BASE_URL: upstream,
      CLIPROXY_TOKEN: 'sk-test',
    });
    await parseSse(await post(app, 'alice', {
      brief: 'A solitary adult cartographer.', count: 1, modelId: 'gemini-3-pro-image-preview', textModelId: legacyTextModelId(db, 'deepseek-abliterated'),
    }));
    expect(requests.map((request) => request.model)).toEqual([TEXT_MODELS['deepseek-abliterated']]);
  });

  // Sunburst remains on its fixed backend, including requests from other clients.
  test('Sunburst fixes GPT despite stored and explicit text-model pins', async () => {
    setTextModelProviderForTests(null);
    const requests: Record<string, unknown>[] = [];
    const upstream = serveCapture(requests);
    const { app, db } = testRuntime({
      seedLegacyText: true,
      PROMPT_LIBRARY_USERS: 'alice',
      LOCAL_MODELS_USERS: 'alice',
      CLIPROXY_BASE_URL: upstream,
      CLIPROXY_TOKEN: 'sk-test',
    });
    pickLegacyTextModel(db, 'alice', 'brainstorm', 'mimo');
    const body = { brief: 'A solitary adult cartographer.', count: 2 };
    // Sunburst fixes the backend without mutating stored preferences.
    await parseSse(await post(app, 'alice', { ...body, modelId: 'gpt-image-2.6-sunburst' }));
    // A request pin cannot move the Sunburst workflow to another backend.
    await parseSse(await post(app, 'alice', { ...body, modelId: 'gpt-image-2.6-sunburst', textModelId: legacyTextModelId(db, 'kimi') }));

    expect(requests.map((request) => request.model)).toEqual([
      TEXT_MODELS.gpt,
      TEXT_MODELS.gpt,
    ]);
  });

  test.each([503, 'stop'] as const)('fails over to Kimi once on a transient failure or empty stream (%s)', async (failure) => {
    setTextModelProviderForTests(null);
    const requests: Record<string, unknown>[] = [];
    const upstream = serveByModel(requests, { [TEXT_MODELS.mimo]: failure, [TEXT_MODELS.kimi]: 'record' });
    const { app, db } = testRuntime({
      seedLegacyText: true,
      PROMPT_LIBRARY_USERS: 'alice',
      LOCAL_MODELS_USERS: 'alice',
      CLIPROXY_BASE_URL: upstream,
      CLIPROXY_TOKEN: 'sk-test',
      RESILIENT_MAX_ATTEMPTS: '1',
    });
    const events = await parseSse(await post(app, 'alice', { count: 1, modelId: 'minimax-h3-image', textModelId: legacyTextModelId(db, 'mimo') }));
    expect(requests.map((request) => request.model)).toEqual([TEXT_MODELS.mimo, TEXT_MODELS.kimi]);
    expect(events.map((e) => e.event)).toEqual(['prompt', 'done']);
  });

  test("a failover partner runs with its own resolution's effort: a partner that is the user's pick brings that effort", async () => {
    setTextModelProviderForTests(null);
    const requests: Record<string, unknown>[] = [];
    const upstream = serveByModel(requests, { [TEXT_MODELS.mimo]: 503, [TEXT_MODELS.kimi]: 'record' });
    const { app, db } = testRuntime({
      seedLegacyText: true,
      PROMPT_LIBRARY_USERS: 'alice',
      LOCAL_MODELS_USERS: 'alice',
      CLIPROXY_BASE_URL: upstream,
      CLIPROXY_TOKEN: 'sk-test',
      RESILIENT_MAX_ATTEMPTS: '1',
    });
    pickLegacyTextModel(db, 'alice', 'brainstorm', 'kimi', 'max');
    await parseSse(await post(app, 'alice', { count: 1, modelId: 'minimax-h3-image', textModelId: legacyTextModelId(db, 'mimo') }));
    expect(requests.map((request) => [request.model, request.reasoning_effort])).toEqual([
      [TEXT_MODELS.mimo, 'none'],
      [TEXT_MODELS.kimi, 'max'],
    ]);

    requests.length = 0;
    await parseSse(await post(app, 'alice', { count: 1, modelId: 'minimax-h3-image', textModelId: legacyTextModelId(db, 'kimi') }));
    expect(requests.map((request) => [request.model, request.reasoning_effort])).toEqual([[TEXT_MODELS.kimi, 'max']]);
  });

  test('fails over on upstream capacity exhaustion and once the selected backend\'s breaker is open', async () => {
    setTextModelProviderForTests(null);
    const requests: Record<string, unknown>[] = [];
    const upstream = serveByModel(requests, { [TEXT_MODELS.mimo]: 'insufficient_system_resource', [TEXT_MODELS.kimi]: 'record' });
    const { app, db } = testRuntime({
      seedLegacyText: true,
      PROMPT_LIBRARY_USERS: 'alice',
      LOCAL_MODELS_USERS: 'alice',
      CLIPROXY_BASE_URL: upstream,
      CLIPROXY_TOKEN: 'sk-test',
      RESILIENT_MAX_ATTEMPTS: '1',
      RESILIENT_BREAKER_THRESHOLD: '3',
    });
    const body = (runtimeDb: Database) => ({ count: 1, modelId: 'minimax-h3-image', textModelId: legacyTextModelId(runtimeDb, 'mimo') });
    for (let call = 0; call < 3; call += 1) {
      const events = await parseSse(await post(app, 'alice', body(db)));
      expect(events.map((e) => e.event)).toEqual(['prompt', 'done']);
    }
    // insufficient_system_resource on the drain path is a transient failure, so
    // each call failed over: three MiMo opens, three Kimi opens.
    expect(requests.filter((request) => request.model === TEXT_MODELS.mimo).length).toBe(3);
    expect(requests.filter((request) => request.model === TEXT_MODELS.kimi).length).toBe(3);

    // An in-stream `{ error }` frame with timeout wording is transient too.
    const inStream: Record<string, unknown>[] = [];
    const inStreamUpstream = serveByModel(inStream, { [TEXT_MODELS.mimo]: 'in_stream_timeout', [TEXT_MODELS.kimi]: 'record' });
    const { app: appInStream, db: dbInStream } = testRuntime({
      seedLegacyText: true,
      PROMPT_LIBRARY_USERS: 'alice',
      LOCAL_MODELS_USERS: 'alice',
      CLIPROXY_BASE_URL: inStreamUpstream,
      CLIPROXY_TOKEN: 'sk-test',
      RESILIENT_MAX_ATTEMPTS: '1',
    });
    const inStreamEvents = await parseSse(await post(appInStream, 'alice', body(dbInStream)));
    expect(inStreamEvents.map((e) => e.event)).toEqual(['prompt', 'done']);
    expect(inStream.map((request) => request.model)).toEqual([TEXT_MODELS.mimo, TEXT_MODELS.kimi]);

    // Not for insufficient_system_resource though: those are drain-phase
    // failures the breaker never sees. Force three open-phase failures so the
    // MiMo breaker opens, then the next call must skip MiMo entirely.
    const down: Record<string, unknown>[] = [];
    const downstream = serveByModel(down, { [TEXT_MODELS.mimo]: 503, [TEXT_MODELS.kimi]: 'record' });
    const { app: appDown, db: dbDown } = testRuntime({
      seedLegacyText: true,
      PROMPT_LIBRARY_USERS: 'alice',
      LOCAL_MODELS_USERS: 'alice',
      CLIPROXY_BASE_URL: downstream,
      CLIPROXY_TOKEN: 'sk-test',
      RESILIENT_MAX_ATTEMPTS: '1',
      RESILIENT_BREAKER_THRESHOLD: '3',
    });
    for (let call = 0; call < 4; call += 1) {
      const events = await parseSse(await post(appDown, 'alice', body(dbDown)));
      expect(events.map((e) => e.event)).toEqual(['prompt', 'done']);
    }
    expect(down.filter((request) => request.model === TEXT_MODELS.mimo).length).toBe(3);
    expect(down.filter((request) => request.model === TEXT_MODELS.kimi).length).toBe(4);
  });

  test('does not fail over on a refusal, and a failed fallback stays terminal', async () => {
    setTextModelProviderForTests(null);
    const requests: Record<string, unknown>[] = [];
    const upstream = serveByModel(requests, { [TEXT_MODELS.mimo]: 'content_filter', [TEXT_MODELS.kimi]: 503 });
    const { app, db } = testRuntime({
      seedLegacyText: true,
      PROMPT_LIBRARY_USERS: 'alice',
      LOCAL_MODELS_USERS: 'alice',
      CLIPROXY_BASE_URL: upstream,
      CLIPROXY_TOKEN: 'sk-test',
      RESILIENT_MAX_ATTEMPTS: '1',
    });
    const refused = await parseSse(await post(app, 'alice', { count: 1, modelId: 'gemini-3-pro-image-preview', textModelId: legacyTextModelId(db, 'mimo') }));
    expect(requests.map((request) => request.model)).toEqual([TEXT_MODELS.mimo]);
    expect(refused.map((e) => e.event)).toEqual(['error']);
    expect((refused[0]?.data as { code?: string }).code).toBe('content-filter');

    const bothDown: Record<string, unknown>[] = [];
    const downstream = serveByModel(bothDown, { [TEXT_MODELS.mimo]: 503, [TEXT_MODELS.kimi]: 503 });
    const { app: appDown, db: dbDown } = testRuntime({
      seedLegacyText: true,
      PROMPT_LIBRARY_USERS: 'alice',
      LOCAL_MODELS_USERS: 'alice',
      CLIPROXY_BASE_URL: downstream,
      CLIPROXY_TOKEN: 'sk-test',
      RESILIENT_MAX_ATTEMPTS: '1',
      RESILIENT_INITIAL_BACKOFF_MS: '100', RESILIENT_MAX_BACKOFF_MS: '500', RESILIENT_BREAKER_THRESHOLD: '16',
    });
    const doubleFail = await parseSse(await post(appDown, 'alice', { count: 1, modelId: 'gemini-3-pro-image-preview', textModelId: legacyTextModelId(dbDown, 'mimo') }));
    expect(bothDown.map((request) => request.model)).toEqual([TEXT_MODELS.mimo, ...Array<string>(5).fill(TEXT_MODELS.kimi)]);
    expect(doubleFail.map((e) => e.event)).toEqual(['error']);
    expect((doubleFail[0]?.data as { code?: string }).code).toBe('provider-error');

    // Kimi has no failover partner: a transient Kimi failure is terminal.
    bothDown.length = 0;
    const kimiDown = await parseSse(await post(appDown, 'alice', { count: 1, modelId: 'gemini-3-pro-image-preview', textModelId: legacyTextModelId(dbDown, 'kimi') }));
    expect(bothDown.map((request) => request.model)).toEqual(Array<string>(6).fill(TEXT_MODELS.kimi));
    expect(kimiDown.map((e) => e.event)).toEqual(['error']);
    expect((kimiDown[0]?.data as { code?: string }).code).toBe('provider-error');
  });

  test('returns 404 for a non-allowlisted user', async () => {
    setTextModelProviderForTests(fakeProvider());
    const { app } = testRuntime({ seedLegacyText: true, PROMPT_LIBRARY_USERS: 'alice' });
    const res = await post(app, 'bob', { count: 2, modelId: 'gpt-image-2.6-sunburst' });
    expect(res.status).toBe(404);
  });

  test('clamps count to BRAINSTORM_MAX_COUNT', async () => {
    const inputs: BrainstormCharactersInput[] = [];
    setTextModelProviderForTests(fakeProvider(inputs));
    const { app } = testRuntime({ seedLegacyText: true, PROMPT_LIBRARY_USERS: 'alice', BRAINSTORM_MAX_COUNT: '3' });
    const res = await post(app, 'alice', { count: 10, modelId: 'gpt-image-2.6-sunburst' });
    expect(res.status).toBe(200);
    await parseSse(res);
    expect(inputs[0]?.count).toBe(3);
  });

  test('emits a single error event when the provider fails mid-stream', async () => {
    const failing = fakeProvider();
    failing.brainstormCharacters = async function* () {
      await Promise.resolve();
      yield { type: 'failed', status: 502, detail: 'upstream boom' };
    };
    setTextModelProviderForTests(failing);
    const { app } = testRuntime({ seedLegacyText: true, PROMPT_LIBRARY_USERS: 'alice' });
    const res = await post(app, 'alice', { count: 2, modelId: 'gpt-image-2.6-sunburst' });
    expect(res.status).toBe(200);
    const events = await parseSse(res);
    expect(events.map((e) => e.event)).toEqual(['error']);
    expect((events[0]?.data as { message?: string }).message).toBeTruthy();
  });

  test('surfaces an error event when the brainstorm provider fails (no fallback)', async () => {
    setTextModelProviderForTests({
      ...fakeProvider(),
      async *brainstormCharacters() {
        await Promise.resolve();
        yield { type: 'failed', status: 401, detail: 'unauthorized' };
      },
    });
    const { app } = testRuntime({ seedLegacyText: true, PROMPT_LIBRARY_USERS: 'alice' });
    const res = await post(app, 'alice', { count: 2, modelId: 'gpt-image-2.6-sunburst' });
    const events = await parseSse(res);
    expect(events.map((e) => e.event)).toContain('error');
    expect(events.map((e) => e.event)).not.toContain('done');
  });

  test('quota failure on brainstorm → quota-exhausted code + retryAfterSeconds', async () => {
    setTextModelProviderForTests({
      ...fakeProvider(),
      async *brainstormCharacters() {
        await Promise.resolve();
        yield { type: 'failed', kind: 'quota', status: 429, detail: 'quota', retryAfterSeconds: 900 };
      },
    });
    const { app } = testRuntime({ seedLegacyText: true, PROMPT_LIBRARY_USERS: 'alice' });
    const res = await post(app, 'alice', { count: 2, modelId: 'gpt-image-2.6-sunburst' });
    expect(res.status).toBe(200);
    const events = await parseSse(res);
    expect(events.map((e) => e.event)).toEqual(['error']);
    const err = events[0]?.data as { code?: string; retryAfterSeconds?: number; message?: string };
    expect(err.code).toBe('quota-exhausted');
    expect(err.retryAfterSeconds).toBe(900);
    expect(err.message).toBe('Codex quota exhausted');
  });

  test('non-quota provider failure on brainstorm → provider-error code', async () => {
    setTextModelProviderForTests({
      ...fakeProvider(),
      async *brainstormCharacters() {
        await Promise.resolve();
        yield { type: 'failed', kind: 'permanent', status: 400, detail: 'bad request' };
      },
    });
    const { app } = testRuntime({ seedLegacyText: true, PROMPT_LIBRARY_USERS: 'alice' });
    const res = await post(app, 'alice', { count: 2, modelId: 'gpt-image-2.6-sunburst' });
    const events = await parseSse(res);
    expect(events.map((e) => e.event)).toEqual(['error']);
    const err = events[0]?.data as { code?: string };
    expect(err.code).toBe('provider-error');
  });

  test('refusal-like brainstorm output → content-filter code', async () => {
    setTextModelProviderForTests({
      ...fakeProvider(),
      async *brainstormCharacters() {
        await Promise.resolve();
        yield {
          type: 'failed',
          kind: 'content-filter',
          status: null,
          detail: 'brainstorm output did not satisfy the prompt contract',
        };
      },
    });
    const { app } = testRuntime({ seedLegacyText: true, PROMPT_LIBRARY_USERS: 'alice' });
    const res = await post(app, 'alice', { count: 1, modelId: 'minimax-h3-image' });
    const events = await parseSse(res);
    expect(events.map((event) => event.event)).toEqual(['error']);
    expect(events[0]?.data).toEqual({
      message: 'The model refused this request.',
      code: 'content-filter',
    });
  });
});

describe('brainstorm text model pin and failover', () => {
  function upstreamRuntime(upstream: string) {
    return testRuntime({
      seedLegacyText: true,
      PROMPT_LIBRARY_USERS: 'alice',
      CLIPROXY_BASE_URL: upstream,
      CLIPROXY_TOKEN: 'sk-test',
      RESILIENT_MAX_ATTEMPTS: '1',
      RESILIENT_INITIAL_BACKOFF_MS: '100', RESILIENT_MAX_BACKOFF_MS: '500',
    });
  }

  test('a textModelId pin serves the call; an unknown or turned-off model is a 400 before any upstream call', async () => {
    setTextModelProviderForTests(null);
    const requests: Record<string, unknown>[] = [];
    const runtime = upstreamRuntime(serveByModel(requests, { [TEXT_MODELS.grok]: 'record' }));
    const grok = legacyTextModelId(runtime.db, 'grok');
    const body = { count: 1, modelId: 'gemini-3-pro-image-preview' };

    const pinned = await parseSse(await post(runtime.app, 'alice', { ...body, textModelId: grok }));
    expect(pinned.map((e) => e.event)).toEqual(['prompt', 'done']);
    expect(requests.map((request) => request.model)).toEqual([TEXT_MODELS.grok]);

    requests.length = 0;
    const unknown = await post(runtime.app, 'alice', { ...body, textModelId: 'no-such-model' });
    expect(unknown.status).toBe(400);
    runtime.text.store.updateModel(grok, { enabled: false });
    const disabled = await post(runtime.app, 'alice', { ...body, textModelId: grok });
    expect(disabled.status).toBe(400);
    expect(requests).toEqual([]);
  });

  test('a locked writer has no failover partner: a transient failure stays terminal and never reaches another model', async () => {
    setTextModelProviderForTests(null);
    const requests: Record<string, unknown>[] = [];
    const runtime = upstreamRuntime(serveByModel(requests, { [TEXT_MODELS.gpt]: 503, [TEXT_MODELS.kimi]: 'record' }));
    // Even an explicit pin cannot route around the Sunburst lock.
    const events = await parseSse(await post(runtime.app, 'alice', {
      count: 1, modelId: 'gpt-image-2.6-sunburst', textModelId: legacyTextModelId(runtime.db, 'kimi'),
    }));
    expect(requests.map((request) => request.model)).toEqual(Array<string>(6).fill(TEXT_MODELS.gpt));
    expect(events.map((e) => e.event)).toEqual(['error']);
  });

  test('a locked writer that is turned off → 409 TEXT_MODEL_UNAVAILABLE', async () => {
    setTextModelProviderForTests(fakeProvider());
    const runtime = upstreamRuntime('http://127.0.0.1:1');
    runtime.text.store.updateModel(legacyTextModelId(runtime.db, 'gpt'), { enabled: false });
    const res = await post(runtime.app, 'alice', { count: 1, modelId: 'gpt-image-2.6-sunburst' });
    expect(res.status).toBe(409);
    expect(((await res.json()) as { code: string }).code).toBe('TEXT_MODEL_UNAVAILABLE');
  });

  test('a failover partner served by a task assignment runs with that assignment\'s effort', async () => {
    setTextModelProviderForTests(null);
    const requests: Record<string, unknown>[] = [];
    const runtime = upstreamRuntime(serveByModel(requests, { [TEXT_MODELS.mimo]: 503, [TEXT_MODELS.kimi]: 'record' }));
    const kimi = legacyTextModelId(runtime.db, 'kimi');
    runtime.text.store.setDefault('brainstorm', kimi, 'max');
    const events = await parseSse(await post(runtime.app, 'alice', {
      count: 1, modelId: 'gemini-3-pro-image-preview', textModelId: legacyTextModelId(runtime.db, 'mimo'),
    }));
    expect(requests.map((request) => [request.model, request.reasoning_effort])).toEqual([
      [TEXT_MODELS.mimo, 'none'],
      [TEXT_MODELS.kimi, 'max'],
    ]);
    expect(events.map((e) => e.event)).toEqual(['prompt', 'done']);
  });

  test('the partner must be eligible: with the default turned off there is no failover', async () => {
    setTextModelProviderForTests(null);
    const requests: Record<string, unknown>[] = [];
    const runtime = upstreamRuntime(serveByModel(requests, { [TEXT_MODELS.mimo]: 503, [TEXT_MODELS.kimi]: 'record' }));
    runtime.text.store.updateModel(legacyTextModelId(runtime.db, 'kimi'), { enabled: false });
    const events = await parseSse(await post(runtime.app, 'alice', { count: 1, modelId: 'gemini-3-pro-image-preview', textModelId: legacyTextModelId(runtime.db, 'mimo') }));
    expect(requests.map((request) => request.model)).toEqual(Array<string>(6).fill(TEXT_MODELS.mimo));
    expect(events.map((e) => e.event)).toEqual(['error']);
  });

  test('a screened model never hands its request to an unscreened partner', async () => {
    setTextModelProviderForTests(null);
    const requests: Record<string, unknown>[] = [];
    const runtime = upstreamRuntime(serveByModel(requests, { [TEXT_MODELS.gpt]: 503, [TEXT_MODELS.kimi]: 'record' }));
    // GPT on a cloud target that does not lock it: pinned explicitly, screened, partner Kimi is not.
    const events = await parseSse(await post(runtime.app, 'alice', {
      count: 1, modelId: 'gemini-3-pro-image-preview', textModelId: legacyTextModelId(runtime.db, 'gpt'),
    }));
    expect(requests.map((request) => request.model)).toEqual(Array<string>(6).fill(TEXT_MODELS.gpt));
    expect(events.map((e) => e.event)).toEqual(['error']);
  });

  test('a fully screened model never hands its request to a minors-only partner', async () => {
    setTextModelProviderForTests(null);
    const requests: Record<string, unknown>[] = [];
    const runtime = upstreamRuntime(serveByModel(requests, { [TEXT_MODELS.gpt]: 503, [TEXT_MODELS.kimi]: 'record' }));
    runtime.text.store.updateModel(legacyTextModelId(runtime.db, 'kimi'), { screenRequests: true, screenPolicy: 'minors' });
    const events = await parseSse(await post(runtime.app, 'alice', {
      count: 1, modelId: 'gemini-3-pro-image-preview', textModelId: legacyTextModelId(runtime.db, 'gpt'),
    }));
    expect(requests.map((request) => request.model)).toEqual(Array<string>(6).fill(TEXT_MODELS.gpt));
    expect(events.map((e) => e.event)).toEqual(['error']);
  });

  test('a minors-only model fails over to a fully screened partner', async () => {
    setTextModelProviderForTests(null);
    const requests: Record<string, unknown>[] = [];
    const runtime = upstreamRuntime(serveByModel(requests, { [TEXT_MODELS.gpt]: 503, [TEXT_MODELS.kimi]: 'record' }));
    runtime.text.store.updateModel(legacyTextModelId(runtime.db, 'gpt'), { screenPolicy: 'minors' });
    runtime.text.store.updateModel(legacyTextModelId(runtime.db, 'kimi'), { screenRequests: true });
    const events = await parseSse(await post(runtime.app, 'alice', {
      count: 1, modelId: 'gemini-3-pro-image-preview', textModelId: legacyTextModelId(runtime.db, 'gpt'),
    }));
    expect(requests.map((request) => request.model)).toEqual([TEXT_MODELS.gpt, TEXT_MODELS.kimi]);
    expect(events.map((e) => e.event)).toEqual(['prompt', 'done']);
  });
});

describe('brainstorm terminal errors', () => {
  test('a crash carries provider-error with the route message', async () => {
    setTextModelProviderForTests({
      ...fakeProvider(),
      // eslint-disable-next-line require-yield -- a stream that crashes before its first frame
      async *brainstormCharacters() {
        await Promise.resolve();
        throw new Error('boom');
      },
    });
    const { app } = testRuntime({ seedLegacyText: true, PROMPT_LIBRARY_USERS: 'alice' });
    const events = await parseSse(await post(app, 'alice', { count: 2, modelId: 'gpt-image-2.6-sunburst' }));
    expect(events.at(-1)).toEqual({
      event: 'error',
      data: { message: "Couldn't brainstorm characters. Please try again.", code: 'provider-error' },
    });
  });
});
