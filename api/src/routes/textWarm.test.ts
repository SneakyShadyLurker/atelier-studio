import { afterEach, describe, expect, test } from 'bun:test';
import {
  IDEOGRAM_ENHANCE_SYSTEM_PROMPT,
  KREA_ENHANCE_SYSTEM_PROMPT,
} from '../prompts/enhanceSystemPrompt';
import { SUNBURST_ENHANCE_SYSTEM_PROMPT } from '../prompts/gptSystemPrompt';
import type { TestTextFeatureProvider } from '../providers/text/featureHelpers';
import { setTextModelProviderForTests } from '../providers/text/registry';
import { legacyTextModelId, pickLegacyTextModel, testRuntime } from '../test/helpers';

function headers(user = 'alice') {
  return { 'Content-Type': 'application/json', 'Remote-User': user };
}

interface WarmCall {
  readonly signal: AbortSignal;
  readonly systemPrompt: string | undefined;
}

function captureWarm(): { provider: TestTextFeatureProvider; calls: WarmCall[] } {
  const calls: WarmCall[] = [];
  const provider: TestTextFeatureProvider = {
    async *enhance() {
      await Promise.resolve();
      yield { type: 'done' };
    },
    draftList: () => Promise.resolve({ type: 'failed', status: null, detail: 'unused' }),
    draftTemplate: () => Promise.resolve({ type: 'failed', status: null, detail: 'unused' }),
    inferDimensions: () => Promise.resolve({ type: 'ok', ops: [] }),
    inferDimensionsSingleAttempt: () => Promise.resolve({ type: 'ok', ops: [] }),
    rescueDimension: () => Promise.resolve({ type: 'failed', kind: 'permanent', status: null, detail: 'unused' }),
    warm(signal, systemPrompt) {
      calls.push({ signal, systemPrompt });
      return Promise.resolve('warmed');
    },
  };
  return { provider, calls };
}

afterEach(() => {
  setTextModelProviderForTests(null);
});

