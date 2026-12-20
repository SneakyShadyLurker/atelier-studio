import { afterEach, beforeEach, expect, test } from 'bun:test';
import { setTextModelProviderForTests } from '../providers/text/registry';
import { jsonRequest, restoreFetch, testRuntime } from './helpers';
import * as queue from '../orchestrator/queue';
import { resetLlmAdmissionForTests } from '../orchestrator/llmAdmission';
import { resetUpstreamGateForTests } from '../orchestrator/upstreamGate';
import {
  type EnhanceChunk,
  type TestTextFeatureProvider,
} from '../providers/text/featureHelpers';
import { MOSS_PROMPT_EXPAND_BELOW_WORDS } from '../prompts/promptBudget';
import { localTilesInFlight } from '../orchestrator/concurrency';
import { stopQueuedPromptPreparation } from '../orchestrator/queuedPromptPreparation';
import { snapshotBatchDonePromises } from '../orchestrator/registry';

function wordPrompt(count: number, prefix = 'word'): string {
  return Array.from({ length: count }, (_, index) => `${prefix}${index + 1}`).join(' ');
}

function fakeExpandProvider(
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

function mossRuntime() {
  return testRuntime({
    seedLegacyText: true,
    availability: new Map([
      ['moss-base', { ok: true as const, checkedAt: 1_700_000_000_000 }],
    ]),
    LOCAL_MODELS_USERS: 'alice',
    LOG_LEVEL: 'info',
  });
}

async function waitForConditioning(
  runtime: ReturnType<typeof testRuntime>,
  batchId: string,
  expected: string,
): Promise<{ prompt: string; conditioning: string | null } | null> {
  const query = runtime.db.query<{ prompt: string; conditioning: string | null }, [string]>(
    "SELECT prompt, json_extract(moss_json, '$.conditioning') AS conditioning FROM batches WHERE id = ?",
  );
  for (let attempt = 0; attempt < 200; attempt += 1) {
    const row = query.get(batchId);
    if (row?.conditioning === expected) return row;
    await Bun.sleep(10);
  }
  return query.get(batchId);
}

beforeEach(() => {
  restoreFetch();
  queue.resetQueueForTests();
  resetLlmAdmissionForTests();
});

afterEach(async () => {
  await stopQueuedPromptPreparation();
  restoreFetch();
  setTextModelProviderForTests(null);
  resetLlmAdmissionForTests();
  resetUpstreamGateForTests();
});

test('the batch id comes back before expansion has even started', async () => {
  const original = `An adult woman ${wordPrompt(10)}`;
  const expanded = `An adult woman ${wordPrompt(120, 'detail')}`;
  let expandEntered!: () => void;
  const enteredExpand = new Promise<void>((resolve) => { expandEntered = resolve; });
  let releaseExpand!: () => void;
  const expandGate = new Promise<void>((resolve) => { releaseExpand = resolve; });

  setTextModelProviderForTests(fakeExpandProvider(async function* () {
    expandEntered();
    // Stands in for the 57-120s V4 Pro call. Nothing may depend on it
    // finishing before /api/generate answers.
    await expandGate;
    yield { type: 'delta', text: expanded } satisfies EnhanceChunk;
    yield { type: 'done' } satisfies EnhanceChunk;
  }));
  const runtime = mossRuntime();

  const res = await jsonRequest(runtime.app, '/api/generate', {
    prompt: original,
    modelId: 'moss-base',
    ratio: '1:1',
    count: 1,
  }, 'alice');

  // The whole point: this resolved while the expand call is still parked on
  // its gate. Before the move this await could not complete until the LLM did.
  expect(res.status).toBe(201);
  const payload = await res.json() as { batchId: string; status: string };
  expect(typeof payload.batchId).toBe('string');
  expect(payload.status).toBe('queued');
  expect(localTilesInFlight()).toBe(0);

  await enteredExpand;
  // The row still carries the prompt as submitted — the batch is persisted
  // from the client's text, and the expanded form lands later.
  const beforeRow = runtime.db.query<{ prompt: string }, [string]>(
    'SELECT prompt FROM batches WHERE id = ?',
  ).get(payload.batchId);
  expect(beforeRow?.prompt).toBe(original);

  releaseExpand();
  expect(await waitForConditioning(runtime, payload.batchId, expanded))
    .toEqual({ prompt: original, conditioning: expanded });
});

for (const failOpen of [false, true]) {
  test(`${failOpen ? 'fail-open' : 'successful'} queued preparation is attempted exactly once`, async () => {
    const original = wordPrompt(10);
    const candidate = wordPrompt(300, 'detail');
    let calls = 0;
    setTextModelProviderForTests(fakeExpandProvider(async function* () {
      await Promise.resolve();
      calls += 1;
      if (!failOpen) yield { type: 'delta', text: candidate };
      yield { type: 'done' };
    }));
    const runtime = mossRuntime();
    const response = await jsonRequest(runtime.app, '/api/generate', {
      prompt: original, modelId: 'moss-base', ratio: '1:1', count: 1,
    }, 'alice');
    expect(response.status).toBe(201);
    const { batchId } = await response.json() as { batchId: string };
    const events = await runtime.fetch(`/api/batches/${batchId}/events`, { headers: { 'Remote-User': 'alice' } });
    expect(await events.text()).toContain('event: done');
    expect(calls).toBe(1);
    expect(runtime.db.query("SELECT prompt, json_extract(moss_json, '$.conditioning') AS conditioning FROM batches WHERE id = ?").get(batchId))
      .toEqual({ prompt: original, conditioning: failOpen ? original : candidate });
  });
}

for (const lastTile of [false, true]) {
  test(`deleting the ${lastTile ? 'last tile' : 'batch'} aborts queued expansion before it can persist or reserve the GPU`, async () => {
    let entered: () => void = () => undefined;
    const started = new Promise<void>((resolve) => { entered = resolve; });
    let finish: () => void = () => undefined;
    const gate = new Promise<void>((resolve) => { finish = resolve; });
    let signal: AbortSignal | undefined;
    setTextModelProviderForTests(fakeExpandProvider(async function* (_prompt, _images, activeSignal) {
      signal = activeSignal;
      entered();
      await gate;
      yield { type: 'delta', text: 'a shorter adult portrait' };
      yield { type: 'done' };
    }));
    const runtime = mossRuntime();
    const response = await jsonRequest(runtime.app, '/api/generate', {
      prompt: wordPrompt(10), modelId: 'moss-base', ratio: '1:1', count: 1,
    }, 'alice');
    const payload = await response.json() as { batchId: string; tiles: { tileId: string }[] };
    await started;
    const done = snapshotBatchDonePromises();
    try {
      const suffix = lastTile ? `/${payload.tiles[0]?.tileId}` : '';
      const canceled = await runtime.fetch(`/api/history/${payload.batchId}${suffix}`, {
        method: 'DELETE', headers: { 'Remote-User': 'alice' },
      });
      expect(canceled.status).toBe(204);
      await Bun.sleep(0);
      expect(signal?.aborted).toBe(true);
    } finally { finish(); await Promise.all(done); }
    expect(runtime.db.query('SELECT id FROM batches WHERE id = ?').get(payload.batchId)).toBeNull();
    expect(queue.__queueTest.lengthOf('local')).toBe(0);
    expect(localTilesInFlight()).toBe(0);
  });
}

test('a prompt at the expansion threshold is never rewritten by the worker', async () => {
  const original = wordPrompt(MOSS_PROMPT_EXPAND_BELOW_WORDS);
  let calls = 0;
  setTextModelProviderForTests(fakeExpandProvider(async function* () {
    await Promise.resolve();
    calls += 1;
    yield { type: 'done' } satisfies EnhanceChunk;
  }));
  const runtime = mossRuntime();

  const res = await jsonRequest(runtime.app, '/api/generate', {
    prompt: original,
    modelId: 'moss-base',
    ratio: '1:1',
    count: 1,
  }, 'alice');
  expect(res.status).toBe(201);
  const payload = await res.json() as { batchId: string };

  await Bun.sleep(50);
  const row = runtime.db.query<{ prompt: string }, [string]>(
    'SELECT prompt FROM batches WHERE id = ?',
  ).get(payload.batchId);
  expect(row?.prompt).toBe(original);
  expect(calls).toBe(0);
});
