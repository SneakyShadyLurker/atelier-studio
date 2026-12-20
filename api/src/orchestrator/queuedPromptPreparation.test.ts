import { afterEach, beforeEach, expect, spyOn, test } from 'bun:test';
import sharp from 'sharp';
import { H3_IMAGE_EDIT_ENHANCE_SYSTEM_PROMPT } from '../prompts/enhanceSystemPrompt';
import { storeUpload } from '../storage/uploadStore';
import * as storage from '../storage/crypto';
import * as files from '../storage/files';
import { setTextModelProviderForTests } from '../providers/text/registry';
import { jsonRequest, openBatchEvents, parseSse, submitGenerate, testRuntime } from '../test/helpers';
import { createMockProvider } from '../providers/mock';
import { type IdeogramPlan, IdeogramSceneSchema, MossPreviewSchema } from '@atelier/shared';
import { findModel } from '../providers/registry';
import { type TestTextFeatureProvider } from '../providers/text/featureHelpers';
import { configureQueuedPromptPreparation, prepareQueuedPrompts, stopQueuedPromptPreparation } from './queuedPromptPreparation';
import * as queue from './queue';
import { getBatchForUser, resetRegistryForTests, snapshotBatchControllers, snapshotBatchDonePromises } from './registry';
import { configureLlmAdmissionPools, enhancePool, resetLlmAdmissionForTests } from './llmAdmission';
import { acquireLocalTiles, localTilesInFlight, releaseLocalTiles, resetConcurrencyForTests } from './concurrency';
import { tryDequeueNext } from './dequeue';

const original = 'an adult portrait';
const candidate = Array.from({ length: 120 }, (_, i) => `word${i}`).join(' ');
const shortH3 = 'an adult woman reading by a window';
const expandedH3 = `A candid photograph of an adult woman ${Array.from({ length: 140 }, (_, i) => `detail${i}`).join(' ')}`;
let reply = candidate;
const gates: (() => void)[] = [];
const signals: AbortSignal[] = [];
const seen: { imageWidths: (number | undefined)[]; systemPrompt: string | undefined }[] = [];
let calls = 0;

function heldProvider(): TestTextFeatureProvider {
  return {
    async *enhance(_prompt, images, signal, systemPrompt) {
      calls += 1;
      signals.push(signal);
      seen.push({
        imageWidths: await Promise.all(images.map(async (image) => (await sharp(image.bytes).metadata()).width)),
        systemPrompt,
      });
      await new Promise<void>((resolve) => { gates.push(resolve); });
      // Deliberately ignores cancellation: the preparer must reject late work.
      yield { type: 'delta', text: reply };
      yield { type: 'done' };
    },
    draftList: () => Promise.resolve({ type: 'failed', status: null, detail: 'unused' }),
    draftTemplate: () => Promise.resolve({ type: 'failed', status: null, detail: 'unused' }),
    inferDimensions: () => Promise.resolve({ type: 'ok', ops: [] }),
    inferDimensionsSingleAttempt: () => Promise.resolve({ type: 'ok', ops: [] }),
    rescueDimension: () => Promise.resolve({ type: 'failed', kind: 'permanent', status: null, detail: 'unused' }),
  };
}

function setup(overrides: Record<string, unknown> = {}) {
  const configured = testRuntime({ seedLegacyText: true, LOCAL_MODELS_USERS: 'alice', LOG_LEVEL: 'info', ...overrides });
  let kicks = 0;
  configureQueuedPromptPreparation({ ...configured, kickLocalQueue: () => { kicks += 1; } });
  return { ...configured, kicks: () => kicks };
}

function seed(runtime: ReturnType<typeof setup>, id: string, prompt = original, modelId = 'moss-base', userId = 'alice'): void {
  runtime.db.run('INSERT OR IGNORE INTO users (id, created_at) VALUES (?, 1)', [userId]);
  runtime.db.run(`INSERT INTO batches (id,user_id,prompt,model_id,model_label,ratio,created_at,status,pool)
    VALUES (?,?,?,?,'MOSS','1:1',1,'queued','local')`, [id, userId, prompt, modelId]);
  runtime.db.run(`INSERT INTO tiles (id,batch_id,user_id,tile_index,seed,status)
    VALUES (?,?,?,0,1,'loading')`, [`tile-${id}`, id, userId]);
  queue.enqueue('local', { batchId: id, userId, modelId, count: 1, queuedAt: 1, ...(prompt === '' ? { requiresFill: true } : {}) });
}

async function until(check: () => boolean): Promise<void> {
  const deadline = performance.now() + 2000;
  while (!check()) {
    if (performance.now() > deadline) throw new Error('preparation did not progress');
    await Bun.sleep(1);
  }
}

beforeEach(() => {
  queue.resetQueueForTests();
  resetRegistryForTests();
  resetLlmAdmissionForTests();
  resetConcurrencyForTests();
  calls = 0; gates.length = 0; signals.length = 0; seen.length = 0; reply = candidate;
  setTextModelProviderForTests(heldProvider());
});

afterEach(async () => {
  const stopped = stopQueuedPromptPreparation();
  for (const release of gates) release();
  await stopped;
  setTextModelProviderForTests(null);
  resetLlmAdmissionForTests();
  resetRegistryForTests();
  queue.resetQueueForTests();
});

const fillConfig = {
  seedLegacyText: true, LOCAL_MODELS_USERS: 'alice,bob', PROMPT_LIBRARY_USERS: 'alice,bob', IDEOGRAM_AUTO_CAPTION: 'false',
};
const fillRequest = {
  prompt: '', modelId: 'ideogram-4-6', ratio: '1:1', count: 1, idempotencyKey: 'press',
  aiFill: { staticSegments: ['a ', '!'], instructions: ['private instruction'.repeat(400)] },
};

function mockRendering(runtime: ReturnType<typeof testRuntime>, modelId = fillRequest.modelId) {
  const model = findModel(modelId, runtime.config);
  if (!model) throw new Error('missing local model');
  const provider = createMockProvider({ slowDelayMs: 1, tileDelays: undefined });
  const render = spyOn(provider, 'generate');
  const binding = spyOn(model, 'bind').mockReturnValue(provider);
  return { render, restore: () => { binding.mockRestore(); render.mockRestore(); } };
}

const ideogramPlan: IdeogramPlan = {
  background: 'Workshop.', aesthetics: 'Documentary.', lighting: 'Daylight.', medium: 'photograph', treatment: 'Eye level.',
  scene: { version: 1, canvas: 'single', summary: 'Two musicians.',
    subjects: [{ id: 'a', description: 'Violinist in grey.' }, { id: 'b', description: 'Pianist in blue.' }],
    items: [
      { label: 'character', subjectId: 'a', caption: 'Seated.', bbox: [40,110,440,990] },
      { label: 'character', subjectId: 'b', caption: 'Standing.', bbox: [450,45,970,980] },
    ],
  },
};

