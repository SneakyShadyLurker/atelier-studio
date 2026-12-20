import { afterEach, describe, expect, test } from 'bun:test';
import { bumpTextConfigRevisionForTests } from '../db/textProviders';
import { resetLlmAdmissionForTests } from '../orchestrator/llmAdmission';
import { setTextModelProviderForTests } from '../providers/text/registry';
import { configureStorageKeyring } from '../storage/crypto';
import { writeAtomic } from '../storage/files';
import { parseSse, testRuntime } from '../test/helpers';
import { grayCardPng } from '../test/image-fixtures';

afterEach(() => {
  setTextModelProviderForTests(null);
  configureStorageKeyring(null);
  resetLlmAdmissionForTests();
});

const first = { score: 57, issues: ['Merged panels'], reason: 'The subject crosses the central split.' };
const second = { score: 92, issues: [], reason: 'Both panels have distinct framing.' };

function reviewWith(answers: unknown[], onCall?: (signal: AbortSignal) => void | Promise<void>) {
  const calls: { prompt: string; system: string; images: string[]; maxOutputTokens: number | undefined }[] = [];
  const unused = (): never => { throw new Error('Unexpected text call'); };
  setTextModelProviderForTests({
    rewrite: async (request, signal) => {
      const answer = answers[calls.length];
      calls.push({
        prompt: request.prompt,
        system: request.systemPrompt ?? '',
        images: (request.images ?? []).map((image) => image.mime),
        maxOutputTokens: request.maxOutputTokens,
      });
      await onCall?.(signal);
      return { type: 'ok', text: typeof answer === 'string' ? answer : JSON.stringify(answer) };
    },
    enhance: unused,
    draftList: unused,
    draftTemplate: unused,
    inferDimensions: unused,
    inferDimensionsSingleAttempt: unused,
    rescueDimension: unused,
  });
  return calls;
}

async function setup(allowed = 'alice,bob') {
  const runtime = testRuntime({ seedLegacyText: true, LOCAL_MODELS_USERS: allowed });
  const { db, config } = runtime;
  const batchId = crypto.randomUUID();
  const ids = [crypto.randomUUID(), crypto.randomUUID()] as const;
  const now = Date.now();
  db.run('INSERT OR IGNORE INTO users (id, created_at) VALUES (?, ?)', ['alice', now]);
  db.run(
    `INSERT INTO batches (id, user_id, prompt, ratio, model_id, model_label, created_at, pool, status, moss_json)
     VALUES (?, 'alice', 'A lighthouse diptych', '1:1', 'moss-base', 'MOSS Base', ?, 'local', 'done', ?)`,
    [batchId, now, JSON.stringify({ mode: 'diptych', prose: 'Day and night', conditioning: 'model-only prefix' })],
  );
  for (const [index, id] of ids.entries()) {
    db.run(
      `INSERT INTO tiles (id, batch_id, user_id, tile_index, seed, status, ext, mime, completed_at)
       VALUES (?, ?, 'alice', ?, 42, 'done', 'png', 'image/png', ?)`,
      [id, batchId, index, now],
    );
    await writeAtomic(config.DATA_DIR, 'images', 'alice', id, 'png', await grayCardPng());
  }
  const post = (user = 'alice', mode = 'diptych', accept: string | null = 'text/event-stream') => runtime.fetch('/api/moss/curate', {
    method: 'POST',
    headers: { 'Remote-User': user, 'Content-Type': 'application/json', ...(accept ? { Accept: accept } : {}) },
    body: JSON.stringify({ batchId, mode }),
  });
  return { db, ids, post, runtime };
}

