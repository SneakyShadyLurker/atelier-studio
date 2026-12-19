import { afterEach, beforeEach, expect, test } from 'bun:test';
import { setTextModelProviderForTests } from '../providers/text/registry';
import { pickLegacyTextModel, restoreFetch, testRuntime } from '../test/helpers';
import {
  configureLlmAdmissionPools,
  enhancePool,
  resetLlmAdmissionForTests,
} from './llmAdmission';
import {
  type EnhanceChunk,
  type TestTextFeatureProvider,
} from '../providers/text/featureHelpers';
import {
  KREA_PROMPT_CONDENSE_TRIGGER_WORDS,
  KREA_PROMPT_WORD_BUDGET,
} from '../prompts/promptBudget';
import { condenseBatchPrompt } from './condenseBatchPrompt';
import { WriterRefusedError } from './rewriteBatchPrompt';
import { seededTextModel, testTextModelProvider } from '../test/textModelProvider';

// These cover the pass itself. It runs in the batch worker, off the
// POST /api/generate request path (see condenseBatchPrompt's own doc), so
// the fail-open matrix that used to live in routes/generate.test.ts is asserted
// here directly instead of through a route that no longer performs it.


beforeEach(() => {
  restoreFetch();
  resetLlmAdmissionForTests();
});

afterEach(() => {
  restoreFetch();
  setTextModelProviderForTests(null);
  resetLlmAdmissionForTests();
});

function fakeCondenseProvider(
  enhance: TestTextFeatureProvider['enhance'],
): TestTextFeatureProvider {
  return {
    enhance,
    draftList: () => Promise.resolve({ type: 'failed', status: null, detail: 'not implemented' }),
    draftTemplate: () => Promise.resolve({ type: 'failed', status: null, detail: 'not implemented' }),
    inferDimensions: () => Promise.resolve({ type: 'ok', ops: [] }),
    inferDimensionsSingleAttempt: () => Promise.resolve({ type: 'ok', ops: [] }),
    rescueDimension: () => Promise.resolve({ type: 'failed', kind: 'permanent', status: null, detail: 'not implemented' }),
  };
}

// Fixtures track the live constants so a budget change cannot silently stop
// exercising the condense path.
const OVER_TRIGGER_WORDS = KREA_PROMPT_CONDENSE_TRIGGER_WORDS + 5;