test('Ideogram repairs one incomplete plan, validates edits and keeps original text on replay and in history', async () => {
  const runtime = testRuntime({ seedLegacyText: true, LOCAL_MODELS_USERS: 'alice' });
  const modelId = 'ideogram-4-6';
  const mock = mockRendering(runtime);
  const prompt = 'Two musicians in a workshop.';
  const body = { prompt, modelId, ratio: '16:9', options: { mode: 'layout', boxes: true, profile: 'documentary' } };
  reply = JSON.stringify(ideogramPlan).replace('"bbox":[40,110,440,990]', '"bbox":[]');
  try {
    expect((await jsonRequest(runtime.app, '/api/ideogram/preview', body, 'bob')).status).toBe(400);
    const pending = jsonRequest(runtime.app, '/api/ideogram/preview', body, 'alice', 'text/event-stream');
    await until(() => gates.length === 1);
    gates[0]?.();
    await until(() => gates.length === 2);
    expect(seen[1]?.systemPrompt).toContain('Only character items have subjectId');
    reply = JSON.stringify(ideogramPlan);
    gates[1]?.();
    const events = await parseSse(await pending);
    const scene = IdeogramSceneSchema.parse(events[0]?.data);
    if (!scene.plan?.scene.items[0]) throw new Error('Missing plan');
    expect(scene.conditioning).toContain('[110,40,990,440]');
    scene.plan.scene.items[0].caption = 'Holding a bow.';
    const request = { prompt, modelId, ratio: '16:9', count: 1, idempotencyKey: 'repeat', ideogram: { ...body.options, plan: scene.plan } };
    const { batchId } = await submitGenerate(runtime.app, request, 'alice');
    await until(() => localTilesInFlight() === 0 && mock.render.mock.calls.length === 1);
    expect(mock.render.mock.calls[0]?.[0].prompt).toContain('Holding a bow.');
    expect((await submitGenerate(runtime.app, request, 'alice')).batchId).toBe(batchId);
    expect(calls).toBe(2);
    const history = await (await runtime.fetch('/api/history', { headers: { 'Remote-User': 'alice' } })).text();
    expect(history).toContain(prompt);
    expect(history).toContain('Holding a bow.');
    expect(await (await runtime.fetch('/api/history', { headers: { 'Remote-User': 'bob' } })).text()).not.toContain('Holding a bow.');
  } finally { mock.restore(); }
});

test('Ideogram preview binds roles to ordered, owned pictures and replays composition without a second writer', async () => {
  const runtime = testRuntime({ seedLegacyText: true, LOCAL_MODELS_USERS: 'alice,bob' });
  const mock = mockRendering(runtime);
  const refImageIds = [];
  runtime.db.run('INSERT OR IGNORE INTO users (id, created_at) VALUES (?, 1)', ['alice']);
  for (const width of [53, 47]) {
    const { data } = await sharp({ create: { width, height: 32, channels: 3, background: '#336699' } }).png().toUint8Array();
    const upload = await storeUpload({ db: runtime.db, dataDir: runtime.config.DATA_DIR,
      logger: runtime.logger, userId: 'alice', bytes: data, signal: new AbortController().signal });
    refImageIds.push(upload.id);
  }
  const options = { mode: 'auto', roles: ['identity', 'clothing'], referenceMode: 'compose' };
  const body = { prompt: 'A new photograph.', modelId: 'ideogram-4-6', ratio: '4:5', refImageIds };
  try {
    const preview = (user: string) => jsonRequest(runtime.app, '/api/ideogram/preview', { ...body, options }, user, 'text/event-stream');
    expect((await preview('bob')).status).toBe(400);
    expect(calls).toBe(0);
    const pending = preview('alice');
    await until(() => gates.length === 1);
    expect(seen[0]?.imageWidths).toEqual([53, 47]);
    expect(seen[0]?.systemPrompt).toContain('Use image 2 for clothing.');
    reply = JSON.stringify({ instruction_caption: { high_level_instruction: 'Dress the woman from image 1 in the jacket from image 2.' } });
    gates[0]?.();
    const events = await parseSse(await pending);
    const scene = IdeogramSceneSchema.parse(events[0]?.data);
    expect(scene.conditioning).toContain('jacket from image 2');
    await submitGenerate(runtime.app, { ...body, count: 1, idempotencyKey: 'compose', ideogram: { ...options, caption: scene.conditioning } }, 'alice');
    await until(() => localTilesInFlight() === 0 && mock.render.mock.calls.length === 1);
    expect(mock.render.mock.calls[0]?.[0]).toMatchObject({ composeReferences: true, prompt: scene.conditioning });
    expect(calls).toBe(1);
  } finally { mock.restore(); }
});

test('a skipped writer never turns normalization of a pasted caption into a successful Enhance', async () => {
  const { app } = setup();
  const prompt = JSON.stringify({ compositional_deconstruction: { background: 'Sky', elements: [{ desc: 'A cat', type: 'obj' }] } }, null, 2);
  const body = { prompt, modelId: 'ideogram-4-6', ratio: '4:5', options: { mode: 'auto', profile: 'film' } };
  reply = '';
  for (const enhance of [false, true]) {
    const n = gates.length;
    const pending = jsonRequest(app, '/api/ideogram/preview', { ...body, enhance }, 'alice', 'text/event-stream');
    await until(() => gates.length === n + 1);
    gates[n]?.();
    const events = await parseSse(await pending);
    if (enhance) expect(events).toEqual([{ event: 'error', data: { message: "Couldn't enhance the prompt. Nothing was generated." } }]);
    else {
      const scene = IdeogramSceneSchema.parse(events[0]?.data);
      expect(scene.conditioning).toBe(prompt);
      expect(scene.fallback).toContain('original prompt');
    }
  }
});

