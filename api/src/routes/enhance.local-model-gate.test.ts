import { afterEach, describe, expect, test } from 'bun:test';
import { TEST_SERVER_HOSTNAME } from '../test/server';
import { setTextModelProviderForTests } from '../providers/text/registry';
import { legacyTextModelId, parseSse, restoreFetch, testRuntime, legacyTextUpstreamIds } from '../test/helpers';
import { hostPortProbeResponse, isHostPortProbe } from '../test/hostProbe';
import {
  type EnhanceChunk,
  type TestTextFeatureProvider,
} from '../providers/text/featureHelpers';
import sharp from 'sharp';
import { storeUpload } from '../storage/uploadStore';
import {
  ENHANCE_SYSTEM_PROMPT,
  H3_IMAGE_EDIT_ENHANCE_SYSTEM_PROMPT,
  H3_IMAGE_ENHANCE_SYSTEM_PROMPT,
  IDEOGRAM_EDIT_ENHANCE_SYSTEM_PROMPT,
  IDEOGRAM_ENHANCE_SYSTEM_PROMPT,
  KREA_ENHANCE_SYSTEM_PROMPT,
  MOSS_ENHANCE_SYSTEM_PROMPT,
} from '../prompts/enhanceSystemPrompt';

const TEXT_MODELS = legacyTextUpstreamIds();

const VIDEO_ON = {
  seedLegacyText: true,
  COMFYUI_BASE_URL: 'http://127.0.0.1:1',
  VIDEO_MODELS_ENABLED: 'true',
  LOCAL_MODELS_USERS: 'alice',
  I2V_MOTION_ENHANCE: 'false',
};

interface CapturedRequest {
  readonly model?: unknown;
  readonly reasoning_effort?: unknown;
  readonly max_completion_tokens?: unknown;
  readonly verbosity?: unknown;
  readonly response_format?: unknown;
  readonly messages?: readonly { readonly role?: unknown; readonly content?: unknown }[];
}

const servers: Bun.Server<unknown>[] = [];

function serveCapture(requests: CapturedRequest[]): string {
  const server = Bun.serve({
    port: 0,
    hostname: TEST_SERVER_HOSTNAME,
    async fetch(request) {
      if (isHostPortProbe(request)) return hostPortProbeResponse();
      requests.push((await request.json()) as CapturedRequest);
      const frame = JSON.stringify({
        choices: [{ index: 0, delta: { content: 'enhanced' }, finish_reason: 'stop' }],
      });
      return new Response(`data: ${frame}\n\ndata: [DONE]\n\n`, {
        status: 200,
        headers: { 'Content-Type': 'text/event-stream' },
      });
    },
  });
  servers.push(server);
  return `http://127.0.0.1:${server.port}`;
}

function systemPromptOf(request: CapturedRequest): unknown {
  return request.messages?.find((message) => message.role === 'system')?.content;
}

function provider(): TestTextFeatureProvider {
  return {
    async *enhance() {
      await Promise.resolve();
      yield { type: 'delta', text: 'enhanced' } satisfies EnhanceChunk;
      yield { type: 'done' } satisfies EnhanceChunk;
    },
    draftList: () => Promise.resolve({ type: 'failed', status: null, detail: 'x' }),
    draftTemplate: () => Promise.resolve({ type: 'failed', status: null, detail: 'x' }),
    inferDimensions: () => Promise.resolve({ type: 'ok', ops: [] }),
    inferDimensionsSingleAttempt: () => Promise.resolve({ type: 'ok', ops: [] }),
    rescueDimension: () => Promise.resolve({ type: 'failed', kind: 'permanent', status: null, detail: 'x' }),
  };
}

function postEnhance(
  app: ReturnType<typeof testRuntime>['app'],
  userId: string,
  modelId: string,
): Promise<Response> {
  return Promise.resolve(app.fetch(new Request('http://local/api/enhance-prompt', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'Remote-User': userId },
    body: JSON.stringify({ prompt: 'she dances', modelId }),
  })));
}

afterEach(async () => {
  restoreFetch();
  setTextModelProviderForTests(null);
  await Promise.all(servers.splice(0).map((server) => server.stop(true)));
});