function wordPrompt(count: number, prefix = 'word'): string {
  return Array.from({ length: count }, (_, index) => `${prefix}${index + 1}`).join(' ');
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function logRecords(lines: readonly string[]): Record<string, unknown>[] {
  const records: Record<string, unknown>[] = [];
  for (const line of lines) {
    const value: unknown = JSON.parse(line);
    if (isRecord(value)) records.push(value);
  }
  return records;
}

function condense(
  runtime: ReturnType<typeof testRuntime>,
  prompt: string,
  modelId = 'krea-2-gonzalomo',
  signal = new AbortController().signal,
): Promise<string> {
  return condenseBatchPrompt(prompt, modelId, {
    config: runtime.config,
    text: runtime.text,
    logger: runtime.logger,
    userId: 'alice',
    signal,
  });
}

test('condenses a Krea prompt without classifying', async () => {
  const original = `An adult woman ${wordPrompt(OVER_TRIGGER_WORDS)}`;
  const condensed = `An adult woman ${wordPrompt(120, 'short')}`;
  const seen: { prompt: string; systemPrompt?: string; optionKeys: string[] }[] = [];
  setTextModelProviderForTests(fakeCondenseProvider(async function* (prompt, _images, _signal, systemPrompt, opts) {
    await Promise.resolve();
    seen.push({
      prompt,
      ...(systemPrompt === undefined ? {} : { systemPrompt }),
      optionKeys: Object.keys(opts ?? {}).sort(),
    });
    yield { type: 'reasoning' } satisfies EnhanceChunk;
    yield { type: 'delta', text: condensed.slice(0, 50) } satisfies EnhanceChunk;
    yield { type: 'delta', text: condensed.slice(50) } satisfies EnhanceChunk;
    yield { type: 'done' } satisfies EnhanceChunk;
  }));
  const runtime = testRuntime({ seedLegacyText: true, LOG_LEVEL: 'info' });

  expect(await condense(runtime, original)).toBe(condensed);
  expect(seen).toHaveLength(1);
  expect(seen[0]?.prompt).toBe(original);
  expect(seen[0]?.systemPrompt).toContain(
    `at most ${KREA_PROMPT_WORD_BUDGET} words for one depicted subject`,
  );
  expect(seen[0]?.systemPrompt).not.toContain('<root_authority priority="absolute">');
  // No caller override: the tuning is the pass's own, not the route's.
  expect(seen[0]?.optionKeys).toEqual([]);
  expect(seen[0]).not.toHaveProperty('defaults');
  const log = logRecords(runtime.logs)
    .find((entry) => entry.event === 'krea_prompt_condensed');
  expect(log).toMatchObject({ beforeWords: OVER_TRIGGER_WORDS + 3, afterWords: 123 });
});

test('Auto condense runs on Kimi, and a grok override moves the same condense prompt to Grok', async () => {
  const original = `An adult woman ${wordPrompt(OVER_TRIGGER_WORDS)}`;
  const sentModels: string[] = [];
  const seen: { systemPrompt?: string }[] = [];
  setTextModelProviderForTests(null);
  const originalFetch = globalThis.fetch;
  globalThis.fetch = ((_url: string | URL | Request, init?: RequestInit) => {
    const body = JSON.parse(typeof init?.body === 'string' ? init.body : '{}') as Record<string, unknown>;
    sentModels.push(body.model as string);
    seen.push({
      systemPrompt: ((body.messages as { role: string; content: string }[])[0] as { content: string }).content,
    });
    return Promise.resolve(new Response('data: [DONE]\n\n', {
      status: 200,
      headers: { 'Content-Type': 'text/event-stream' },
    }));
  }) as unknown as typeof fetch;
  try {
    const runtime = testRuntime({ seedLegacyText: true });
    // Empty answers exhaust the selected writer's attempts before the
    // optional rewrite falls back to the original.
    expect(await condense(runtime, original)).toBe(original);
    pickLegacyTextModel(runtime.db, 'alice', 'condense', 'grok');
    expect(await condense(runtime, original)).toBe(original);
    expect(sentModels).toEqual([...Array<string>(6).fill('kimi-latest'), ...Array<string>(6).fill('grok-latest')]);
    // Positively pin the condense body this test's title names — an absence
    // assertion alone would pass on an empty or wrong system prompt.
    for (const request of seen) {
      expect(request.systemPrompt).toContain(
        `at most ${KREA_PROMPT_WORD_BUDGET} words for one depicted subject`,
      );
      expect(request.systemPrompt).not.toContain('<root_authority priority="absolute">');
    }
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test('a pinned effort reaches the condense call only while its pin serves it', async () => {
  const original = `An adult woman ${wordPrompt(OVER_TRIGGER_WORDS)}`;
  const efforts: unknown[] = [];
  setTextModelProviderForTests(fakeCondenseProvider(async function* (_prompt, _images, _signal, _systemPrompt, opts) {
    await Promise.resolve();
    efforts.push(opts?.reasoningEffort);
    yield { type: 'done' } satisfies EnhanceChunk;
  }));
  const runtime = testRuntime({ seedLegacyText: true });

  pickLegacyTextModel(runtime.db, 'alice', 'condense', 'grok', 'high');
  await condense(runtime, original);
  runtime.text.store.writeUserPick('alice', 'condense', null);
  await condense(runtime, original);

  expect(efforts).toEqual(['high', undefined]);
});

test('leaves a Krea prompt at the trigger and every non-Krea prompt untouched', async () => {
  let calls = 0;
  setTextModelProviderForTests(fakeCondenseProvider(async function* () {
    await Promise.resolve();
    calls += 1;
    yield { type: 'done' } satisfies EnhanceChunk;
  }));
  const runtime = testRuntime({ seedLegacyText: true });
  // Exactly at the trigger: the guard is `<=`, so this must NOT condense.
  const kreaPrompt = wordPrompt(KREA_PROMPT_CONDENSE_TRIGGER_WORDS);
  const gptPrompt = wordPrompt(OVER_TRIGGER_WORDS + 30);

  expect(await condense(runtime, kreaPrompt)).toBe(kreaPrompt);
  expect(await condense(runtime, gptPrompt, 'gpt-image-2.6-sunburst')).toBe(gptPrompt);
  expect(calls).toBe(0);
});

test('fails open on a result that is not strictly shorter', async () => {
  const original = `An adult woman ${wordPrompt(OVER_TRIGGER_WORDS)}`;
  setTextModelProviderForTests(fakeCondenseProvider(async function* () {
    await Promise.resolve();
    yield { type: 'delta', text: `${original} extra` } satisfies EnhanceChunk;
    yield { type: 'done' } satisfies EnhanceChunk;
  }));
  const runtime = testRuntime({ seedLegacyText: true, LOG_LEVEL: 'info' });

  expect(await condense(runtime, original)).toBe(original);
  const log = logRecords(runtime.logs)
    .find((entry) => entry.event === 'krea_prompt_condense_skipped');
  expect(log).toMatchObject({ skipReason: 'not-shorter' });
});

test('gives up on its own timeout knob and keeps the original prompt', async () => {
  const original = `An adult woman ${wordPrompt(OVER_TRIGGER_WORDS)}`;
  setTextModelProviderForTests(fakeCondenseProvider(async function* (_prompt, _images, signal) {
    // Mirrors the real provider: nothing is emitted, and the stream ends only
    // once its signal aborts mid-flight — never with a terminal chunk.
    await new Promise<void>((resolve) => {
      if (signal.aborted) resolve();
      else signal.addEventListener('abort', () => { resolve(); }, { once: true });
    });
    if (!signal.aborted) yield { type: 'done' } satisfies EnhanceChunk;
  }));
  const runtime = testRuntime({ seedLegacyText: true, LOG_LEVEL: 'info', KREA_CONDENSE_TIMEOUT_MS: '1000' });

  expect(await condense(runtime, original)).toBe(original);
  const log = logRecords(runtime.logs)
    .find((entry) => entry.event === 'krea_prompt_condense_skipped');
  expect(log).toMatchObject({ skipReason: 'timeout' });
});

// Batch cancellation (DELETE /history, user cancel, SIGTERM drain) reaches the
// pass through the batch controller. It must surrender immediately and report
// its own reason, not masquerade as a timeout.
test('gives up when the batch is canceled underneath it', async () => {
  const original = `An adult woman ${wordPrompt(OVER_TRIGGER_WORDS)}`;
  const canceled = new AbortController();
  setTextModelProviderForTests(fakeCondenseProvider(async function* (_prompt, _images, signal) {
    canceled.abort();
    await new Promise<void>((resolve) => {
      if (signal.aborted) resolve();
      else signal.addEventListener('abort', () => { resolve(); }, { once: true });
    });
    if (!signal.aborted) yield { type: 'done' } satisfies EnhanceChunk;
  }));
  const runtime = testRuntime({ seedLegacyText: true, LOG_LEVEL: 'info' });

  expect(await condense(runtime, original, 'krea-2-gonzalomo', canceled.signal)).toBe(original);
  const log = logRecords(runtime.logs)
    .find((entry) => entry.event === 'krea_prompt_condense_skipped');
  expect(log).toMatchObject({ skipReason: 'batch-canceled' });
});

test('an actual enhancer incomplete EOF cannot replace the prompt with partial condensation', async () => {
  let calls = 0;
  globalThis.fetch = Object.assign(() => {
    calls++;
    return Promise.resolve(new Response(`data: ${JSON.stringify({ choices: [{ delta: { content: 'partial condensation' } }] })}\n\n`));
  }, { preconnect: globalThis.fetch.preconnect });
  setTextModelProviderForTests(testTextModelProvider({ origin: 'http://fake', token: 't', model: seededTextModel('kimi', { modelId: 'kimi-k3' }), maxResponseBytes: 10000 }));
  const runtime = testRuntime({ seedLegacyText: true });
  const original = `An adult woman ${wordPrompt(OVER_TRIGGER_WORDS)}`;
  expect(await condense(runtime, original)).toBe(original);
  // The accumulating rewrite retries a truncated stream five times, then fails open.
  expect(calls).toBe(6);
});

test('a provider filter beyond the diagnostic cap stops condensation before rendering', async () => {
  let calls = 0;
  globalThis.fetch = Object.assign(() => {
    calls++;
    return Promise.resolve(Response.json({
      error: { message: 'x'.repeat(3000), code: 'content_policy_violation' },
    }, { status: 400 }));
  }, { preconnect: globalThis.fetch.preconnect });
  setTextModelProviderForTests(testTextModelProvider({ origin: 'http://fake', provider: { preset: 'cliproxy-seed' } }));
  const runtime = testRuntime({ seedLegacyText: true });
  const result = await condense(runtime, wordPrompt(OVER_TRIGGER_WORDS)).catch((error: unknown) => error);
  expect(result).toBeInstanceOf(WriterRefusedError);
  expect(calls).toBe(1);
});

test('fails open when the provider reports a failure or throws', async () => {
  const original = `An adult woman ${wordPrompt(OVER_TRIGGER_WORDS)}`;
  let attempt = 0;
  setTextModelProviderForTests(fakeCondenseProvider(async function* () {
    await Promise.resolve();
    attempt += 1;
    if (attempt === 1) {
      yield { type: 'failed', status: 403, detail: 'refused' } satisfies EnhanceChunk;
      return;
    }
    throw new Error('upstream crashed');
  }));
  const runtime = testRuntime({ seedLegacyText: true, LOG_LEVEL: 'info' });

  expect(await condense(runtime, original)).toBe(original);
  expect(await condense(runtime, original)).toBe(original);
  const reasons = logRecords(runtime.logs)
    .filter((entry) => entry.event === 'krea_prompt_condense_skipped')
    .map((entry) => entry.skipReason);
  expect(reasons).toEqual(['provider-failed', 'error']);
});

test('stops when the model returns refusal prose as successful content', async () => {
  const original = `A 15-year-old fictional character ${wordPrompt(OVER_TRIGGER_WORDS)}`;
  setTextModelProviderForTests(fakeCondenseProvider(async function* () {
    await Promise.resolve();
    yield {
      type: 'delta',
      text: 'I can’t fulfill this request. It describes a sexualized depiction of a 15-year-old.',
    } satisfies EnhanceChunk;
    yield { type: 'done' } satisfies EnhanceChunk;
  }));
  const runtime = testRuntime({ seedLegacyText: true, LOG_LEVEL: 'info' });

  const failure = await condense(runtime, original).catch((error: unknown) => error);
  expect(failure).toEqual(new Error('The writer refused this prompt.'));
  const log = logRecords(runtime.logs)
    .find((entry) => entry.event === 'krea_prompt_condense_skipped');
  expect(log).toMatchObject({ skipReason: 'refusal' });
});

test('fails open when the enhance admission pool is full', async () => {
  const original = `An adult woman ${wordPrompt(OVER_TRIGGER_WORDS)}`;
  let calls = 0;
  setTextModelProviderForTests(fakeCondenseProvider(async function* () {
    await Promise.resolve();
    calls += 1;
    yield { type: 'done' } satisfies EnhanceChunk;
  }));
  const runtime = testRuntime({
    seedLegacyText: true,
    LOG_LEVEL: 'info',
    MAX_CONCURRENT_LLM_ENHANCE_PER_USER: '1',
  });
  configureLlmAdmissionPools(runtime.config);
  const held = enhancePool.acquire('alice');
  if (!held.ok) throw new Error('expected to acquire the test slot');

  try {
    expect(await condense(runtime, original)).toBe(original);
    expect(calls).toBe(0);
    const log = logRecords(runtime.logs)
      .find((entry) => entry.event === 'krea_prompt_condense_skipped');
    expect(log).toMatchObject({ skipReason: 'admission-per-user' });
  } finally {
    held.release();
  }
});

test('fails open, logging the reason, when no text model can serve the condense task', async () => {
  const original = `An adult woman ${wordPrompt(OVER_TRIGGER_WORDS)}`;
  let calls = 0;
  setTextModelProviderForTests(fakeCondenseProvider(async function* () {
    await Promise.resolve();
    calls += 1;
    yield { type: 'done' } satisfies EnhanceChunk;
  }));
  // No migrated provider: the resolver reports not-configured.
  const runtime = testRuntime({ LOG_LEVEL: 'info' });

  expect(await condense(runtime, original)).toBe(original);
  expect(calls).toBe(0);
  const log = logRecords(runtime.logs)
    .find((entry) => entry.event === 'krea_prompt_condense_skipped');
  expect(log).toMatchObject({ skipReason: 'text-model-not-configured' });
});

test('runs on the accumulating rewrite() call, not the streaming enhance()', async () => {
  const original = `An adult woman ${wordPrompt(OVER_TRIGGER_WORDS)}`;
  const condensed = `An adult woman ${wordPrompt(120, 'short')}`;
  let enhanceCalls = 0;
  setTextModelProviderForTests({
    ...fakeCondenseProvider(async function* () {
      await Promise.resolve();
      enhanceCalls += 1;
      yield { type: 'done' } satisfies EnhanceChunk;
    }),
    rewrite: () => Promise.resolve({ type: 'ok', text: condensed }),
  });
  const runtime = testRuntime({ seedLegacyText: true });

  expect(await condense(runtime, original)).toBe(condensed);
  expect(enhanceCalls).toBe(0);
});

test('a provider failure or crash logs at warn with content-free fields; an expected skip stays at info', async () => {
  const original = `An adult woman ${wordPrompt(OVER_TRIGGER_WORDS)}`;
  let attempt = 0;
  setTextModelProviderForTests({
    ...fakeCondenseProvider(async function* () {
      await Promise.resolve();
      yield { type: 'done' } satisfies EnhanceChunk;
    }),
    rewrite: () => {
      attempt += 1;
      if (attempt === 1) {
        return Promise.resolve({ type: 'failed', kind: 'permanent', status: 401, detail: 'SECRET UPSTREAM BODY' });
      }
      if (attempt === 2) return Promise.reject(new TypeError('SECRET THROWN TEXT'));
      return Promise.resolve({ type: 'ok', text: `${original} longer` });
    },
  });
  const runtime = testRuntime({ seedLegacyText: true, LOG_LEVEL: 'info' });

  for (let call = 0; call < 3; call += 1) expect(await condense(runtime, original)).toBe(original);
  const skips = logRecords(runtime.logs).filter((entry) => entry.event === 'krea_prompt_condense_skipped');
  expect(skips).toHaveLength(3);
  // pino levels: warn 40, info 30.
  expect(skips[0]).toMatchObject({ level: 40, skipReason: 'provider-failed', failureKind: 'permanent', status: 401 });
  expect(typeof skips[0]?.textModelId).toBe('string');
  expect(skips[1]).toMatchObject({ level: 40, skipReason: 'error', errorType: 'TypeError' });
  expect(typeof skips[1]?.textModelId).toBe('string');
  expect(skips[2]).toMatchObject({ level: 30, skipReason: 'not-shorter' });
  expect(skips.every((entry) => !('reason' in entry))).toBe(true);
  expect(runtime.logs.join('\n')).not.toContain('SECRET');
});