test('Ideogram Enhance rejects busy admission before the stream, keeps one slot through repair and releases it on quota', async () => {
  const { app } = setup({ MAX_CONCURRENT_LLM_ENHANCE_PER_USER: '1' });
  const body = { prompt: 'Two musicians.', modelId: 'ideogram-4-6', ratio: '4:5', enhance: true, options: { mode: 'auto' } };
  const send = () => jsonRequest(app, '/api/ideogram/preview', body, 'alice', 'text/event-stream');
  reply = '{}';
  const pending = send();
  await until(() => gates.length === 1);
  gates[0]?.();
  await until(() => gates.length === 2);
  const busy = await send();
  expect(busy.status).toBe(429);
  expect(await busy.json()).toMatchObject({ code: 'QUEUE_FULL' });
  expect(calls).toBe(2);
  reply = JSON.stringify(ideogramPlan);
  gates[1]?.();
  expect((await parseSse(await pending))[0]?.event).toBe('done');
  setTextModelProviderForTests({ ...heldProvider(), async *enhance() {
    await Promise.resolve();
    yield { type: 'failed', kind: 'quota', status: 429, detail: 'private upstream detail', retryAfterSeconds: 60 };
  } });
  expect(await parseSse(await send())).toEqual([{ event: 'error', data: {
    code: 'quota-exhausted', message: 'Codex quota exhausted', retryAfterSeconds: 60,
  } }]);
  const slot = enhancePool.acquire('alice');
  expect(slot.ok).toBe(true);
  if (slot.ok) slot.release();
});

test('Ideogram Enhance adds rendering detail without replacing approved edits or geometry', async () => {
  const runtime = setup();
  const body = {
    prompt: 'Two musicians.', modelId: 'ideogram-4-6', ratio: '16:9', enhance: true,
    options: { mode: 'layout', boxes: true, plan: ideogramPlan },
  };
  reply = JSON.stringify({ lighting: 'Soft reflected light.', treatment: 'Broad focus.', scene: { items: [] } });
  const pending = jsonRequest(runtime.app, '/api/ideogram/preview', body, 'alice', 'text/event-stream');
  await until(() => gates.length === 1);
  gates[0]?.();
  const events = await parseSse(await pending);
  const scene = IdeogramSceneSchema.parse(events[0]?.data);
  expect(scene.plan?.scene).toEqual(ideogramPlan.scene);
  expect(scene.plan?.lighting).toBe('Daylight. Soft reflected light.');
  expect(scene.conditioning).toContain('Eye level. Broad focus.');
  expect(scene.conditioning).toContain('[110,40,990,440]');
});

test('Ideogram invalid plans fall back once after bounded repair and cancellation never starts another writer', async () => {
  const runtime = setup();
  const model = 'ideogram-4-6';
  const prompt = 'Two musicians.';
  reply = '{"scene":{}}';
  seed(runtime, 'repair', prompt, model);
  prepareQueuedPrompts(runtime.db);
  await until(() => gates.length === 1);
  gates[0]?.();
  await until(() => gates.length === 2);
  gates[1]?.();
  await until(() => runtime.kicks() > 0);
  expect(calls).toBe(2);
  expect(runtime.db.query("SELECT prompt, json_extract(ideogram_json,'$.conditioning') AS caption FROM batches WHERE id='repair'").get())
    .toEqual({ prompt, caption: prompt });
  seed(runtime, 'cancel', prompt, model);
  prepareQueuedPrompts(runtime.db);
  await until(() => gates.length === 3);
  const stopped = stopQueuedPromptPreparation();
  gates[2]?.();
  await stopped;
  expect(calls).toBe(3);
  expect(signals[2]?.aborted).toBe(true);
});

test('two active MOSS previews leave JSON admission available for the same user', async () => {
  const { app } = testRuntime({ ...fillConfig, MAX_CONCURRENT_LLM_ENHANCE_PER_USER: '2' });
  const body = { prompt: 'A musician', modelId: 'moss-base', ratio: '1:1', mode: 'enhance' };
  const preview = () => jsonRequest(app, '/api/moss/preview', body, 'alice', 'text/event-stream');
  const responses = await Promise.all([preview(), preview()]);
  try {
    await until(() => gates.length === 2);
    expect((await jsonRequest(app, '/api/collections', { name: 'Audition' }, 'alice')).status).toBe(201);
  } finally {
    for (const release of gates) release();
  }
  for (const response of responses) expect((await parseSse(response))[0]?.event).toBe('done');
});

test('MOSS preview and edited plan preserve original wording through submission, replay and owner history', async () => {
  const runtime = testRuntime({ ...fillConfig, LOCAL_MODELS_USERS: 'alice' });
  const modelId = 'moss-base';
  const mock = mockRendering(runtime, modelId);
  const prompt = 'Two women. On the left is Ada in red. On the right is Bea in blue.';
  const body = { prompt, modelId, ratio: '1:1', mode: 'diptych' };
  reply = JSON.stringify({ arrangement: 'front-back', panels: 2, contact: false, regions: [
    {label:'character',ids:[2]}, {label:'character',ids:[3]},
  ] });
  try {
    expect((await jsonRequest(runtime.app, '/api/moss/preview', body, 'bob')).status).toBe(400);
    const preview = jsonRequest(runtime.app, '/api/moss/preview', body, 'alice', 'text/event-stream');
    await until(() => calls === 1);
    gates[0]?.();
    const events = await parseSse(await preview);
    expect(events.map((event) => event.event)).toEqual(['done']);
    const result = MossPreviewSchema.parse(events[0]?.data);
    if (!result.plan?.items[0]) throw new Error('missing MOSS plan');
    expect(result.plan.items.length).toBe(4);
    result.plan.items[0].caption = 'Edited front view.';
    const request = { prompt, modelId, ratio: '1:1', count: 1, idempotencyKey: 'same-roll', moss: { mode: 'diptych', plan: result.plan } };
    const { batchId } = await submitGenerate(runtime.app, request, 'alice');
    await until(() => localTilesInFlight() === 0 && mock.render.mock.calls.length === 1);
    expect(mock.render.mock.calls[0]?.[0].mossConditioning).toContain('Edited front view.');
    expect((await submitGenerate(runtime.app, request, 'alice')).batchId).toBe(batchId);
    expect(calls).toBe(1);
    const readHistory = async (user: string) => (await runtime.fetch('/api/history', { headers: { 'Remote-User': user } })).text();
    const history = await readHistory('alice');
    expect(history).toContain(prompt);
    expect(history).toContain('Edited front view.');
    expect(await readHistory('bob')).not.toContain('Edited front view.');
  } finally { mock.restore(); }
});

test('MOSS still renders edited boxes if the prepared conditioning could not be saved', async () => {
  const runtime = testRuntime(fillConfig);
  const modelId = 'moss-base';
  const mock = mockRendering(runtime, modelId);
  const plan = {
    version: 1, canvas: 'single', summary: 'A garden.', subjects: [],
    items: [{ label: 'object', caption: 'Edited blue bench.', bbox: [100, 200, 400, 600] }],
  };
  try {
    runtime.db.run(`CREATE TRIGGER skip_preparation BEFORE UPDATE OF moss_json ON batches
      WHEN json_extract(NEW.moss_json, '$.conditioning') IS NOT NULL
      BEGIN SELECT RAISE(ABORT, 'preparation write failed'); END`);
    const { batchId } = await submitGenerate(runtime.app, {
      prompt: 'A garden.', modelId, ratio: '1:1', count: 1, moss: { mode: 'layout', plan },
    }, 'alice');
    await until(() => localTilesInFlight() === 0 && mock.render.mock.calls.length === 1);
    expect(runtime.db.query("SELECT json_extract(moss_json, '$.conditioning') AS saved FROM batches WHERE id = ?").get(batchId))
      .toEqual({ saved: null });
    const conditioning = mock.render.mock.calls[0]?.[0].mossConditioning;
    expect(conditioning).toContain('Edited blue bench.');
    expect(conditioning).toContain('"bbox_coord_space":"abs_centralized"');
    expect(calls).toBe(0);
  } finally { mock.restore(); }
});