describe('POST /api/enhance-prompt local-model allowlist', () => {
  test('a non-listed user cannot reach h3-motion through a registered local id', async () => {
    setTextModelProviderForTests(provider());
    const { app } = testRuntime(VIDEO_ON);

    const local = await postEnhance(app, 'bob', 'minimax-h3-i2v');
    const unknown = await postEnhance(app, 'bob', 'unregistered-model');

    expect(local.status).toBe(200);
    expect(unknown.status).toBe(200);
    expect(await parseSse(local)).toEqual(await parseSse(unknown));
  });

  test('a prompt writer set on a local row serves only users who may use that row', async () => {
    restoreFetch();
    const requests: CapturedRequest[] = [];
    const upstream = serveCapture(requests);
    const { app, db, text } = testRuntime({
      ...VIDEO_ON,
      CLIPROXY_BASE_URL: upstream,
      CLIPROXY_TOKEN: 'sk-x',
      LOCAL_MODELS_USERS: 'alice',
    });
    text.store.setWriter('krea-2-gonzalomo', { modelId: legacyTextModelId(db, 'mimo'), mode: 'lock' });

    for (const [userId, modelId] of [['alice', 'krea-2-gonzalomo'], ['bob', 'krea-2-gonzalomo'], ['bob', 'unregistered-model']] as const) {
      const response = await postEnhance(app, userId, modelId);
      expect(response.status).toBe(200);
      expect((await parseSse(response)).at(-1)?.event).toBe('done');
    }

    // Bob may not use the local row, so its id routes like an unknown one.
    expect(requests.map((request) => request.model)).toEqual([TEXT_MODELS.mimo, requests[2]?.model, requests[2]?.model]);
    expect(requests[2]?.model).not.toBe(TEXT_MODELS.mimo);
  });

  test('a listed user still reaches the h3-motion kill switch', async () => {
    const { app } = testRuntime(VIDEO_ON);

    const response = await postEnhance(app, 'alice', 'minimax-h3-i2v');

    expect(response.status).toBe(409);
    expect(await response.json()).toEqual({
      error: 'motion enhancement unavailable',
      code: 'MOTION_ENHANCE_UNAVAILABLE',
    });
  });

  test('a non-listed user sends registered and unregistered Krea-like ids through the same generic provider', async () => {
    restoreFetch();
    const requests: CapturedRequest[] = [];
    const upstream = serveCapture(requests);
    const { app } = testRuntime({
      ...VIDEO_ON,
      CLIPROXY_BASE_URL: upstream,
      CLIPROXY_TOKEN: 'sk-x',
    });

    const registered = await postEnhance(app, 'bob', 'krea-2-gonzalomo');
    expect(registered.status).toBe(200);
    expect((await parseSse(registered)).at(-1)?.event).toBe('done');

    const unregistered = await postEnhance(app, 'bob', 'krea-not-a-real-model');
    expect(unregistered.status).toBe(200);
    expect((await parseSse(unregistered)).at(-1)?.event).toBe('done');

    expect(requests).toHaveLength(2);
    expect(requests.map((request) => request.model)).toEqual([
      TEXT_MODELS.kimi,
      TEXT_MODELS.kimi,
    ]);
    for (const request of requests) {
      expect(request).toMatchObject({
        model: TEXT_MODELS.kimi,
        reasoning_effort: 'low',
        max_completion_tokens: 36_000,
      });
    }
    expect(requests.every((request) => !Object.hasOwn(request, 'verbosity'))).toBe(true);
    expect(requests.map(systemPromptOf)).toEqual([
      ENHANCE_SYSTEM_PROMPT,
      ENHANCE_SYSTEM_PROMPT,
    ]);
    expect(requests.map(systemPromptOf)).not.toContain(KREA_ENHANCE_SYSTEM_PROMPT);
  });

  test('a listed user sends registered Krea ids through Kimi with the Krea prompt', async () => {
    restoreFetch();
    const requests: CapturedRequest[] = [];
    const upstream = serveCapture(requests);
    const { app } = testRuntime({
      ...VIDEO_ON,
      CLIPROXY_BASE_URL: upstream,
      CLIPROXY_TOKEN: 'sk-x',
      LOCAL_MODELS_USERS: 'alice',
    });

    const response = await postEnhance(app, 'alice', 'krea-2-gonzalomo');

    expect(response.status).toBe(200);
    expect((await parseSse(response)).at(-1)?.event).toBe('done');
    expect(requests).toHaveLength(1);
    expect(requests[0]?.model).toBe(TEXT_MODELS.kimi);
    expect(systemPromptOf(requests[0] ?? {})).toBe(
      KREA_ENHANCE_SYSTEM_PROMPT,
    );
  });

  test('a listed user sends MOSS through Kimi with the MOSS prompt', async () => {
    restoreFetch();
    const requests: CapturedRequest[] = [];
    const upstream = serveCapture(requests);
    const { app } = testRuntime({
      ...VIDEO_ON,
      CLIPROXY_BASE_URL: upstream,
      CLIPROXY_TOKEN: 'sk-x',
      LOCAL_MODELS_USERS: 'alice',
    });

    const response = await postEnhance(app, 'alice', 'moss-base');

    expect(response.status).toBe(200);
    expect((await parseSse(response)).at(-1)?.event).toBe('done');
    expect(requests).toHaveLength(1);
    expect(requests[0]?.model).toBe(TEXT_MODELS.kimi);
    expect(systemPromptOf(requests[0] ?? {})).toBe(MOSS_ENHANCE_SYSTEM_PROMPT);
  });

  test('a listed user sends MiniMax H3 Image through Kimi with the H3 Image prompt', async () => {
    restoreFetch();
    const requests: CapturedRequest[] = [];
    const upstream = serveCapture(requests);
    const { app } = testRuntime({
      ...VIDEO_ON,
      CLIPROXY_BASE_URL: upstream,
      CLIPROXY_TOKEN: 'sk-x',
      LOCAL_MODELS_USERS: 'alice',
    });

    const response = await postEnhance(app, 'alice', 'minimax-h3-image');

    expect(response.status).toBe(200);
    expect((await parseSse(response)).at(-1)?.event).toBe('done');
    expect(requests).toHaveLength(1);
    expect(requests[0]?.model).toBe(TEXT_MODELS.kimi);
    expect(systemPromptOf(requests[0] ?? {})).toBe(H3_IMAGE_ENHANCE_SYSTEM_PROMPT);
    // Prose writers stay free text.
    expect(requests[0]?.response_format).toBeUndefined();
  });

  test('MiniMax H3 Image with a reference picture gets the reference-edit writer and the picture', async () => {
    restoreFetch();
    const requests: CapturedRequest[] = [];
    const upstream = serveCapture(requests);
    const runtime = testRuntime({
      ...VIDEO_ON,
      CLIPROXY_BASE_URL: upstream,
      CLIPROXY_TOKEN: 'sk-x',
      LOCAL_MODELS_USERS: 'alice',
    });
    const { data: bytes } = await sharp({ create: { width: 16, height: 16, channels: 3, background: '#336699' } }).png().toUint8Array();
    const upload = await storeUpload({ db: runtime.db, dataDir: runtime.config.DATA_DIR,
      logger: runtime.logger, userId: 'alice', bytes, signal: new AbortController().signal });

    const response = await runtime.app.fetch(new Request('http://local/api/enhance-prompt', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'Remote-User': 'alice' },
      body: JSON.stringify({ prompt: 'make the jacket red', modelId: 'minimax-h3-image', refImageIds: [upload.id] }),
    }));

    expect(response.status).toBe(200);
    expect((await parseSse(response)).at(-1)?.event).toBe('done');
    expect(requests).toHaveLength(1);
    expect(systemPromptOf(requests[0] ?? {})).toBe(H3_IMAGE_EDIT_ENHANCE_SYSTEM_PROMPT);
    expect(JSON.stringify(requests[0]?.messages)).toContain('data:image/jpeg;base64,');
  });

  test('Ideogram gets the caption writer, and the edit caption writer with a reference picture', async () => {
    restoreFetch();
    const requests: CapturedRequest[] = [];
    const upstream = serveCapture(requests);
    const runtime = testRuntime({
      ...VIDEO_ON,
      CLIPROXY_BASE_URL: upstream,
      CLIPROXY_TOKEN: 'sk-x',
      LOCAL_MODELS_USERS: 'alice',
    });
    const { data: bytes } = await sharp({ create: { width: 16, height: 16, channels: 3, background: '#336699' } }).png().toUint8Array();
    const upload = await storeUpload({ db: runtime.db, dataDir: runtime.config.DATA_DIR,
      logger: runtime.logger, userId: 'alice', bytes, signal: new AbortController().signal });

    const plain = await postEnhance(runtime.app, 'alice', 'ideogram-4-6');
    const edit = await runtime.app.fetch(new Request('http://local/api/enhance-prompt', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'Remote-User': 'alice' },
      body: JSON.stringify({ prompt: 'make the jacket red', modelId: 'ideogram-4-6', refImageIds: [upload.id] }),
    }));

    for (const response of [plain, edit]) {
      expect(response.status).toBe(200);
      expect((await parseSse(response)).at(-1)?.event).toBe('done');
    }
    expect(requests).toHaveLength(2);
    expect(requests[0]?.model).toBe(TEXT_MODELS.kimi);
    expect(systemPromptOf(requests[0] ?? {})).toBe(IDEOGRAM_ENHANCE_SYSTEM_PROMPT);
    expect(systemPromptOf(requests[1] ?? {})).toBe(IDEOGRAM_EDIT_ENHANCE_SYSTEM_PROMPT);
    expect(JSON.stringify(requests[1]?.messages)).toContain('data:image/jpeg;base64,');
    // Both caption writers answer with one JSON object, so both ask for JSON mode.
    expect(requests.map((request) => request.response_format)).toEqual([{ type: 'json_object' }, { type: 'json_object' }]);
  });

  test("an assigned caption writer serves both Ideogram writers over the user's Enhance pick", async () => {
    restoreFetch();
    const requests: CapturedRequest[] = [];
    const upstream = serveCapture(requests);
    const runtime = testRuntime({
      ...VIDEO_ON,
      CLIPROXY_BASE_URL: upstream,
      CLIPROXY_TOKEN: 'sk-x',
      LOCAL_MODELS_USERS: 'alice',
    });
    runtime.db.run('INSERT OR IGNORE INTO users (id, created_at) VALUES (?, ?)', ['alice', Date.now()]);
    runtime.text.store.writeUserPick('alice', 'enhance', { modelId: legacyTextModelId(runtime.db, 'mimo'), effort: 'high' });
    runtime.text.store.setDefault('caption', legacyTextModelId(runtime.db, 'grok'), 'xhigh');
    const { data: bytes } = await sharp({ create: { width: 16, height: 16, channels: 3, background: '#336699' } }).png().toUint8Array();
    const upload = await storeUpload({ db: runtime.db, dataDir: runtime.config.DATA_DIR,
      logger: runtime.logger, userId: 'alice', bytes, signal: new AbortController().signal });

    // Each stream is drained before the next call, so the captured order is the call order.
    const finished = async (response: Response) => {
      expect(response.status).toBe(200);
      expect((await parseSse(response)).at(-1)?.event).toBe('done');
    };
    await finished(await postEnhance(runtime.app, 'alice', 'ideogram-4-6'));
    await finished(await runtime.app.fetch(new Request('http://local/api/enhance-prompt', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'Remote-User': 'alice' },
      body: JSON.stringify({ prompt: 'make the jacket red', modelId: 'ideogram-4-6', refImageIds: [upload.id] }),
    })));
    // Another image model still follows the user's Enhance pick.
    await finished(await postEnhance(runtime.app, 'alice', 'minimax-h3-image'));
    expect(requests.map((request) => request.model)).toEqual([TEXT_MODELS.grok, TEXT_MODELS.grok, TEXT_MODELS.mimo]);
    expect(requests.map((request) => request.reasoning_effort)).toEqual(['xhigh', 'xhigh', 'high']);
  });

  test('a non-listed user sends MiniMax H3 Image through the generic prompt', async () => {
    restoreFetch();
    const requests: CapturedRequest[] = [];
    const upstream = serveCapture(requests);
    const { app } = testRuntime({
      ...VIDEO_ON,
      CLIPROXY_BASE_URL: upstream,
      CLIPROXY_TOKEN: 'sk-x',
    });

    const response = await postEnhance(app, 'bob', 'minimax-h3-image');

    expect(response.status).toBe(200);
    expect((await parseSse(response)).at(-1)?.event).toBe('done');
    expect(requests).toHaveLength(1);
    expect(systemPromptOf(requests[0] ?? {})).toBe(ENHANCE_SYSTEM_PROMPT);
  });

  test('a non-listed user sends MOSS through the same generic provider as an unknown id', async () => {
    restoreFetch();
    const requests: CapturedRequest[] = [];
    const upstream = serveCapture(requests);
    const { app } = testRuntime({
      ...VIDEO_ON,
      CLIPROXY_BASE_URL: upstream,
      CLIPROXY_TOKEN: 'sk-x',
    });

    const response = await postEnhance(app, 'bob', 'moss-base');

    expect(response.status).toBe(200);
    expect((await parseSse(response)).at(-1)?.event).toBe('done');
    expect(requests).toHaveLength(1);
    expect(requests[0]?.model).toBe(TEXT_MODELS.kimi);
    expect(systemPromptOf(requests[0] ?? {})).toBe(ENHANCE_SYSTEM_PROMPT);
  });
});