describe('POST /api/moss/curate', () => {
  test('preview and curation require explicit SSE acceptance before any model work', async () => {
    const { post, runtime } = await setup();
    const calls = reviewWith([first, second]);
    for (const accept of [null, '*/*', 'application/json', 'text/event-streaming', 'text/event-stream;q=0']) {
      const preview = await runtime.fetch('/api/moss/preview', {
        method: 'POST',
        headers: { 'Remote-User': 'alice', 'Content-Type': 'application/json', ...(accept ? { Accept: accept } : {}) },
        body: JSON.stringify({ modelId: 'moss-base', prompt: 'A lighthouse.', ratio: '1:1', mode: 'enhance' }),
      });
      expect(preview.status).toBe(406);
      expect((await post('alice', 'diptych', accept)).status).toBe(406);
    }
    expect((await post('bob', 'diptych', null)).status).toBe(404);
    expect(calls).toHaveLength(0);
  });

  test('Ideogram review is scoped to the batch owner and family, excluding model-only captions', async () => {
    const { runtime, db, post } = await setup();
    db.run("UPDATE batches SET model_id = 'ideogram-4-6', ideogram_json = moss_json, moss_json = NULL");
    const calls = reviewWith([first, second]);
    expect((await post()).status).toBe(404);
    const { id } = db.query<{ id: string }, []>('SELECT id FROM batches').get() ?? { id: '' };
    const send = (user: string) => runtime.fetch('/api/ideogram/curate', {
      method: 'POST', headers: { 'Remote-User': user, 'Content-Type': 'application/json', Accept: 'text/event-stream' },
      body: JSON.stringify({ batchId: id, mode: 'composition' }),
    });
    expect((await send('bob')).status).toBe(404);
    expect((await parseSse(await send('alice')))[0]?.event).toBe('done');
    expect(calls).toHaveLength(2);
    expect(calls[0]?.prompt).not.toContain('model-only prefix');
  });

  test('scores one downscaled image per call and returns the best first, without private conditioning', async () => {
    const { ids, post } = await setup();
    const calls = reviewWith([first, second]);
    const response = await post();
    expect(response.status).toBe(200);
    expect(response.headers.get('Cache-Control')).toContain('no-store');
    expect(await parseSse(response)).toEqual([{ event: 'done', data: {
      results: [{ tileId: ids[1], ...second }, { tileId: ids[0], ...first }],
    } }]);
    expect(calls).toHaveLength(2);
    for (const call of calls) {
      expect(call.images).toEqual(['image/jpeg']);
      expect(call.maxOutputTokens).toBeUndefined();
      expect(call.system).toContain('two distinct panels');
      expect(JSON.parse(call.prompt) as unknown).toEqual({ originalPrompt: 'A lighthouse diptych', scene: { prose: 'Day and night' } });
    }
  });

  test('streams one validated ranking from fenced and prose-wrapped replies without retrying', async () => {
    const { ids, post } = await setup();
    const calls = reviewWith(['```json\n' + JSON.stringify(first) + '\n```', 'My review: ' + JSON.stringify(second)]);
    const response = await post('alice', 'diptych', 'text/event-stream');
    expect(response.headers.get('Content-Type')).toContain('text/event-stream');
    expect(response.headers.get('Cache-Control')).toContain('no-store');
    expect(await parseSse(response)).toEqual([{ event: 'done', data: {
      results: [{ tileId: ids[1], ...second }, { tileId: ids[0], ...first }],
    } }]);
    expect(calls).toHaveLength(2);
  });

  test('SSE keeps preflight denials as HTTP errors and rejects invalid reviews without partial scores', async () => {
    const { post } = await setup();
    const calls = reviewWith([first, { ...second, tileId: 'made-up' }]);
    expect((await post('bob', 'diptych', 'text/event-stream')).status).toBe(404);
    expect(calls).toHaveLength(0);
    const response = await post('alice', 'diptych', 'text/event-stream');
    expect(await parseSse(response)).toEqual([{ event: 'error', data: { message: 'The vision model returned an invalid review.' } }]);
  });

  test('canceling the response stream aborts active scoring and never sends the next image', async () => {
    const { post } = await setup();
    const started = Promise.withResolvers<AbortSignal>();
    const calls = reviewWith([first, second], (signal) => {
      started.resolve(signal);
      return new Promise<void>((resolve) => {
        signal.addEventListener('abort', () => { resolve(); }, { once: true });
      });
    });
    const response = await post('alice', 'diptych', 'text/event-stream');
    const signal = await started.promise;
    expect(signal.aborted).toBe(false);
    await response.body?.cancel();
    expect(signal.aborted).toBe(true);
    expect(calls).toHaveLength(1);
  });

  test('preview streams the validated model input to the owner', async () => {
    const { runtime } = await setup();
    const prompt = 'A lighthouse diptych';
    const response = await runtime.fetch('/api/moss/preview', {
      method: 'POST',
      headers: { 'Remote-User': 'alice', 'Content-Type': 'application/json', Accept: 'text/event-stream' },
      body: JSON.stringify({ modelId: 'moss-base', prompt, ratio: '1:1', mode: 'original' }),
    });
    expect(response.headers.get('Content-Type')).toContain('text/event-stream');
    expect(response.headers.get('Cache-Control')).toContain('no-store');
    expect(await parseSse(response)).toEqual([{ event: 'done', data: { prose: prompt, conditioning: prompt } }]);
  });

  test('rejects another owner, an unknown mode, a non-MOSS model and an archived batch before sending', async () => {
    const { db, post } = await setup();
    const calls = reviewWith([]);
    expect((await post('bob')).status).toBe(404);
    expect((await post('alice', 'unknown')).status).toBe(400);
    db.run("UPDATE batches SET model_id = 'mock'");
    expect((await post()).status).toBe(404);
    db.run("UPDATE batches SET model_id = 'moss-base', archived_at = 1");
    expect((await post()).status).toBe(404);
    expect(calls).toHaveLength(0);
  });

  test('local access is mandatory even for the batch owner', async () => {
    const { post } = await setup('bob');
    const calls = reviewWith([]);
    expect((await post()).status).toBe(404);
    expect(calls).toHaveLength(0);
  });

  test('requires vision capability even when a text-only model is available', async () => {
    const { db, post } = await setup();
    db.run('UPDATE text_models SET vision = 0');
    bumpTextConfigRevisionForTests();
    const calls = reviewWith([]);
    const response = await post();
    expect(response.status).toBe(409);
    expect(await response.json()).toMatchObject({ code: 'TEXT_MODEL_NO_VISION' });
    expect(calls).toHaveLength(0);
  });

  test('rejects non-image metadata before reviewing any tile and skips already archived tiles', async () => {
    const { db, ids, post } = await setup();
    const calls = reviewWith([first]);
    db.run("UPDATE tiles SET mime = 'video/mp4', ext = 'mp4' WHERE id = ?", [ids[1]]);
    expect((await post()).status).toBe(404);
    expect(calls).toHaveLength(0);
    db.run('UPDATE tiles SET archived_at = 1 WHERE id = ?', [ids[1]]);
    expect(await parseSse(await post())).toEqual([{ event: 'done', data: { results: [{ tileId: ids[0], ...first }] } }]);
    expect(calls).toHaveLength(1);
  });

  test('stops before the next image when the batch is archived mid-review', async () => {
    const { db, post } = await setup();
    const calls = reviewWith([first, second], () => { db.run('UPDATE batches SET archived_at = 1'); });
    expect(await parseSse(await post())).toEqual([{ event: 'error', data: { message: 'Completed MOSS images not found.' } }]);
    expect(calls).toHaveLength(1);
  });

  test('rejects invalid scores and provider-supplied IDs without returning a partial ranking', async () => {
    const { post } = await setup();
    for (const invalid of [{ ...second, score: 101 }, { ...second, tileId: 'made-up' }, { ...second, reason: ' ' }]) {
      reviewWith([first, invalid]);
      const response = await post();
      expect(await parseSse(response)).toEqual([{ event: 'error', data: { message: 'The vision model returned an invalid review.' } }]);
    }
  });
});