test('a disconnected client can recover an accepted fill from history and only the filled prompt renders', async () => {
  const runtime = testRuntime(fillConfig);
  const mock = mockRendering(runtime);
  const gate = Promise.withResolvers<undefined>();
  let fills = 0;
  setTextModelProviderForTests({
    ...heldProvider(),
    aiFill: async () => { fills++; await gate.promise; return { type: 'ok', text: 'fox' }; },
  });
  try {
    const { batchId } = await submitGenerate(runtime.app, fillRequest, 'alice');
    await until(() => fills === 1);
    const stream = await openBatchEvents(runtime.app, batchId, 'alice');
    await stream.body?.cancel();
    expect((await submitGenerate(runtime.app, fillRequest, 'alice')).batchId).toBe(batchId);
    expect(localTilesInFlight()).toBe(0);
    const history = await runtime.fetch('/api/history', { headers: { 'Remote-User': 'alice' } });
    const body = await history.text();
    expect(body).toContain(batchId);
    expect(body).not.toContain('private instruction');
    expect(runtime.db.query('SELECT prompt, status, queued_ai_fill FROM batches WHERE id=?').get(batchId))
      .toEqual({ prompt: '', status: 'queued', queued_ai_fill: JSON.stringify(fillRequest.aiFill) });
    const replay = { ...fillRequest, aiFill: undefined, retryAiFillBatchId: batchId, idempotencyKey: 'retry' };
    expect((await jsonRequest(runtime.app, '/api/generate', replay, 'bob')).status).toBe(404);
    const connected = await openBatchEvents(runtime.app, batchId, 'alice');
    gate.resolve(undefined);
    const live = await parseSse(connected);
    expect(live.find((frame) => frame.event === 'queue')?.data).toMatchObject({ status: 'running', prompt: 'a fox!' });
    const snapshot = await parseSse(await openBatchEvents(runtime.app, batchId, 'alice'));
    expect(snapshot[0]?.data).toMatchObject({ prompt: 'a fox!' });
    expect(JSON.stringify([...live, ...snapshot])).not.toContain('private instruction');
    await until(() => localTilesInFlight() === 0 && mock.render.mock.calls.length === 1);
    expect(mock.render.mock.calls[0]?.[0].prompt).toBe('a fox!');
    expect(runtime.db.query('SELECT prompt, status, queued_ai_fill FROM batches WHERE id=?').get(batchId))
      .toEqual({ prompt: 'a fox!', status: 'done', queued_ai_fill: null });
    await submitGenerate(runtime.app, replay, 'alice');
    await until(() => localTilesInFlight() === 0 && mock.render.mock.calls.length === 2);
    expect(mock.render.mock.calls[1]?.[0].prompt).toBe('a fox!');
    expect(fills).toBe(1);
    expect(runtime.logs.join('')).not.toContain('private instruction');
  } finally { gate.resolve(undefined); mock.restore(); }
});

test('exhausted AI Fill retries settle the batch and stream before GPU admission and permit owner retry', async () => {
  const runtime = testRuntime(fillConfig);
  const mock = mockRendering(runtime);
  let fills = 0;
  setTextModelProviderForTests({
    ...heldProvider(),
    aiFill: () => Promise.resolve({ type: 'ok', text: ++fills <= 2 ? '' : 'owl' }),
  });
  try {
    const { batchId } = await submitGenerate(runtime.app, fillRequest, 'alice');
    const events = await parseSse(await openBatchEvents(runtime.app, batchId, 'alice'));
    expect(events.at(-1)?.event).toBe('done');
    expect(JSON.stringify(events)).not.toContain('private instruction');
    expect(runtime.db.query('SELECT status FROM tiles WHERE batch_id=?').get(batchId)).toEqual({ status: 'failed' });
    expect(mock.render).not.toHaveBeenCalled();
    expect(fills).toBe(2);
    const replay = { ...fillRequest, aiFill: undefined, retryAiFillBatchId: batchId, idempotencyKey: 'retry' };
    await submitGenerate(runtime.app, replay, 'alice');
    await until(() => localTilesInFlight() === 0 && mock.render.mock.calls.length === 1);
    expect(mock.render.mock.calls[0]?.[0].prompt).toBe('a owl!');
    expect(fills).toBe(3);
  } finally { mock.restore(); }
});

test('deleting a batch aborts its fill and a late provider result cannot start a render', async () => {
  const runtime = testRuntime(fillConfig);
  const mock = mockRendering(runtime);
  const gate = Promise.withResolvers<undefined>();
  setTextModelProviderForTests({
    ...heldProvider(),
    aiFill: async (_input, signal) => {
      signals.push(signal);
      await gate.promise;
      return { type: 'ok', text: 'late result' };
    },
  });
  try {
    const { batchId } = await submitGenerate(runtime.app, fillRequest, 'alice');
    await until(() => signals.length === 1);
    const done = snapshotBatchDonePromises();
    const response = await runtime.fetch(`/api/history/${batchId}`, { method: 'DELETE', headers: { 'Remote-User': 'alice' } });
    expect(response.status).toBe(204);
    expect(signals[0]?.aborted).toBe(true);
    gate.resolve(undefined);
    await Promise.all(done);
    expect(runtime.db.query('SELECT id FROM batches WHERE id=?').get(batchId)).toBeNull();
    expect(queue.entries('local')).toHaveLength(0);
    expect(mock.render).not.toHaveBeenCalled();
  } finally { gate.resolve(undefined); mock.restore(); }
});

function seedFill(runtime: ReturnType<typeof setup>, id: string, user: string): void {
  seed(runtime, id, '', fillRequest.modelId, user);
  runtime.db.run('UPDATE batches SET queued_ai_fill=? WHERE id=?', [JSON.stringify(fillRequest.aiFill), id]);
}