describe('POST /api/text-models/warm', () => {
  test('uses the personal AI Fill writer only for authorized image targets', async () => {
    const { provider, calls } = captureWarm();
    setTextModelProviderForTests(provider);
    const rt = testRuntime({
      seedLegacyText: true,
      COMFYUI_BASE_URL: 'http://127.0.0.1:1',
      LOCAL_MODELS_USERS: 'alice',
      PROMPT_LIBRARY_USERS: 'alice',
      VIDEO_MODELS_ENABLED: 'true',
      I2V_MOTION_ENHANCE: 'true',
    });
    pickLegacyTextModel(rt.db, 'alice', 'ai-fill', 'mimo');
    const resolve = rt.text.resolve.bind(rt.text);
    const served: string[] = [];
    rt.text.resolve = (input) => {
      const result = resolve(input);
      if (result.ok) served.push(result.model.id);
      return result;
    };
    const warm = async (user: string, modelId?: string) => {
      const res = await rt.fetch('/api/text-models/warm', {
        method: 'POST', headers: headers(user), body: JSON.stringify({ modelId, intent: 'ai-fill' }),
      });
      expect(res.status).toBe(204);
    };
    await warm('bob', 'gemini-3-pro-image-preview');
    await warm('alice');
    await warm('alice', 'no-such-model');
    await warm('alice', 'minimax-h3-i2v');
    await warm('alice', 'krea-2-gonzalomo');
    expect(served).toEqual([legacyTextModelId(rt.db, 'mimo')]);
    expect(calls.map((call) => call.systemPrompt)).toEqual(['.']);
  });

  test('a reference hint requires vision without falling through a locked writer', async () => {
    const { provider, calls } = captureWarm();
    setTextModelProviderForTests(provider);
    const rt = testRuntime({
      seedLegacyText: true,
      COMFYUI_BASE_URL: 'http://127.0.0.1:1',
      LOCAL_MODELS_USERS: 'alice',
    });
    const writer = legacyTextModelId(rt.db, 'kimi');
    rt.text.store.setDefault('caption', writer);
    const warm = async () => {
      const res = await rt.fetch('/api/text-models/warm', {
        method: 'POST', headers: headers(), body: JSON.stringify({ modelId: 'ideogram-4-6', intent: 'vision' }),
      });
      expect(res.status).toBe(204);
    };
    rt.text.store.updateModel(writer, { vision: false });
    await warm();
    expect(calls).toHaveLength(0);
    rt.text.store.updateModel(writer, { vision: true });
    await warm();
    expect(calls.map((call) => call.systemPrompt)).toEqual(['.']);
  });

  test('answers 204 and warms the default enhance writer when modelId is omitted', async () => {
    const { provider, calls } = captureWarm();
    setTextModelProviderForTests(provider);
    const rt = testRuntime({ seedLegacyText: true });

    const res = await rt.fetch('/api/text-models/warm', {
      method: 'POST',
      headers: headers(),
      body: JSON.stringify({}),
    });

    expect(res.status).toBe(204);
    expect(await res.text()).toBe('');
    expect(calls).toHaveLength(1);
    expect(calls[0]?.systemPrompt).toBeUndefined();
    expect(calls[0]?.signal.aborted).toBe(false);
  });

  test('passes the matching model system prompt for Sunburst, Krea and Ideogram, and none for motion', async () => {
    const { provider, calls } = captureWarm();
    setTextModelProviderForTests(provider);
    const rt = testRuntime({
      seedLegacyText: true,
      CLIPROXY_BASE_URL: 'http://127.0.0.1:1',
      CLIPROXY_TOKEN: 'sk-test',
      COMFYUI_BASE_URL: 'http://127.0.0.1:1',
      VIDEO_MODELS_ENABLED: 'true',
      LOCAL_MODELS_USERS: 'alice',
      I2V_MOTION_ENHANCE: 'true',
    });

    for (const modelId of ['gpt-image-2.6-sunburst', 'krea-2-gonzalomo', 'ideogram-4-6', 'minimax-h3-i2v']) {
      const res = await rt.fetch('/api/text-models/warm', {
        method: 'POST',
        headers: headers('alice'),
        body: JSON.stringify({ modelId }),
      });
      expect(res.status).toBe(204);
    }

    expect(calls.map((c) => c.systemPrompt)).toEqual([
      SUNBURST_ENHANCE_SYSTEM_PROMPT,
      KREA_ENHANCE_SYSTEM_PROMPT,
      IDEOGRAM_ENHANCE_SYSTEM_PROMPT,
      undefined,
    ]);
  });

  test('answers 204 without warming when the image model is unknown, hidden from the user, or motion enhance is off', async () => {
    const { provider, calls } = captureWarm();
    setTextModelProviderForTests(provider);
    const rt = testRuntime({
      seedLegacyText: true,
      COMFYUI_BASE_URL: 'http://127.0.0.1:1',
      VIDEO_MODELS_ENABLED: 'true',
      LOCAL_MODELS_USERS: 'alice',
      I2V_MOTION_ENHANCE: 'false',
    });

    // Unknown id
    const unknown = await rt.fetch('/api/text-models/warm', {
      method: 'POST',
      headers: headers('alice'),
      body: JSON.stringify({ modelId: 'no-such-model' }),
    });
    expect(unknown.status).toBe(204);

    // Local id for a user not in LOCAL_MODELS_USERS
    const hidden = await rt.fetch('/api/text-models/warm', {
      method: 'POST',
      headers: headers('bob'),
      body: JSON.stringify({ modelId: 'krea-2-gonzalomo' }),
    });
    expect(hidden.status).toBe(204);

    // Motion model when I2V_MOTION_ENHANCE is off
    const motionOff = await rt.fetch('/api/text-models/warm', {
      method: 'POST',
      headers: headers('alice'),
      body: JSON.stringify({ modelId: 'minimax-h3-i2v' }),
    });
    expect(motionOff.status).toBe(204);

    expect(calls).toHaveLength(0);
  });

  test('answers 204 without warming when no text model is configured or the locked writer cannot resolve', async () => {
    const { provider, calls } = captureWarm();
    setTextModelProviderForTests(provider);
    const fresh = testRuntime();

    const noModels = await fresh.fetch('/api/text-models/warm', {
      method: 'POST',
      headers: headers(),
      body: JSON.stringify({}),
    });
    expect(noModels.status).toBe(204);
    expect(calls).toHaveLength(0);

    // Locked caption assignment disabled => cannot resolve => 204 without warming.
    const rt = testRuntime({
      seedLegacyText: true,
      COMFYUI_BASE_URL: 'http://127.0.0.1:1',
      LOCAL_MODELS_USERS: 'alice',
    });
    const grokId = legacyTextModelId(rt.db, 'grok');
    rt.text.store.setDefault('caption', grokId);
    rt.text.store.updateModel(grokId, { enabled: false });

    const unresolved = await rt.fetch('/api/text-models/warm', {
      method: 'POST',
      headers: headers('alice'),
      body: JSON.stringify({ modelId: 'ideogram-4-6' }),
    });
    expect(unresolved.status).toBe(204);
    expect(calls).toHaveLength(0);
  });

  test('sits under the CSRF guard', async () => {
    const { provider } = captureWarm();
    setTextModelProviderForTests(provider);
    const rt = testRuntime({ seedLegacyText: true, CSRF_PROTECT: 'true' });

    const res = await rt.fetch('/api/text-models/warm', {
      method: 'POST',
      headers: { ...headers(), Host: 'atelier.local', Origin: 'https://evil.example' },
      body: JSON.stringify({}),
    });
    expect(res.status).toBe(403);
  });
});