test('a read failure keeps all required fills blocked and retries without another queue change', async () => {
  const runtime = setup(fillConfig);
  seedFill(runtime, 'held', 'alice');
  seedFill(runtime, 'other', 'bob');
  setTextModelProviderForTests({ ...heldProvider(), aiFill: () => Promise.resolve({ type: 'ok', text: 'fox' }) });
  queue.rebuildFromDb(runtime.db);
  const query = spyOn(runtime.db, 'query').mockImplementationOnce(() => { throw new Error('injected read failure'); });
  try {
    prepareQueuedPrompts(runtime.db);
    expect(queue.entries('local').map((entry) => entry.promptPreparation)).toEqual(['pending', 'pending']);
    expect(queue.peekNext('local')).toBeUndefined();
  } finally { query.mockRestore(); }
  await until(() => queue.entries('local').every((entry) => entry.promptPreparation === 'ready'));
  expect(runtime.db.query("SELECT COUNT(*) AS n FROM batches WHERE prompt = 'a fox!'").get()).toEqual({ n: 2 });
});

test('preparation rotates across waiting users before admitting another job from a burst', async () => {
  const runtime = setup({ ...fillConfig, LOCAL_MODELS_USERS: 'alice,bob,cat', PROMPT_LIBRARY_USERS: 'alice,bob,cat' });
  setTextModelProviderForTests({
    ...heldProvider(),
    aiFill: async () => {
      await new Promise<void>((resolve) => { gates.push(resolve); });
      return { type: 'ok', text: 'fox' };
    },
  });
  for (const id of ['one', 'two', 'three']) seedFill(runtime, id, 'alice');
  seedFill(runtime, 'four', 'bob');
  seedFill(runtime, 'five', 'cat');
  prepareQueuedPrompts(runtime.db);
  await until(() => gates.length === 2);
  expect(getBatchForUser('one', 'alice')).toBeDefined();
  expect(getBatchForUser('four', 'bob')).toBeDefined();
  gates[0]?.();
  await until(() => gates.length === 3);
  expect(getBatchForUser('five', 'cat')).toBeDefined();
  expect(getBatchForUser('two', 'alice')).toBeUndefined();
});

test('blocked user admission leaves both preparers free for other users', async () => {
  const runtime = setup({ ...fillConfig, MAX_CONCURRENT_LLM_ENHANCE_PER_USER: '1' });
  configureLlmAdmissionPools(runtime.config);
  const slot = enhancePool.acquire('alice');
  if (!slot.ok) throw new Error('expected enhance slot');
  try {
    seedFill(runtime, 'one', 'alice');
    seedFill(runtime, 'two', 'alice');
    seed(runtime, 'other', original, 'moss-base', 'bob');
    prepareQueuedPrompts(runtime.db);
    await until(() => gates.length === 1);
    expect(snapshotBatchControllers()).toHaveLength(1);
    expect(getBatchForUser('other', 'bob')).toBeDefined();
  } finally { slot.release(); }
});

test('a rebuilt fill waits for admission and commits before captioning without refilling on restart', async () => {
  const runtime = setup({ ...fillConfig, MAX_CONCURRENT_LLM_ENHANCE_PER_USER: '1', IDEOGRAM_AUTO_CAPTION: 'true' });
  configureLlmAdmissionPools(runtime.config);
  const slot = enhancePool.acquire('alice');
  if (!slot.ok) throw new Error('expected enhance slot');
  let fills = 0;
  setTextModelProviderForTests({
    ...heldProvider(),
    aiFill: () => { fills++; return Promise.resolve({ type: 'ok', text: 'fox' }); },
  });
  seed(runtime, 'held', '', fillRequest.modelId);
  runtime.db.run('UPDATE batches SET queued_ai_fill=? WHERE id=?', [JSON.stringify(fillRequest.aiFill), 'held']);
  queue.rebuildFromDb(runtime.db);
  try {
    prepareQueuedPrompts(runtime.db);
    await Bun.sleep(5);
    expect(queue.entries('local')[0]?.promptPreparation).toBe('pending');
    expect(fills).toBe(0);
    expect(localTilesInFlight()).toBe(0);
  } finally { slot.release(); }
  await until(() => gates.length === 1);
  expect(runtime.db.query('SELECT prompt, queued_ai_fill FROM batches WHERE id=?').get('held'))
    .toEqual({ prompt: 'a fox!', queued_ai_fill: null });
  const stopped = stopQueuedPromptPreparation();
  gates[0]?.();
  await stopped;
  queue.rebuildFromDb(runtime.db);
  configureQueuedPromptPreparation({ ...runtime, kickLocalQueue: () => undefined });
  prepareQueuedPrompts(runtime.db);
  await until(() => gates.length === 2);
  gates[1]?.();
  await until(() => queue.entries('local')[0]?.promptPreparation === 'ready');
  expect(fills).toBe(1);
});

test('a refused optional rewrite remains blocked across rescans until settlement', async () => {
  const runtime = setup();
  reply = 'I cannot help with this request.';
  seed(runtime, 'refused');
  prepareQueuedPrompts(runtime.db);
  await until(() => gates.length === 1);
  gates[0]?.();
  await until(() => queue.entries('local')[0]?.promptPreparation === 'refused');
  prepareQueuedPrompts(runtime.db);
  expect(queue.peekNext('local')).toBeUndefined();
  expect(calls).toBe(1);
  expect(localTilesInFlight()).toBe(0);
});

test('preparation caps work at two and blocks same-user ready tails while other users progress', async () => {
  const runtime = setup({ LOCAL_MODELS_USERS: 'alice,bob' });
  for (const id of ['one', 'two', 'three']) seed(runtime, id);
  seed(runtime, 'ready', candidate);
  seed(runtime, 'other', candidate, 'moss-base', 'bob');
  expect(prepareQueuedPrompts(runtime.db)).toBe(true);
  await until(() => calls === 2);
  expect(localTilesInFlight()).toBe(0);
  expect(queue.entries('local').filter((entry) => entry.promptPreparation === 'pending')).toHaveLength(3);
  expect(queue.peekNext('local')?.batchId).toBe('other');
  expect(queue.positionOf('local', 'other')).toBe(0);
  expect(queue.positionOf('local', 'one')).toBe(1);
  expect(queue.positionOf('local', 'ready')).toBe(4);
  expect(snapshotBatchControllers()).toHaveLength(2);
  expect(snapshotBatchDonePromises()).toHaveLength(2);
  gates[0]?.();
  await until(() => calls === 3);
  expect(runtime.db.query("SELECT prompt, json_extract(moss_json, '$.conditioning') AS conditioning FROM batches WHERE id = ?").get('one'))
    .toEqual({ prompt: original, conditioning: candidate });
  expect(queue.entries('local').find((entry) => entry.batchId === 'one')?.promptPreparation).toBe('ready');
  expect(queue.peekNext('local')?.batchId).toBe('one');
  expect(getBatchForUser('one', 'alice')).toBeUndefined();
  expect(localTilesInFlight()).toBe(0);
});

for (const owner of ['active', 'old-epoch', 'old-runtime'] as const) {
  test(`a preparation read failure dispatches video on the last release while preserving its ${owner} preparer owner`, async () => {
    const runtime = setup({ VIDEO_MODELS_ENABLED: 'true', LOCAL_MODELS_USERS: 'alice,bob' });
    seed(runtime, 'held');
    prepareQueuedPrompts(runtime.db);
    await until(() => calls === 1);
    const registered = getBatchForUser('held', 'alice');
    if (owner !== 'active') queue.rebuildFromDb(runtime.db);
    if (owner === 'old-runtime') configureQueuedPromptPreparation({ ...runtime, kickLocalQueue: () => undefined });
    seed(runtime, 'video', 'a short video scene', 'minimax-h3-t2v', 'bob');
    expect(acquireLocalTiles(1, 1).ok).toBe(true);
    const query = spyOn(runtime.db, 'query').mockImplementationOnce(() => { throw new Error('injected preparation read failure'); });
    const started: string[] = [];
    const releases: (() => void)[] = [];
    try {
      // This is the last running tile's only capacity wakeup. Admission must
      // progress synchronously despite the isolated preparatory read error.
      releaseLocalTiles('alice', 1);
      tryDequeueNext('local', {
        db: runtime.db, config: runtime.config, logger: runtime.logger,
        registry: { findModel, healthSnapshot: () => new Map() },
        acquireFor: (_pool, _user, count) => acquireLocalTiles(count, 1),
        releaseFor: (_pool, user, count) => { releaseLocalTiles(user, count); },
        startOrchestratorDetached: (entry, reservation) => {
          started.push(entry.batchId);
          releases.push(reservation.releaseRemaining);
          return Promise.resolve();
        },
        queueEpoch: queue.currentEpoch(), prepareQueued: () => prepareQueuedPrompts(runtime.db),
      });
      expect(runtime.logs.some((line) => line.includes('queued prompt preparation failed'))).toBe(true);
      expect(started).toEqual(['video']);
      expect(localTilesInFlight()).toBe(1);
      expect(acquireLocalTiles(1, 1)).toEqual({ ok: false, reason: 'global' });
      expect(queue.entries('local')).toMatchObject([{ batchId: 'held', promptPreparation: 'pending' }]);
      expect(getBatchForUser('held', 'alice')).toBe(registered);
      expect(calls).toBe(1);
      expect(runtime.db.query("SELECT status FROM batches WHERE id='video'").get()).toEqual({ status: 'running' });
    } finally {
      query.mockRestore();
      for (const release of releases) release();
    }
  });
}

test('a saturated existing enhance pool fails open once without a separate text admission pool', async () => {
  const runtime = setup({ MAX_CONCURRENT_LLM_ENHANCE_PER_USER: '1' });
  configureLlmAdmissionPools(runtime.config);
  const slot = enhancePool.acquire('alice');
  if (!slot.ok) throw new Error('expected enhance slot');
  try {
    seed(runtime, 'held');
    prepareQueuedPrompts(runtime.db);
    await until(() => queue.entries('local')[0]?.promptPreparation === 'ready');
    expect(calls).toBe(0);
    expect(runtime.db.query("SELECT prompt FROM batches WHERE id='held'").get()).toEqual({ prompt: original });
    slot.release();
    prepareQueuedPrompts(runtime.db);
    await Bun.sleep(0);
    expect(calls).toBe(0);
  } finally { slot.release(); }
});

test('a recovered removed model fails normal dequeue without spending preparation capacity', async () => {
  const runtime = setup();
  seed(runtime, 'removed', original, 'removed-model');
  seed(runtime, 'valid-one');
  seed(runtime, 'valid-two');
  prepareQueuedPrompts(runtime.db);
  await until(() => calls === 2);
  expect(getBatchForUser('removed', 'alice')).toBeUndefined();
  expect(queue.peekNext('local')?.batchId).toBe('removed');
  expect(queue.positionOf('local', 'removed')).toBe(0);
  let starts = 0;
  tryDequeueNext('local', {
    db: runtime.db, config: runtime.config, logger: runtime.logger,
    registry: { findModel, healthSnapshot: () => new Map() },
    acquireFor: (_pool, _user, count) => acquireLocalTiles(count, 1),
    releaseFor: (_pool, user, count) => { releaseLocalTiles(user, count); },
    startOrchestratorDetached: () => { starts += 1; return Promise.resolve(); },
    queueEpoch: queue.currentEpoch(), prepareQueued: () => prepareQueuedPrompts(runtime.db),
  });
  expect(starts).toBe(0);
  expect(runtime.db.query("SELECT status FROM tiles WHERE batch_id='removed'").get()).toEqual({ status: 'failed' });
  expect(localTilesInFlight()).toBe(0);
  expect(calls).toBe(2);
  expect(queue.entries('local').map((entry) => entry.batchId)).toEqual(['valid-one', 'valid-two']);
});

for (const ending of ['last-tile', 'canceled', 'archived', 'deleted', 'epoch-reset', 'shutdown'] as const) {
  test(`${ending} discards a late preparer result and drains its registry entry`, async () => {
    const runtime = setup();
    seed(runtime, 'held');
    prepareQueuedPrompts(runtime.db);
    await until(() => calls === 1);
    const done = snapshotBatchDonePromises();
    let stopped: Promise<unknown[]> | undefined;
    if (ending === 'last-tile') {
      runtime.db.run("DELETE FROM tiles WHERE batch_id='held'");
      queue.updateCount('local', 'held', 0);
    } else if (ending === 'canceled') {
      runtime.db.run("UPDATE batches SET status='done' WHERE id='held'");
      getBatchForUser('held', 'alice')?.batchController.abort();
      queue.removeById('local', 'held');
    } else if (ending === 'archived') {
      runtime.db.run("UPDATE batches SET archived_at=1 WHERE id='held'");
    } else if (ending === 'deleted') {
      runtime.db.run("DELETE FROM batches WHERE id='held'");
    } else if (ending === 'epoch-reset') {
      queue.resetQueueForTests();
    } else {
      stopped = stopQueuedPromptPreparation();
      runtime.db.close();
      queue.removeById('local', 'held'); // Detached subscription cannot touch DB.
    }
    await Bun.sleep(0);
    if (ending === 'last-tile' || ending === 'canceled' || ending === 'epoch-reset' || ending === 'shutdown') {
      expect(signals[0]?.aborted).toBe(true);
    }
    gates[0]?.();
    await Promise.all(done);
    await stopped;
    await Bun.sleep(0);
    expect(getBatchForUser('held', 'alice')).toBeUndefined();
    if (ending !== 'shutdown') {
      const row = runtime.db.query<{ prompt: string }, []>("SELECT prompt FROM batches WHERE id='held'").get();
      if (ending === 'deleted') expect(row).toBeNull();
      else expect(row?.prompt).toBe(original);
    }
    expect(localTilesInFlight()).toBe(0);
    expect(queue.entries('local').some((entry) => entry.batchId === 'held')).toBe(false);
  });
}

test('a prompt changed while preparing wins the completion CAS and is not overwritten', async () => {
  const runtime = setup();
  seed(runtime, 'held');
  prepareQueuedPrompts(runtime.db);
  await until(() => calls === 1);
  const edited = `new operator prompt ${candidate}`;
  runtime.db.run("UPDATE batches SET prompt=? WHERE id='held'", [edited]);
  gates[0]?.();
  await until(() => queue.entries('local')[0]?.promptPreparation === 'ready');
  expect(runtime.db.query("SELECT prompt FROM batches WHERE id='held'").get()).toEqual({ prompt: edited });
  expect(calls).toBe(1);
});

test('epoch rebuild aborts old preparation and prepares recovered queued work once under the new epoch', async () => {
  const runtime = setup();
  seed(runtime, 'held');
  prepareQueuedPrompts(runtime.db);
  await until(() => calls === 1);
  queue.rebuildFromDb(runtime.db);
  prepareQueuedPrompts(runtime.db);
  expect(signals[0]?.aborted).toBe(true);
  expect(queue.peekNext('local')).toBeUndefined();
  gates[0]?.();
  await until(() => calls === 2);
  expect(runtime.db.query("SELECT prompt FROM batches WHERE id='held'").get()).toEqual({ prompt: original });
  gates[1]?.();
  await until(() => queue.peekNext('local')?.batchId === 'held');
  expect(runtime.db.query("SELECT prompt, json_extract(moss_json, '$.conditioning') AS conditioning FROM batches WHERE id='held'").get())
    .toEqual({ prompt: original, conditioning: candidate });
});

test('a recovered detailed prompt waits for the old preparer controller to retire before admission', async () => {
  const runtime = setup();
  seed(runtime, 'held');
  prepareQueuedPrompts(runtime.db);
  await until(() => calls === 1);
  const old = getBatchForUser('held', 'alice');
  runtime.db.run("UPDATE batches SET prompt=? WHERE id='held'", [candidate]);
  queue.rebuildFromDb(runtime.db);
  prepareQueuedPrompts(runtime.db);
  expect(queue.peekNext('local')).toBeUndefined();
  expect(old?.batchController.signal.aborted).toBe(true);
  gates[0]?.();
  await until(() => queue.peekNext('local')?.batchId === 'held');
  expect(getBatchForUser('held', 'alice')).toBeUndefined();
  expect(runtime.db.query("SELECT prompt FROM batches WHERE id='held'").get()).toEqual({ prompt: candidate });
  expect(calls).toBe(1);
});

test('a queued short H3 Image prompt is replaced by its expansion and then dispatched', async () => {
  reply = expandedH3;
  const runtime = setup();
  seed(runtime, 'h3', shortH3, 'minimax-h3-image');
  prepareQueuedPrompts(runtime.db);
  await until(() => calls === 1);
  expect(queue.entries('local')[0]?.promptPreparation).toBe('pending');
  gates[0]?.();
  await until(() => queue.entries('local')[0]?.promptPreparation === 'ready');
  expect(runtime.db.query("SELECT prompt FROM batches WHERE id='h3'").get()).toEqual({ prompt: expandedH3 });
  const started: string[] = [];
  const releases: (() => void)[] = [];
  try {
    tryDequeueNext('local', {
      db: runtime.db, config: runtime.config, logger: runtime.logger,
      registry: { findModel, healthSnapshot: () => new Map() },
      acquireFor: (_pool, _user, count) => acquireLocalTiles(count, 1),
      releaseFor: (_pool, user, count) => { releaseLocalTiles(user, count); },
      startOrchestratorDetached: (entry, reservation) => {
        started.push(entry.batchId);
        releases.push(reservation.releaseRemaining);
        return Promise.resolve();
      },
      queueEpoch: queue.currentEpoch(), prepareQueued: () => prepareQueuedPrompts(runtime.db),
    });
    expect(started).toEqual(['h3']);
    expect(calls).toBe(1);
  } finally {
    for (const release of releases) release();
  }
});

// An H3 Image batch with stored pictures bound to its tile in order. The rows
// exist before the batch is enqueued, as createBatch writes them in production:
// enqueueing is what triggers preparation.
async function seedWithPictures(runtime: ReturnType<typeof setup>, id: string, prompt: string, widths: readonly number[]): Promise<void> {
  runtime.db.run('INSERT OR IGNORE INTO users (id, created_at) VALUES (?, 1)', ['alice']);
  runtime.db.run(`INSERT INTO batches (id,user_id,prompt,model_id,model_label,ratio,created_at,status,pool)
    VALUES (?,'alice',?,'minimax-h3-image','H3','1:1',1,'queued','local')`, [id, prompt]);
  runtime.db.run(`INSERT INTO tiles (id,batch_id,user_id,tile_index,seed,status)
    VALUES (?,?,'alice',0,1,'loading')`, [`tile-${id}`, id]);
  for (const [position, width] of widths.entries()) {
    const { data } = await sharp({ create: { width, height: 32, channels: 3, background: '#336699' } }).png().toUint8Array();
    const upload = await storeUpload({ db: runtime.db, dataDir: runtime.config.DATA_DIR,
      logger: runtime.logger, userId: 'alice', bytes: data, signal: new AbortController().signal });
    runtime.db.run('INSERT INTO tile_ref_images (tile_id, upload_id, position) VALUES (?, ?, ?)', [`tile-${id}`, upload.id, position]);
  }
  queue.enqueue('local', { batchId: id, userId: 'alice', modelId: 'minimax-h3-image', count: 1, queuedAt: 1 });
}

test('with expansion disabled a required fill waits for unseal and never loads reference bytes', async () => {
  const runtime = setup({ ...fillConfig, H3_IMAGE_AUTO_EXPAND: 'false' });
  setTextModelProviderForTests({ ...heldProvider(), aiFill: () => Promise.resolve({ type: 'ok', text: 'fox' }) });
  const sealed = spyOn(storage, 'isStorageSealed').mockReturnValue(true);
  const read = spyOn(files, 'readArtifactBytes');
  try {
    await seedWithPictures(runtime, 'h3', '', [48]);
    runtime.db.run('UPDATE batches SET queued_ai_fill=? WHERE id=?', [JSON.stringify(fillRequest.aiFill), 'h3']);
    prepareQueuedPrompts(runtime.db);
    expect(queue.entries('local')[0]?.promptPreparation).toBe('pending');
    expect(snapshotBatchControllers()).toHaveLength(0);
    sealed.mockReturnValue(false);
    prepareQueuedPrompts(runtime.db);
    await until(() => queue.entries('local')[0]?.promptPreparation === 'ready');
    expect(read).not.toHaveBeenCalled();
    expect(runtime.db.query("SELECT prompt FROM batches WHERE id='h3'").get()).toEqual({ prompt: 'a fox!' });
  } finally { sealed.mockRestore(); read.mockRestore(); }
});

test('a queued short H3 Image prompt with pictures goes to the reference-edit writer with the batch pictures in order', async () => {
  reply = expandedH3;
  const runtime = setup();
  await seedWithPictures(runtime, 'h3', 'make her jacket red', [48, 64]);
  prepareQueuedPrompts(runtime.db);
  // The fake writer records what it was given just before it parks on its gate.
  await until(() => seen.length === 1);
  expect(seen).toEqual([{ imageWidths: [48, 64], systemPrompt: H3_IMAGE_EDIT_ENHANCE_SYSTEM_PROMPT }]);
  gates[0]?.();
  await until(() => queue.entries('local')[0]?.promptPreparation === 'ready');
  expect(runtime.db.query("SELECT prompt FROM batches WHERE id='h3'").get()).toEqual({ prompt: expandedH3 });
});

test('a queued H3 Image prompt that already names a picture is ready without a call', async () => {
  const runtime = setup();
  const written = 'The cup in <Picture 1> is <Subject 1>. The target image shows <Subject 1> with a blue finish.';
  await seedWithPictures(runtime, 'h3', written, [48]);
  prepareQueuedPrompts(runtime.db);
  expect(queue.entries('local')[0]?.promptPreparation).toBe('ready');
  expect(calls).toBe(0);
  expect(runtime.db.query("SELECT prompt FROM batches WHERE id='h3'").get()).toEqual({ prompt: written });
});

test('a canceled short H3 Image batch keeps its prompt when the expansion lands late', async () => {
  reply = expandedH3;
  const runtime = setup();
  seed(runtime, 'h3', shortH3, 'minimax-h3-image');
  prepareQueuedPrompts(runtime.db);
  await until(() => calls === 1);
  const done = snapshotBatchDonePromises();
  runtime.db.run("UPDATE batches SET status='done' WHERE id='h3'");
  getBatchForUser('h3', 'alice')?.batchController.abort();
  queue.removeById('local', 'h3');
  gates[0]?.();
  await Promise.all(done);
  await Bun.sleep(0);
  expect(runtime.db.query("SELECT prompt FROM batches WHERE id='h3'").get()).toEqual({ prompt: shortH3 });
  expect(getBatchForUser('h3', 'alice')).toBeUndefined();
});

test('with H3_IMAGE_AUTO_EXPAND off a short H3 Image prompt is ready without preparation', () => {
  const runtime = setup({ H3_IMAGE_AUTO_EXPAND: 'false' });
  seed(runtime, 'h3', shortH3, 'minimax-h3-image');
  prepareQueuedPrompts(runtime.db);
  expect(queue.entries('local')[0]?.promptPreparation).toBe('ready');
  expect(calls).toBe(0);
});

test('a short MOSS prompt preserves the original and stores its expanded conditioning independently', async () => {
  reply = expandedH3;
  const runtime = setup();
  seed(runtime, 'moss', shortH3, 'moss-base');
  prepareQueuedPrompts(runtime.db);
  expect(queue.entries('local')[0]?.promptPreparation).toBe('pending');
  await until(() => calls === 1);
  gates[0]?.();
  await until(() => queue.entries('local')[0]?.promptPreparation === 'ready');
  expect(runtime.db.query("SELECT prompt, json_extract(moss_json, '$.conditioning') AS conditioning FROM batches WHERE id='moss'").get())
    .toEqual({ prompt: shortH3, conditioning: expandedH3 });
});

test('a MOSS prompt with two people is laid out before dispatch and the batch keeps the layout', async () => {
  const left = `The woman on the left ${Array.from({ length: 30 }, (_, i) => `left${i}`).join(' ')}`;
  const right = `The woman on the right ${Array.from({ length: 30 }, (_, i) => `right${i}`).join(' ')}`;
  const summary = `A candid photograph of two women side by side. ${Array.from({ length: 40 }, (_, i) => `place${i}`).join(' ')}`;
  const layout = JSON.stringify({ summary, items: [{ slot: 'left', caption: left }, { slot: 'right', caption: right }] });
  reply = layout;
  const runtime = setup();
  seed(runtime, 'moss', `${summary} ${left} ${right}`, 'moss-base');
  prepareQueuedPrompts(runtime.db);
  expect(queue.entries('local')[0]?.promptPreparation).toBe('pending');
  await until(() => calls === 1);
  gates[0]?.();
  await until(() => queue.entries('local')[0]?.promptPreparation === 'ready');
  const prepared = runtime.db.query<{ prompt: string; conditioning: string }, []>("SELECT prompt, json_extract(moss_json, '$.conditioning') AS conditioning FROM batches WHERE id='moss'").get();
  expect(prepared?.prompt).toBe(`${summary} ${left} ${right}`);
  expect(prepared?.conditioning).toContain('"bbox_coord_space":"abs_centralized"');
  // The stored layout needs no second pass.
  prepareQueuedPrompts(runtime.db);
  expect(queue.entries('local')[0]?.promptPreparation).toBe('ready');
  expect(calls).toBe(1);
});

test('with MOSS_AUTO_LAYOUT off a long MOSS prompt with two people is ready without preparation', () => {
  const runtime = setup({ MOSS_AUTO_LAYOUT: 'false' });
  seed(runtime, 'moss', `Two women side by side. ${Array.from({ length: 80 }, (_, i) => `word${i}`).join(' ')}`, 'moss-base');
  prepareQueuedPrompts(runtime.db);
  expect(queue.entries('local')[0]?.promptPreparation).toBe('ready');
  expect(calls).toBe(0);
});

test('with MOSS_AUTO_EXPAND off a short MOSS prompt is ready without preparation', () => {
  const runtime = setup({ MOSS_AUTO_EXPAND: 'false' });
  seed(runtime, 'moss', shortH3, 'moss-base');
  prepareQueuedPrompts(runtime.db);
  expect(queue.entries('local')[0]?.promptPreparation).toBe('ready');
  expect(calls).toBe(0);
});
