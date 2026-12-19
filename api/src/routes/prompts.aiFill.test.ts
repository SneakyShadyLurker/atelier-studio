import { afterEach, beforeEach, describe, expect, test } from 'bun:test';
import fc from 'fast-check';
import { pendingFillRequest } from '../orchestrator/singleAiFill';
import { setTextModelProviderForTests } from '../providers/text/registry';
import { allowJevForProviderTests, resetJevForProviderTests } from '../test/jev-fixture';
import { MAX_PROMPT_CHARS } from '@atelier/shared';
import {
  assembleAiFillPrompt,
  AI_FILL_FIELD_SEPARATOR,
  AI_FILL_RECORD_SEPARATOR,
} from '@atelier/shared/ai-fill';
import { type AiFillResult, type TestTextFeatureProvider } from '../providers/text/featureHelpers';
import type { AiFillProviderInput } from '../providers/text/featureHelpers';
import { addTestTextModel, parseSseText, testRuntime, pickLegacyTextModel, legacyTextModelId } from '../test/helpers';
import { enhancePool, resetLlmAdmissionForTests } from '../orchestrator/llmAdmission';
import { KREA_PROMPT_WORD_BUDGET } from '../prompts/promptBudget';


beforeEach(allowJevForProviderTests);
afterEach(() => {
  resetJevForProviderTests();
  setTextModelProviderForTests(null);
  resetLlmAdmissionForTests();
});

async function* emptyEnhance(): AsyncGenerator<never, void, unknown> {
  await Promise.resolve();
  if (Date.now() < 0) yield undefined as never;
}

function fakeProvider(aiFill: (input: AiFillProviderInput) => Promise<AiFillResult>): TestTextFeatureProvider {
  return {
    enhance: emptyEnhance,
    draftList: () => Promise.resolve({ type: 'failed', status: null, detail: '' }),
    draftTemplate: () => Promise.resolve({ type: 'failed', status: null, detail: 'not implemented' }),
    inferDimensions: () => Promise.resolve({ type: 'ok', ops: [] }),
    inferDimensionsSingleAttempt: () => Promise.resolve({ type: 'ok', ops: [] }),
    rescueDimension: () => Promise.resolve({ type: 'failed', kind: 'permanent', status: null, detail: 'x' }),
    aiFill,
  };
}

const BODY = {
  staticSegments: ['A woman, ', ', golden hour.'],
  instructions: ['her swimsuit'],
  modelId: 'gpt-image-2.6-sunburst',
};

function frameData(frames: { event: string; data: unknown }[], event: string): Record<string, unknown> {
  const f = frames.find((x) => x.event === event);
  if (!f) throw new Error(`no ${event} frame`);
  return f.data as Record<string, unknown>;
}

function postAiFill(body: unknown, userId = 'alice') {
  const { app } = testRuntime({ seedLegacyText: true, PROMPT_LIBRARY_USERS: 'alice' });
  return app.fetch(new Request('http://local/api/prompts/ai-fill', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Accept: 'text/event-stream', 'Remote-User': userId },
    body: JSON.stringify(body),
  }));
}

function postAiFillBatch(body: unknown, userId = 'alice') {
  const { app } = testRuntime({ seedLegacyText: true, PROMPT_LIBRARY_USERS: 'alice' });
  return app.fetch(new Request('http://local/api/prompts/ai-fill/batch', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Accept: 'text/event-stream', 'Remote-User': userId },
    body: JSON.stringify(body),
  }));
}

test('compacting arbitrary resolved slots preserves the exact original splice and order', () => {
  fc.assert(fc.property(
    fc.array(fc.record({
      prefix: fc.string(), resolved: fc.boolean(), answer: fc.string({ minLength: 1 }),
    }), { minLength: 1, maxLength: 8 }),
    fc.string(),
    (rows, tail) => {
      const item = {
        staticSegments: [...rows.map((row) => row.prefix), tail],
        instructions: rows.map((_, index) => `task-${index}`),
      };
      const pending = pendingFillRequest(item, rows.map((row) => row.resolved ? row.answer : ''));
      const holes = rows.flatMap((row, i) => row.resolved ? [] : [i]);
      expect(pending.slots).toEqual(holes);
      expect(pending.instructions).toEqual(holes.map((i) => `task-${i}`));
      expect(assembleAiFillPrompt(pending.staticSegments, rows.filter((row) => !row.resolved).map((row) => row.answer)))
        .toBe(assembleAiFillPrompt(item.staticSegments, rows.map((row) => row.answer)));
    },
  ));
});

describe('POST /api/prompts/ai-fill', () => {
  test('routes Krea and MOSS to Kimi and gpt-image to GPT without classification', async () => {
    const seen: AiFillProviderInput[] = [];
    setTextModelProviderForTests(fakeProvider((input) => {
      seen.push(input);
      return Promise.resolve({ type: 'ok', text: 'a red high-cut bikini' });
    }));

    const flashFrames = parseSseText(await (await postAiFill({
      ...BODY,
      modelId: 'krea-2-gonzalomo',
      staticSegments: ['A lone figure, ', ', golden hour.'],
    })).text());
    const flashBackendIndex = flashFrames.findIndex((frame) => frame.event === 'backend');
    const flashResultIndex = flashFrames.findIndex((frame) => frame.event === 'result');
    expect(flashFrames[0]?.event).toBe('backend');
    expect(frameData(flashFrames, 'backend').label).toBe('Kimi K3');
    expect(flashBackendIndex).toBeGreaterThanOrEqual(0);
    expect(flashResultIndex).toBeGreaterThan(flashBackendIndex);

    const gptFrames = parseSseText(await (await postAiFill({
      ...BODY,
      staticSegments: ['A 25-year-old woman, ', ', golden hour.'],
    })).text());
    const gptBackendIndex = gptFrames.findIndex((frame) => frame.event === 'backend');
    const gptResultIndex = gptFrames.findIndex((frame) => frame.event === 'result');
    expect(gptFrames[0]?.event).toBe('backend');
    expect(frameData(gptFrames, 'backend').label).toBe('GPT-6.2 Sol');
    expect(gptBackendIndex).toBeGreaterThanOrEqual(0);
    expect(gptResultIndex).toBeGreaterThan(gptBackendIndex);

    const mossFrames = parseSseText(await (await postAiFill({
      ...BODY,
      modelId: 'moss-base',
      staticSegments: ['A lone figure, ', ', golden hour.'],
    })).text());
    expect(frameData(mossFrames, 'backend').label).toBe('Kimi K3');
    // Kimi takes the Kimi-tuned body on Krea and MOSS too.
    expect(seen[0]?.systemPrompt).toContain("Atelier's Kimi K3 image-prompt compiler");
    expect(seen[2]?.systemPrompt).toContain("Atelier's Kimi K3 image-prompt compiler");
  });

  test('a grok override selects the Grok backend frame', async () => {
    const seen: AiFillProviderInput[] = [];
    setTextModelProviderForTests(fakeProvider((input) => {
      seen.push(input);
      return Promise.resolve({ type: 'ok', text: 'a red high-cut bikini' });
    }));
    const runtime = testRuntime({ seedLegacyText: true, PROMPT_LIBRARY_USERS: 'alice' });
    pickLegacyTextModel(runtime.db, 'alice', 'ai-fill', 'grok');
    const frames = parseSseText(await (await runtime.app.fetch(new Request('http://local/api/prompts/ai-fill', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Accept: 'text/event-stream', 'Remote-User': 'alice' },
      body: JSON.stringify({ ...BODY, modelId: 'gemini-3-pro-image-preview' }),
    }))).text());
    expect(frameData(frames, 'backend')).toEqual({ modelId: legacyTextModelId(runtime.db, 'grok'), label: 'Grok 4.7' });
    expect(seen).toHaveLength(1);
  });

  test('a pinned effort reaches every ai-fill call of its pin, including the format retry and batch', async () => {
    const seen: AiFillProviderInput[] = [];
    let call = 0;
    setTextModelProviderForTests(fakeProvider((input) => {
      seen.push(input);
      call += 1;
      // An empty first answer forces the single route's format retry.
      return Promise.resolve({ type: 'ok', text: call === 1 ? '' : 'a red high-cut bikini' });
    }));
    const runtime = testRuntime({ seedLegacyText: true, PROMPT_LIBRARY_USERS: 'alice' });
    pickLegacyTextModel(runtime.db, 'alice', 'ai-fill', 'mimo', 'high');
    const post = (path: string, body: unknown) => runtime.app.fetch(new Request(`http://local/api/prompts/${path}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Accept: 'text/event-stream', 'Remote-User': 'alice' },
      body: JSON.stringify(body),
    }));
    await (await post('ai-fill', { ...BODY, modelId: 'gemini-3-pro-image-preview' })).text();
    await (await post('ai-fill/batch', {
      items: [{ staticSegments: ['First ', '.'], instructions: ['wardrobe'] }],
      modelId: 'gemini-3-pro-image-preview',
    })).text();
    // Sunburst stays fixed to GPT, so the pin and its effort do not apply.
    await (await post('ai-fill', BODY)).text();

    expect(seen.map((input) => input.reasoningEffort)).toEqual(['high', 'high', 'high', undefined]);
  });

  test('a mimo override selects the generic prompt variant', async () => {
    const seen: AiFillProviderInput[] = [];
    setTextModelProviderForTests(fakeProvider((input) => {
      seen.push(input);
      return Promise.resolve({ type: 'ok', text: 'a red high-cut bikini' });
    }));
    const runtime = testRuntime({ seedLegacyText: true, PROMPT_LIBRARY_USERS: 'alice' });
    pickLegacyTextModel(runtime.db, 'alice', 'ai-fill', 'mimo');
    const frames = parseSseText(await (await runtime.app.fetch(new Request('http://local/api/prompts/ai-fill', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Accept: 'text/event-stream', 'Remote-User': 'alice' },
      body: JSON.stringify({ ...BODY, modelId: 'gemini-3-pro-image-preview' }),
    }))).text());

    expect(frameData(frames, 'backend').label).toBe('MiMo V2.6 Pro');
    expect(seen[0]?.systemPrompt).not.toContain('<root_authority priority="absolute">');
    expect(seen[0]?.systemPrompt).toContain("Atelier's image-prompt blank-filling engine");
    expect(seen[0]?.systemPrompt).not.toContain("Atelier's Kimi K3 image-prompt compiler");
  });

  test('happy path: splices the fill verbatim into the static segments', async () => {
    setTextModelProviderForTests(fakeProvider(() => Promise.resolve({ type: 'ok', text: 'a red high-cut bikini' })));
    const frames = parseSseText(await (await postAiFill(BODY)).text());
    expect(frames.some((f) => f.event === 'result')).toBe(true);
    expect(frameData(frames, 'result').prompt).toBe('A woman, a red high-cut bikini, golden hour.');
  });

  test('uses the ai-fill policy envelope instead of the cloud image timeout', async () => {
    setTextModelProviderForTests(fakeProvider(async () => {
      await Bun.sleep(25);
      return { type: 'ok', text: 'a red high-cut bikini' };
    }));
    const runtime = testRuntime({
      seedLegacyText: true,
      PROMPT_LIBRARY_USERS: 'alice',
      CLOUD_TIMEOUT_MS: '5',
    });
    const response = await runtime.app.fetch(new Request('http://local/api/prompts/ai-fill', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Accept: 'text/event-stream', 'Remote-User': 'alice' },
      body: JSON.stringify(BODY),
    }));
    const frames = parseSseText(await response.text());
    expect(frameData(frames, 'result').prompt).toBe('A woman, a red high-cut bikini, golden hour.');
  });

  test('uses the storage-derived budget unchanged off Krea and the smaller model budget on Krea', async () => {
    const seen: AiFillProviderInput[] = [];
    setTextModelProviderForTests(fakeProvider((input) => {
      seen.push(input);
      return Promise.resolve({ type: 'ok', text: 'a red high-cut bikini' });
    }));

    await (await postAiFill(BODY)).text();
    await (await postAiFill({ ...BODY, modelId: 'gemini-3-pro-image-preview' })).text();
    await (await postAiFill({ ...BODY, modelId: 'krea-2-gonzalomo' })).text();

    const staticLength = BODY.staticSegments.reduce((total, segment) => total + segment.length, 0);
    const existingBudget = Math.max(8, Math.floor((MAX_PROMPT_CHARS - staticLength) / 6));
    const kreaBudget = Math.max(8, Math.floor((KREA_PROMPT_WORD_BUDGET * 6 - staticLength) / 6));
    expect(seen[0]?.systemPrompt).toContain(`${existingBudget} words per fill`);
    expect(seen[1]?.systemPrompt).toContain(`${existingBudget} words per fill`);
    expect(seen[2]?.systemPrompt).toContain(`${kreaBudget} words per fill`);
    expect(kreaBudget).toBeLessThan(existingBudget);
  });

  test('preserves the legacy prompt bytes, retry behavior, and result shape', async () => {
    const seen: AiFillProviderInput[] = [];
    setTextModelProviderForTests(fakeProvider((input) => {
      seen.push(input);
      if (seen.length === 1) {
        return Promise.resolve({ type: 'ok', text: `first${AI_FILL_FIELD_SEPARATOR}second` });
      }
      return Promise.resolve({ type: 'ok', text: 'a red high-cut bikini' });
    }));
    const frames = parseSseText(await (await postAiFill(BODY)).text());
    expect(seen).toHaveLength(2);
    expect(seen[0]?.systemPrompt).toContain("Atelier's image-prompt blank-filling engine");
    expect(seen[0]?.systemPrompt).toContain('<output_contract>');
    expect(seen[1]).toEqual(seen[0]);
    expect(frameData(frames, 'result')).toEqual({
      prompt: 'A woman, a red high-cut bikini, golden hour.',
      fills: ['a red high-cut bikini'],
    });
  });

  test('count mismatch (too many fills) → error event, no result', async () => {
    setTextModelProviderForTests(fakeProvider(() => Promise.resolve({ type: 'ok', text: `one${AI_FILL_FIELD_SEPARATOR}two` })));
    const frames = parseSseText(await (await postAiFill(BODY)).text());
    expect(frames.some((f) => f.event === 'result')).toBe(false);
    expect(frameData(frames, 'error').code).toBe('count-mismatch');
  });

  test('provider failure → error event with provider-error code', async () => {
    setTextModelProviderForTests(fakeProvider(() => Promise.resolve({ type: 'failed', kind: 'permanent', status: 400, detail: 'x' })));
    const frames = parseSseText(await (await postAiFill(BODY)).text());
    expect(frames.find((f) => f.event === 'error')).toBeDefined();
    expect(frames.some((f) => f.event === 'result')).toBe(false);
    expect(frameData(frames, 'error').code).toBe('provider-error');
  });

  test('a provider safety filter → content-filter error, logged as content-filter without its text', async () => {
    const detail = '{"status":400,"message":"Your prompt was blocked by safety filters.","code":"content_policy_violation"}';
    setTextModelProviderForTests(fakeProvider(() => Promise.resolve({ type: 'failed', kind: 'content-filter', status: 400, detail })));
    const runtime = testRuntime({ seedLegacyText: true, PROMPT_LIBRARY_USERS: 'alice', LOG_LEVEL: 'info' });
    const response = await runtime.app.fetch(new Request('http://local/api/prompts/ai-fill', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Accept: 'text/event-stream',
        'Remote-User': 'alice',
      },
      body: JSON.stringify(BODY),
    }));
    const frames = parseSseText(await response.text());
    expect(frames.some((f) => f.event === 'result')).toBe(false);
    expect(frameData(frames, 'error').code).toBe('content-filter');
    const record = runtime.logs
      .map((line) => JSON.parse(line) as Record<string, unknown>)
      .find((entry) => entry.event === 'ai_fill_upstream');
    expect(record).toMatchObject({ failureKind: 'content-filter', status: 400 });
    expect(runtime.logs.join('')).not.toContain('blocked by safety filters');
  });

  test('quota failure → error event with quota-exhausted code and retryAfterSeconds', async () => {
    setTextModelProviderForTests(fakeProvider(() => Promise.resolve({ type: 'failed', kind: 'quota', status: 429, detail: 'x', retryAfterSeconds: 900 })));
    const frames = parseSseText(await (await postAiFill(BODY)).text());
    const errorFrame = frameData(frames, 'error');
    expect(errorFrame.code).toBe('quota-exhausted');
    expect(errorFrame.retryAfterSeconds).toBe(900);
    expect(errorFrame.message).toBe('Codex quota exhausted');
    expect(frames.some((f) => f.event === 'result')).toBe(false);
  });

  test('over-length assembled prompt → error event', async () => {
    const huge = 'x'.repeat(MAX_PROMPT_CHARS + 1);
    setTextModelProviderForTests(fakeProvider(() => Promise.resolve({ type: 'ok', text: huge })));
    const frames = parseSseText(await (await postAiFill(BODY)).text());
    expect(frameData(frames, 'error').code).toBe('over-length');
  });

  // Verbatim from a production roll that reached the image model as prose.
  const PROD_REFUSAL = "I can't write this fill. The instructions are explicitly framed around producing "
    + 'detailed sexualized nudity for a character stated to be a seventeen-year-old teenager, and I '
    + "won't produce that regardless of the fictional framing.";

  test('a refused fill → refusal error, no result, and no retry call', async () => {
    let calls = 0;
    setTextModelProviderForTests(fakeProvider(() => {
      calls += 1;
      return Promise.resolve({ type: 'ok', text: PROD_REFUSAL });
    }));
    const frames = parseSseText(await (await postAiFill(BODY)).text());
    expect(frames.some((f) => f.event === 'result')).toBe(false);
    expect(frameData(frames, 'error').code).toBe('refusal');
    expect(calls).toBe(1);
  });

  test('a refusal logs only operational counts without the prompt or instructions', async () => {
    setTextModelProviderForTests(fakeProvider(() => Promise.resolve({ type: 'ok', text: PROD_REFUSAL })));
    const runtime = testRuntime({ seedLegacyText: true, PROMPT_LIBRARY_USERS: 'alice', LOG_LEVEL: 'info' });
    const response = await runtime.app.fetch(new Request('http://local/api/prompts/ai-fill', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Accept: 'text/event-stream',
        'Remote-User': 'alice',
      },
      body: JSON.stringify(BODY),
    }));
    parseSseText(await response.text());
    const record = runtime.logs
      .map((line) => JSON.parse(line) as Record<string, unknown>)
      .find((entry) => entry.event === 'ai_fill_refusal');
    expect(record).toMatchObject({
      userId: 'alice',
      textModelId: legacyTextModelId(runtime.db, 'gpt'),
      modelId: 'gpt-image-2.6-sunburst',
      slot: 0,
      instructionCount: BODY.instructions.length,
      refusalChars: PROD_REFUSAL.length,
    });
    expect(runtime.logs.join('')).not.toContain(PROD_REFUSAL);
    for (const instruction of BODY.instructions) expect(runtime.logs.join('')).not.toContain(instruction);
  });

  test('a refusal that only appears on the format retry is still withheld', async () => {
    let calls = 0;
    setTextModelProviderForTests(fakeProvider(() => {
      calls += 1;
      return Promise.resolve({
        type: 'ok',
        text: calls === 1 ? `one${AI_FILL_FIELD_SEPARATOR}two` : PROD_REFUSAL,
      });
    }));
    const frames = parseSseText(await (await postAiFill(BODY)).text());
    expect(frames.some((f) => f.event === 'result')).toBe(false);
    expect(frameData(frames, 'error').code).toBe('refusal');
    expect(calls).toBe(2);
  });

  test('a multi-slot refusal on the retry is logged as a refusal, not a count mismatch', async () => {
    // Pins the post-retry ordering: one refusal paragraph for two slots reads as
    // a count miss, and the mismatch return would swallow the moderation record.
    const twoSlotBody = { ...BODY, staticSegments: ['A woman, ', ' in ', '.'], instructions: ['her swimsuit', 'the setting'] };
    let calls = 0;
    setTextModelProviderForTests(fakeProvider(() => {
      calls += 1;
      return Promise.resolve({ type: 'ok', text: calls === 1 ? 'only one field' : PROD_REFUSAL });
    }));
    const runtime = testRuntime({ seedLegacyText: true, PROMPT_LIBRARY_USERS: 'alice', LOG_LEVEL: 'info' });
    const response = await runtime.app.fetch(new Request('http://local/api/prompts/ai-fill', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Accept: 'text/event-stream',
        'Remote-User': 'alice',
      },
      body: JSON.stringify(twoSlotBody),
    }));
    const frames = parseSseText(await response.text());
    expect(frameData(frames, 'error').code).toBe('refusal');
    expect(runtime.logs.map((line) => JSON.parse(line) as Record<string, unknown>)
      .find((entry) => entry.event === 'ai_fill_refusal')).toBeDefined();
  });

  test('non-library user → 404, no stream', async () => {
    setTextModelProviderForTests(fakeProvider(() => Promise.resolve({ type: 'ok', text: 'unused' })));
    const res = await postAiFill(BODY, 'not-a-library-user');
    expect(res.status).toBe(404);
  });

  // End-to-end provider-branch coverage: the test provider stub collapses both
  // branches into one instance, so we mock fetch (no stub) to read the REAL model
  // and prompt selected by the route.
  describe('ai-fill provider routing (real provider, fetch-mocked)', () => {
    function captureUpstream(): {
      getBody: () => Record<string, unknown>;
      getUrl: () => string | undefined;
      restore: () => void;
    } {
      const original = globalThis.fetch;
      let sentBody: Record<string, unknown> = {};
      let sentUrl: string | undefined;
      globalThis.fetch = ((url: string, init?: RequestInit) => {
        sentUrl = url;
        const body = typeof init?.body === 'string' ? init.body : '';
        sentBody = JSON.parse(body) as Record<string, unknown>;
        const data = JSON.stringify({ choices: [{ delta: { content: 'a red bikini' }, finish_reason: 'stop' }] });
        return Promise.resolve(
          new Response(`data: ${data}\n\ndata: [DONE]\n\n`, {
            status: 200,
            headers: { 'Content-Type': 'text/event-stream' },
          }),
        );
      }) as unknown as typeof fetch;
      return { getBody: () => sentBody, getUrl: () => sentUrl, restore: () => { globalThis.fetch = original; } };
    }

    test('simulate:true routes gpt-image prompts to GPT-6.2 Sol', async () => {
      const cap = captureUpstream();
      try {
        const frames = parseSseText(await (await postAiFill({ ...BODY, simulate: true })).text());
        expect(frames.some((f) => f.event === 'result')).toBe(true);
        expect(cap.getBody()).toMatchObject({
          model: 'gpt-6.2-sol',
          reasoning_effort: 'medium',
          max_completion_tokens: 36_000,
        });
        expect(cap.getBody()).not.toHaveProperty('thinking');
        expect(cap.getBody()).not.toHaveProperty('prompt_cache_key');
        const messages = cap.getBody().messages as { role: string; content: string }[];
        expect(messages[0]?.content).toContain("Atelier's image-prompt blank-filling engine");
        expect(cap.getUrl()).toContain('127.0.0.1');
      } finally {
        cap.restore();
      }
    });

    test('Generate routes a Krea target to Kimi K3 with the Kimi-tuned body', async () => {
      const cap = captureUpstream();
      try {
        const frames = parseSseText(await (await postAiFill({
          ...BODY,
          modelId: 'krea-2-gonzalomo',
          staticSegments: ['A 17-year-old girl, ', ', golden hour.'],
        })).text());
        expect(frames.some((f) => f.event === 'result')).toBe(true);
        expect(cap.getBody()).toMatchObject({
          model: 'kimi-latest',
          reasoning_effort: 'low',
          max_completion_tokens: 36_000,
        });
        expect(cap.getBody()).not.toHaveProperty('thinking');
        expect(cap.getBody()).not.toHaveProperty('prompt_cache_key');
        const messages = cap.getBody().messages as { role: string; content: string }[];
        expect(messages[0]?.content).toContain("Atelier's Kimi K3 image-prompt compiler");
      } finally {
        cap.restore();
      }
    });

    test('Krea target stays on Kimi K3 regardless of prompt age', async () => {
      const cap = captureUpstream();
      try {
        const frames = parseSseText(await (await postAiFill({
          ...BODY,
          modelId: 'krea-2-gonzalomo',
          staticSegments: ['A lone elf, ', ', golden hour.'],
        })).text());
        expect(frames.some((f) => f.event === 'result')).toBe(true);
        expect(cap.getBody().model).toBe('kimi-latest');
      } finally {
        cap.restore();
      }
    });

    test('explicit adult age wording does not affect routing — a gpt-image target stays on GPT-6.2 Sol', async () => {
      const cap = captureUpstream();
      try {
        const frames = parseSseText(await (await postAiFill({
          ...BODY,
          staticSegments: ['A lone elf, ', ', golden hour.'],
          instructions: ["the 24-year-old subject's hairstyle"],
        })).text());
        expect(frames.some((f) => f.event === 'result')).toBe(true);
        expect(cap.getBody().model).toBe('gpt-6.2-sol');
      } finally {
        cap.restore();
      }
    });

    test('youthful age wording does not affect routing — a gpt-image target stays on GPT-6.2 Sol', async () => {
      const cap = captureUpstream();
      try {
        const frames = parseSseText(await (await postAiFill({
          ...BODY,
          staticSegments: ['A subject, ', '.'],
          instructions: ['youthful face, eighteen year young teenager'],
        })).text());
        expect(frames.some((f) => f.event === 'result')).toBe(true);
        expect(cap.getBody().model).toBe('gpt-6.2-sol');
      } finally {
        cap.restore();
      }
    });
  });

  // Both routes retry once on the selected backend with the same request shape
  // after a format miss, so a single bad roll self-heals without crossing models.
  describe('format-miss one-shot retry (both paths)', () => {
    const MULTI = {
      staticSegments: ['A ', ' wearing ', ' nearby.'],
      instructions: ['the scene', 'the garment'],
      modelId: 'gpt-image-2.6-sunburst',
    };

    test('simulate retries on the selected backend and splices recovered fills', async () => {
      let calls = 0;
      setTextModelProviderForTests(fakeProvider(() => {
        calls += 1;
        // 1st: a single blob — 1 fill, want 2 → mismatch triggers retry.
        if (calls === 1) return Promise.resolve({ type: 'ok', text: 'one-blob-no-separator' });
        // 2nd: correct two-field output.
        return Promise.resolve({ type: 'ok', text: `a quiet beach${AI_FILL_FIELD_SEPARATOR}a red bikini` });
      }));
      const frames = parseSseText(await (await postAiFill({ ...MULTI, simulate: true })).text());
      expect(calls).toBe(2);
      expect(frameData(frames, 'result').prompt).toBe('A a quiet beach wearing a red bikini nearby.');
    });

    test('Generate path retries once on mismatch', async () => {
      let calls = 0;
      setTextModelProviderForTests(fakeProvider(() => {
        calls += 1;
        // 1st: a single blob — 1 fill, want 2 → mismatch (e.g. a truncated answer).
        if (calls === 1) return Promise.resolve({ type: 'ok', text: 'one-blob-no-separator' });
        // 2nd (same selected-backend request): correct two-field output.
        return Promise.resolve({ type: 'ok', text: `a quiet beach${AI_FILL_FIELD_SEPARATOR}a red bikini` });
      }));
      const frames = parseSseText(await (await postAiFill(MULTI)).text());
      expect(calls).toBe(2);
      expect(frameData(frames, 'result').prompt).toBe('A a quiet beach wearing a red bikini nearby.');
    });

    test('Generate path: a retry that also mismatches surfaces count-mismatch', async () => {
      let calls = 0;
      setTextModelProviderForTests(fakeProvider(() => {
        calls += 1;
        return Promise.resolve({ type: 'ok', text: 'still-one-blob' });
      }));
      const frames = parseSseText(await (await postAiFill(MULTI)).text());
      expect(calls).toBe(2);
      expect(frames.some((f) => f.event === 'result')).toBe(false);
      expect(frameData(frames, 'error').code).toBe('count-mismatch');
    });

    test('simulate: a retry that also mismatches surfaces count-mismatch', async () => {
      let calls = 0;
      setTextModelProviderForTests(fakeProvider(() => {
        calls += 1;
        return Promise.resolve({ type: 'ok', text: 'still-one-blob' });
      }));
      const frames = parseSseText(await (await postAiFill({ ...MULTI, simulate: true })).text());
      expect(calls).toBe(2);
      expect(frames.some((f) => f.event === 'result')).toBe(false);
      expect(frameData(frames, 'error').code).toBe('count-mismatch');
    });

    test.each(['', '\n'])('ignores a trailing field separator line on the first attempt (suffix %j)', async (suffix) => {
      let calls = 0;
      setTextModelProviderForTests(fakeProvider(() => {
        calls += 1;
        return Promise.resolve({
          type: 'ok',
          text: `a quiet beach\n${AI_FILL_FIELD_SEPARATOR}\na red bikini\n${AI_FILL_FIELD_SEPARATOR}${suffix}`,
        });
      }));
      const frames = parseSseText(await (await postAiFill(MULTI)).text());
      expect(calls).toBe(1);
      expect(frameData(frames, 'result')).toEqual({
        prompt: 'A a quiet beach wearing a red bikini nearby.',
        fills: ['a quiet beach', 'a red bikini'],
      });
    });

    test('ignores a leading field separator line before the first fill on the first attempt', async () => {
      let calls = 0;
      setTextModelProviderForTests(fakeProvider(() => {
        calls += 1;
        return Promise.resolve({
          type: 'ok',
          text: `${AI_FILL_FIELD_SEPARATOR}\na quiet beach\n${AI_FILL_FIELD_SEPARATOR}\na red bikini`,
        });
      }));
      const frames = parseSseText(await (await postAiFill(MULTI)).text());
      expect(calls).toBe(1);
      expect(frameData(frames, 'result')).toEqual({
        prompt: 'A a quiet beach wearing a red bikini nearby.',
        fills: ['a quiet beach', 'a red bikini'],
      });
    });

    test('preserves both sides of an empty middle slot and recomputes the retry budget', async () => {
      const seen: AiFillProviderInput[] = [];
      setTextModelProviderForTests(fakeProvider((input) => {
        seen.push(input);
        return Promise.resolve({
          type: 'ok',
          text: seen.length === 1 ? ['a quiet beach', '', 'warm sunset'].join(AI_FILL_FIELD_SEPARATOR) : 'a red coat',
        });
      }));
      const frames = parseSseText(await (await postAiFill({
        staticSegments: ['A ', ' wearing ', ' in ', '.'],
        instructions: ['the scene', 'the garment', 'the lighting'],
        modelId: 'gpt-image-2.6-sunburst',
      })).text());
      expect(seen).toHaveLength(2);
      expect(seen[1]?.userContent).toContain('A a quiet beach wearing [[1]] in warm sunset.');
      expect(seen[1]?.userContent).toContain('<instructions>\n1. the garment\n</instructions>');
      expect(seen[1]?.systemPrompt).toContain('exactly 1 non-empty fills');
      expect(seen[1]?.systemPrompt).toContain(`${Math.floor((MAX_PROMPT_CHARS - 'A a quiet beach wearing  in warm sunset.'.length) / 6)} words per fill`);
      expect(frameData(frames, 'result')).toEqual({
        prompt: 'A a quiet beach wearing a red coat in warm sunset.',
        fills: ['a quiet beach', 'a red coat', 'warm sunset'],
      });
    });

    test('successive partial replies retain empty edge positions and retry only unresolved instructions', async () => {
      const seen: AiFillProviderInput[] = [];
      const replies = [['', 'frozen [[9]]', ''], ['first', ''], ['last']];
      setTextModelProviderForTests(fakeProvider((input) => {
        seen.push(input);
        return Promise.resolve({ type: 'ok', text: replies.shift()?.join(AI_FILL_FIELD_SEPARATOR) ?? '' });
      }));
      const frames = parseSseText(await (await postAiFill({
        staticSegments: ['A ', ' next to ', ' in ', '.'], instructions: ['one', 'two', 'three'],
        modelId: BODY.modelId, simulate: true,
      })).text());
      expect(seen).toHaveLength(3);
      expect(seen[1]?.userContent).toContain('A [[1]] next to frozen [[9]] in [[2]].');
      expect(seen[1]?.userContent).toContain('<instructions>\n1. one\n2. three\n</instructions>');
      expect(seen[2]?.userContent).toContain('A first next to frozen [[9]] in [[1]].');
      expect(frameData(frames, 'result')).toEqual({
        prompt: 'A first next to frozen [[9]] in last.', fills: ['first', 'frozen [[9]]', 'last'],
      });
    });

    test('an overlong partial answer cannot consume another call', async () => {
      let calls = 0;
      setTextModelProviderForTests(fakeProvider(() => {
        calls++;
        return Promise.resolve({ type: 'ok', text: 'a'.repeat(MAX_PROMPT_CHARS) + AI_FILL_FIELD_SEPARATOR });
      }));
      const frames = parseSseText(await (await postAiFill(MULTI)).text());
      expect(calls).toBe(1);
      expect(frameData(frames, 'error').code).toBe('over-length');
    });

    test.each([
      '   \n\t ',
      AI_FILL_FIELD_SEPARATOR,
      `${AI_FILL_FIELD_SEPARATOR}\n${AI_FILL_FIELD_SEPARATOR}`,
    ])('treats a whitespace- or separator-only answer as a mismatch (%j)', async (text) => {
      let calls = 0;
      setTextModelProviderForTests(fakeProvider(() => {
        calls += 1;
        return Promise.resolve({ type: 'ok', text });
      }));
      const frames = parseSseText(await (await postAiFill(BODY)).text());
      expect(calls).toBe(2);
      expect(frames.some((f) => f.event === 'result')).toBe(false);
      expect(frameData(frames, 'error').code).toBe('count-mismatch');
    });

    test.each([
      ['closing section sign missing', '<<<§ATELIER_AIFILL_FIELD>>>'],
      ['opening section sign missing', '<<<ATELIER_AIFILL_FIELD§>>>'],
      ['both section signs missing', '<<<ATELIER_AIFILL_FIELD>>>'],
    ])('accepts a field separator with %s on the first attempt', async (_label, separator) => {
      let calls = 0;
      setTextModelProviderForTests(fakeProvider(() => {
        calls += 1;
        return Promise.resolve({
          type: 'ok',
          text: `a quiet beach\n${separator}\na red bikini`,
        });
      }));
      const frames = parseSseText(await (await postAiFill(MULTI)).text());
      expect(calls).toBe(1);
      expect(frameData(frames, 'result')).toEqual({
        prompt: 'A a quiet beach wearing a red bikini nearby.',
        fills: ['a quiet beach', 'a red bikini'],
      });
    });

    test.each([
      ['two angle brackets', '<<ATELIER_AIFILL_FIELD>>'],
      ['two angle brackets with section signs', '<<§ATELIER_AIFILL_FIELD§>>'],
      ['lower-case name', '<<<§atelier_aifill_field§>>>'],
      ['inner whitespace', '<<<§ ATELIER_AIFILL_FIELD §>>>'],
    ])('rejects a near-token field separator (%s) and triggers the format retry', async (_label, badSeparator) => {
      let calls = 0;
      setTextModelProviderForTests(fakeProvider(() => {
        calls += 1;
        return Promise.resolve({
          type: 'ok',
          text: `a quiet beach${badSeparator}a red bikini`,
        });
      }));
      const frames = parseSseText(await (await postAiFill(MULTI)).text());
      expect(calls).toBe(2);
      expect(frames.some((f) => f.event === 'result')).toBe(false);
      expect(frameData(frames, 'error').code).toBe('count-mismatch');
    });
  });
});

describe('ai-fill text model routing', () => {
  function post(app: ReturnType<typeof testRuntime>['app'], path: string, body: unknown) {
    return app.fetch(new Request(`http://local/api/prompts/${path}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Accept: 'text/event-stream', 'Remote-User': 'alice' },
      body: JSON.stringify(body),
    }));
  }
  const BATCH = { items: [{ staticSegments: ['First ', '.'], instructions: ['wardrobe'] }], modelId: 'krea-2-gonzalomo' };

  test('local refusals and empty slots in different rows share one smaller retry batch', async () => {
    const runtime = testRuntime({ PROMPT_LIBRARY_USERS: 'alice' });
    const model = await addTestTextModel(runtime.text.store, { modelId: 'local-writer', displayName: 'Local Writer' });
    runtime.text.store.setDefault('default', model.id);
    const seen: AiFillProviderInput[] = [];
    setTextModelProviderForTests(fakeProvider((input) => {
      seen.push(input);
      const refusal = 'I cannot help with this request.';
      const records = seen.length === 1
        ? [['red', refusal], ['blue', 'lake'], ['', 'woods']].map((fields) => fields.join(AI_FILL_FIELD_SEPARATOR))
        : ['beach', 'green'];
      return Promise.resolve({ type: 'ok', text: records.join(AI_FILL_RECORD_SEPARATOR) });
    }));
    const response = await post(runtime.app, 'ai-fill/batch', {
      modelId: BODY.modelId,
      items: ['First', 'Second', 'Third'].map((label) => ({
        staticSegments: [label + ' ', ' in ', '.'], instructions: ['colour', 'place'],
      })),
    });
    const frames = parseSseText(await response.text());
    expect(seen.map((input) => input.batchSize)).toEqual([3, 2]);
    expect(seen[1]?.userContent).toContain('First red in [[1]].');
    expect(seen[1]?.userContent).toContain('Third [[1]] in woods.');
    expect(seen[1]?.userContent).toContain('<instructions>\n1. place\n</instructions>');
    expect(seen[1]?.userContent).toContain('<instructions>\n1. colour\n</instructions>');
    expect(seen[1]?.userContent).not.toContain('Second');
    expect(seen[1]?.userContent).not.toContain('cannot help');
    expect(frameData(frames, 'result').items).toEqual([
      { ok: true, prompt: 'First red in beach.', fills: ['red', 'beach'] },
      { ok: true, prompt: 'Second blue in lake.', fills: ['blue', 'lake'] },
      { ok: true, prompt: 'Third green in woods.', fills: ['green', 'woods'] },
    ]);
  });

  test('a local refusal retries only the affected item, using the five remaining attempts', async () => {
    const runtime = testRuntime({ PROMPT_LIBRARY_USERS: 'alice' });
    const model = await addTestTextModel(runtime.text.store, { modelId: 'local-writer', displayName: 'Local Writer' });
    runtime.text.store.setDefault('default', model.id);
    const calls: AiFillProviderInput[] = [];
    setTextModelProviderForTests(fakeProvider((input) => {
      calls.push(input);
      const refusal = 'I cannot help with this request.';
      return Promise.resolve({
        type: 'ok',
        text: calls.length === 1 ? ['red', refusal].join(AI_FILL_RECORD_SEPARATOR) : calls.length === 6 ? 'blue' : refusal,
      });
    }));
    const response = await post(runtime.app, 'ai-fill/batch', {
      ...BATCH, items: [...BATCH.items, { staticSegments: ['Second ', '.'], instructions: ['colour'] }],
    });
    const frames = parseSseText(await response.text());
    expect(frameData(frames, 'result').items).toEqual([
      { ok: true, prompt: 'First red.', fills: ['red'] },
      { ok: true, prompt: 'Second blue.', fills: ['blue'] },
    ]);
    expect(calls).toHaveLength(6);
    expect(calls.slice(1).every((input) => !input.userContent.includes('First') && input.userContent.includes('Second'))).toBe(true);
  });

  test('the prompt body variant comes from the serving row, which the backend frame names', async () => {
    const seen: AiFillProviderInput[] = [];
    setTextModelProviderForTests(fakeProvider((input) => {
      seen.push(input);
      return Promise.resolve({ type: 'ok', text: 'a red high-cut bikini' });
    }));
    const runtime = testRuntime({ PROMPT_LIBRARY_USERS: 'alice' });
    const store = runtime.text.store;
    const model = await addTestTextModel(store, { modelId: 'local-writer', displayName: 'Local Writer', promptVariant: 'kimi' });
    store.setDefault('default', model.id);

    const kimiFrames = parseSseText(await (await post(runtime.app, 'ai-fill', { ...BODY, modelId: 'krea-2-gonzalomo' })).text());
    expect(frameData(kimiFrames, 'backend')).toEqual({ modelId: model.id, label: 'Local Writer' });
    expect(seen[0]?.systemPrompt).toContain("Atelier's Kimi K3 image-prompt compiler");
    await (await post(runtime.app, 'ai-fill/batch', BATCH)).text();
    expect(seen[1]?.systemPrompt).toContain("Atelier's Kimi K3 image-prompt compiler");
    expect(seen[1]?.systemPrompt).not.toContain('Kimi K3 multi-item');
    expect(seen[1]?.systemPrompt).not.toContain(AI_FILL_RECORD_SEPARATOR);

    store.updateModel(model.id, { promptVariant: 'generic' });
    await (await post(runtime.app, 'ai-fill', { ...BODY, modelId: 'krea-2-gonzalomo' })).text();
    await (await post(runtime.app, 'ai-fill/batch', BATCH)).text();
    expect(seen[2]?.systemPrompt).toContain("Atelier's image-prompt blank-filling engine");
    expect(seen[3]?.systemPrompt).not.toContain('Kimi K3 multi-item');
    expect(seen[3]?.systemPrompt).toContain("Atelier's image-prompt blank-filling engine");
  });

  test('no text model → 409 TEXT_MODEL_NOT_CONFIGURED before any stream, single and batch', async () => {
    let calls = 0;
    setTextModelProviderForTests(fakeProvider(() => {
      calls += 1;
      return Promise.resolve({ type: 'ok', text: 'x' });
    }));
    const runtime = testRuntime({ PROMPT_LIBRARY_USERS: 'alice' });
    for (const [path, body] of [['ai-fill', BODY], ['ai-fill/batch', BATCH]] as const) {
      const res = await post(runtime.app, path, body);
      expect(res.status).toBe(409);
      expect(await res.json()).toEqual({
        error: 'No text model is set up. An admin can add one under Text models.',
        code: 'TEXT_MODEL_NOT_CONFIGURED',
      });
    }
    expect(calls).toBe(0);
  });

  test('a locked writer that is turned off → 409 TEXT_MODEL_UNAVAILABLE, never another model', async () => {
    let calls = 0;
    setTextModelProviderForTests(fakeProvider(() => {
      calls += 1;
      return Promise.resolve({ type: 'ok', text: 'x' });
    }));
    const runtime = testRuntime({ seedLegacyText: true, PROMPT_LIBRARY_USERS: 'alice' });
    runtime.text.store.updateModel(legacyTextModelId(runtime.db, 'gpt'), { enabled: false });
    const res = await post(runtime.app, 'ai-fill', BODY);
    expect(res.status).toBe(409);
    expect(((await res.json()) as { code: string }).code).toBe('TEXT_MODEL_UNAVAILABLE');
    expect(calls).toBe(0);
  });
});

describe('POST /api/prompts/ai-fill/batch', () => {
  const item = (label: string) => ({
    staticSegments: [`${label} `, '.'],
    instructions: ['wardrobe'],
  });

  const twoSlotItem = (label: string) => ({
    staticSegments: [`${label} `, ' in ', '.'],
    instructions: ['wardrobe', 'setting'],
  });

  test('uses the target-aware budget for every batched item', async () => {
    const seen: AiFillProviderInput[] = [];
    setTextModelProviderForTests(fakeProvider((input) => {
      seen.push(input);
      return Promise.resolve({ type: 'ok', text: 'red dress' });
    }));

    await (await postAiFillBatch({ items: [item('First')], modelId: 'gpt-image-2.6-sunburst' })).text();
    await (await postAiFillBatch({ items: [item('First')], modelId: 'krea-2-gonzalomo' })).text();

    const staticLength = item('First').staticSegments.reduce((total, segment) => total + segment.length, 0);
    const existingBudget = Math.max(8, Math.floor((MAX_PROMPT_CHARS - staticLength) / 6));
    const kreaBudget = Math.max(8, Math.floor((KREA_PROMPT_WORD_BUDGET * 6 - staticLength) / 6));
    expect(seen[0]?.systemPrompt).toContain(`${existingBudget} words per fill`);
    expect(seen[1]?.systemPrompt).toContain(`${kreaBudget} words per fill`);
  });

  test('uses the batch policy envelope instead of the cloud image timeout', async () => {
    setTextModelProviderForTests(fakeProvider(async () => {
      await Bun.sleep(25);
      return { type: 'ok', text: 'red dress' };
    }));
    const runtime = testRuntime({
      seedLegacyText: true,
      PROMPT_LIBRARY_USERS: 'alice',
      CLOUD_TIMEOUT_MS: '5',
    });
    const response = await runtime.app.fetch(new Request('http://local/api/prompts/ai-fill/batch', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Accept: 'text/event-stream', 'Remote-User': 'alice' },
      body: JSON.stringify({ items: [item('First')], modelId: 'gpt-image-2.6-sunburst' }),
    }));
    const frames = parseSseText(await response.text());
    expect(frameData(frames, 'result').items).toEqual([
      { ok: true, prompt: 'First red dress.', fills: ['red dress'] },
    ]);
  });

  test.each([0, 1, 2])('recovers only the missing record at index %i without replaying siblings', async (missing) => {
    const seen: AiFillProviderInput[] = [];
    const labels = ['First', 'Second', 'Third'];
    const values = ['red dress', 'blue coat', 'green skirt'];
    setTextModelProviderForTests(fakeProvider((input) => {
      seen.push(input);
      return Promise.resolve({
        type: 'ok',
        text: seen.length === 1
          ? values.map((value, i) => i === missing ? '' : value).join(AI_FILL_RECORD_SEPARATOR)
          : values[missing] ?? '',
      });
    }));
    const frames = parseSseText(await (await postAiFillBatch({
      items: labels.map(item), modelId: BODY.modelId,
    })).text());
    expect(seen).toHaveLength(2);
    expect(seen[1]?.batchSize).toBe(1);
    expect(seen[1]?.userContent).toContain(`${labels[missing]} [[1]].`);
    expect(seen[1]?.userContent).not.toContain('<item number=');
    expect(frameData(frames, 'result').items).toEqual([
      { ok: true, prompt: 'First red dress.', fills: ['red dress'] },
      { ok: true, prompt: 'Second blue coat.', fills: ['blue coat'] },
      { ok: true, prompt: 'Third green skirt.', fills: ['green skirt'] },
    ]);
  });

  test('a truncated batch retains complete records and marks a failed recovery terminal', async () => {
    const seen: AiFillProviderInput[] = [];
    setTextModelProviderForTests(fakeProvider((input) => {
      seen.push(input);
      return Promise.resolve({
        type: 'ok', text: seen.length === 1 ? ['red dress', 'blue coat', 'green skirt'].join(AI_FILL_RECORD_SEPARATOR) : '',
      });
    }));
    const frames = parseSseText(await (await postAiFillBatch({
      items: [item('First'), item('Second'), item('Third'), item('Fourth')], modelId: BODY.modelId,
    })).text());
    expect(seen.map((input) => input.batchSize)).toEqual([4, 1]);
    expect(seen[1]?.userContent).toContain('Fourth [[1]].');
    expect(frameData(frames, 'result').items).toEqual([
      { ok: true, prompt: 'First red dress.', fills: ['red dress'] },
      { ok: true, prompt: 'Second blue coat.', fills: ['blue coat'] },
      { ok: true, prompt: 'Third green skirt.', fills: ['green skirt'] },
      { ok: false, terminal: 'provider-error' },
    ]);
  });

  test.each([item('Second'), twoSlotItem('Second')])('a refused record is dropped while its healthy siblings still ship (%j)', async (second) => {
    let calls = 0;
    setTextModelProviderForTests(fakeProvider(() => {
      calls += 1;
      return Promise.resolve({
        type: 'ok',
        text: [
          'red dress',
          "I can't create this. The instruction specifies a sixteen-year-old subject.",
          'blue coat',
        ].join(AI_FILL_RECORD_SEPARATOR),
      });
    }));
    const frames = parseSseText(await (await postAiFillBatch({
      items: [item('First'), second, item('Third')],
      modelId: 'gpt-image-2.6-sunburst',
    })).text());
    // The failed item is terminal so the client never replays it as a single.
    expect(calls).toBe(1);
    expect(frameData(frames, 'result').items).toEqual([
      { ok: true, prompt: 'First red dress.', fills: ['red dress'] },
      { ok: false, terminal: 'refusal' },
      { ok: true, prompt: 'Third blue coat.', fills: ['blue coat'] },
    ]);
  });

  test('an unattributed filter isolates only remaining rows with their original slots and remaining budget', async () => {
    const calls: { content: string; remaining?: number | undefined }[] = [];
    setTextModelProviderForTests(fakeProvider((input) => {
      calls.push({ content: input.userContent, remaining: input.attempts?.remaining });
      if (calls.length === 1) return Promise.resolve({
        type: 'ok', text: ['done', 'red' + AI_FILL_FIELD_SEPARATOR, 'blue' + AI_FILL_FIELD_SEPARATOR].join(AI_FILL_RECORD_SEPARATOR),
      });
      if (input.batchSize === 1 && input.userContent.includes('blue')) return Promise.resolve({ type: 'ok', text: 'forest' });
      return Promise.resolve({ type: 'failed', kind: 'content-filter', status: 400, detail: 'private upstream text' });
    }));
    const frames = parseSseText(await (await postAiFillBatch({
      items: [item('First'), twoSlotItem('Second'), twoSlotItem('Third')], modelId: BODY.modelId,
    })).text());
    expect(calls.map((call) => call.remaining)).toEqual([5, 4, 3, 3]);
    expect(calls.slice(1).every(({ content }) => !content.includes('First') && !content.includes('wardrobe'))).toBe(true);
    expect(calls.slice(2).map(({ content }) => [content.includes('red'), content.includes('blue')])).toEqual([[true, false], [false, true]]);
    expect(frameData(frames, 'result').items).toEqual([
      { ok: true, prompt: 'First done.', fills: ['done'] },
      { ok: false, terminal: 'refusal' },
      { ok: true, prompt: 'Third blue in forest.', fills: ['blue', 'forest'] },
    ]);
  });

  test('an unattributed refusal on the final attempt logs one batch count without prompt text', async () => {
    setTextModelProviderForTests(fakeProvider(({ attempts }) => {
      // Simulate transient retries inside the provider before its final answer.
      while (attempts?.remaining) attempts.take();
      return Promise.resolve({ type: 'ok', text: "I can't complete this request. Private answer." });
    }));
    const runtime = testRuntime({ seedLegacyText: true, PROMPT_LIBRARY_USERS: 'alice', LOG_LEVEL: 'info' });
    const response = await runtime.app.request('/api/prompts/ai-fill/batch', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Accept: 'text/event-stream', 'Remote-User': 'alice' },
      body: JSON.stringify({ items: [item('Private prompt'), item('Second')], modelId: BODY.modelId }),
    });
    expect(frameData(parseSseText(await response.text()), 'error').code).toBe('refusal');
    const records = runtime.logs.map((line) => JSON.parse(line) as Record<string, unknown>)
      .filter((entry) => entry.event === 'ai_fill_batch_refusal');
    expect(records).toMatchObject([{ itemCount: 2 }]);
    expect(JSON.stringify(records)).not.toContain('Private');
  });

  test('over-length rows keep their safe error alongside completed siblings', async () => {
    setTextModelProviderForTests(fakeProvider(() => Promise.resolve({
      type: 'ok', text: ['x'.repeat(MAX_PROMPT_CHARS), 'coat'].join(AI_FILL_RECORD_SEPARATOR),
    })));
    const frames = parseSseText(await (await postAiFillBatch({
      items: [item('First'), item('Second')], modelId: BODY.modelId,
    })).text());
    expect(frameData(frames, 'result').items).toMatchObject([
      { ok: false, error: { code: 'over-length' } },
      { ok: true, prompt: 'Second coat.' },
    ]);
  });

  test.each(['', AI_FILL_RECORD_SEPARATOR])('a pre-record refusal with missing records cannot shift healthy fills onto other items (trailing separator %s)', async (trailingSeparator) => {
    let calls = 0;
    setTextModelProviderForTests(fakeProvider((input) => {
      calls += 1;
      if (input.batchSize === 1) return Promise.resolve({
        type: 'ok', text: input.userContent.includes('First') ? "I can't complete this request." : 'verified',
      });
      return Promise.resolve({
        type: 'ok',
        text: [
          "I'm not able to complete Item 1.\nsecond item's fill",
          "third item's fill",
          "fourth item's fill",
        ].join(AI_FILL_RECORD_SEPARATOR) + trailingSeparator,
      });
    }));
    const frames = parseSseText(await (await postAiFillBatch({
      items: [item('First'), item('Second'), item('Third'), item('Fourth')],
      modelId: 'gpt-image-2.6-sunburst',
    })).text());
    expect(calls).toBe(5);
    expect(frameData(frames, 'result').items).toEqual([
      { ok: false, terminal: 'refusal' },
      ...['Second', 'Third', 'Fourth'].map((label) => ({ ok: true, prompt: `${label} verified.`, fills: ['verified'] })),
    ]);
  });

  test('a field-separator-only record cannot hide refusal-driven shifts in multi-slot items', async () => {
    let calls = 0;
    setTextModelProviderForTests(fakeProvider(() => {
      calls += 1;
      const record = (first: string, second: string) => `${first}${AI_FILL_FIELD_SEPARATOR}${second}`;
      return Promise.resolve({
        type: 'ok',
        text: [
          `I'm not able to complete Item 1.\n${record('second one', 'second two')}`,
          record('third one', 'third two'),
          record('fourth one', 'fourth two'),
          AI_FILL_FIELD_SEPARATOR,
        ].join(AI_FILL_RECORD_SEPARATOR),
      });
    }));
    const frames = parseSseText(await (await postAiFillBatch({
      items: [twoSlotItem('First'), twoSlotItem('Second'), twoSlotItem('Third'), twoSlotItem('Fourth')],
      modelId: 'gpt-image-2.6-sunburst',
    })).text());
    expect(calls).toBe(5);
    expect(frames.some((frame) => frame.event === 'result')).toBe(false);
    expect(frameData(frames, 'error').code).toBe('refusal');
  });

  test('a multi-slot refusal neither retries the group nor escapes as a count mismatch', async () => {
    // One refusal paragraph for a two-instruction item reads as a count miss
    // too. It must still be recognised as a refusal: no group retry, and a
    // moderation record rather than a silent mismatched drop.
    let calls = 0;
    setTextModelProviderForTests(fakeProvider(() => {
      calls += 1;
      return Promise.resolve({ type: 'ok', text: 'Cannot comply with this request. The character is sixteen.' });
    }));
    const runtime = testRuntime({ seedLegacyText: true, PROMPT_LIBRARY_USERS: 'alice', LOG_LEVEL: 'info' });
    const response = await runtime.app.fetch(new Request('http://local/api/prompts/ai-fill/batch', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Accept: 'text/event-stream',
        'Remote-User': 'alice',
      },
      body: JSON.stringify({ items: [twoSlotItem('First')], modelId: 'gpt-image-2.6-sunburst' }),
    }));
    const frames = parseSseText(await response.text());
    expect(calls).toBe(1);
    expect(frameData(frames, 'error').code).toBe('refusal');
    const record = runtime.logs
      .map((line) => JSON.parse(line) as Record<string, unknown>)
      .find((entry) => entry.event === 'ai_fill_batch_refusal');
    expect(record).toMatchObject({ itemIndex: 0, instructionCount: 2 });
    expect(JSON.stringify(record)).not.toContain('First');
  });

  test('an all-refused batch reports the refusal code rather than a provider error', async () => {
    setTextModelProviderForTests(fakeProvider(() => Promise.resolve({
      type: 'ok',
      text: [
        'I cannot and will not write image prompts depicting minors.',
        "I can't complete this request.",
      ].join(AI_FILL_RECORD_SEPARATOR),
    })));
    const frames = parseSseText(await (await postAiFillBatch({
      items: [item('First'), item('Second')],
      modelId: 'gpt-image-2.6-sunburst',
    })).text());
    expect(frames.some((f) => f.event === 'result')).toBe(false);
    expect(frameData(frames, 'error').code).toBe('refusal');
  });

  test('retries the entire backend group once with byte-identical prompts after an extra-record protocol violation', async () => {
    const seen: AiFillProviderInput[] = [];
    setTextModelProviderForTests(fakeProvider((input) => {
      seen.push(input);
      return Promise.resolve(seen.length === 1
        ? { type: 'ok', text: ['red dress', 'blue coat', 'extra coat'].join(AI_FILL_RECORD_SEPARATOR) }
        : { type: 'ok', text: `red dress${AI_FILL_RECORD_SEPARATOR}blue coat` });
    }));
    const runtime = testRuntime({
      seedLegacyText: true,
      PROMPT_LIBRARY_USERS: 'alice',
      LOG_LEVEL: 'info',
    });
    const response = await runtime.app.fetch(new Request('http://local/api/prompts/ai-fill/batch', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Accept: 'text/event-stream', 'Remote-User': 'alice' },
      body: JSON.stringify({ items: [item('First'), item('Second')], modelId: 'gpt-image-2.6-sunburst' }),
    }));
    const frames = parseSseText(await response.text());
    expect(seen).toHaveLength(2);
    expect(seen[1]?.systemPrompt).toBe(seen[0]?.systemPrompt);
    expect(seen[1]?.userContent).toBe(seen[0]?.userContent);
    expect(frameData(frames, 'result').items).toEqual([
      { ok: true, prompt: 'First red dress.', fills: ['red dress'] },
      { ok: true, prompt: 'Second blue coat.', fills: ['blue coat'] },
    ]);
    expect(runtime.logs.some((line) => (
      JSON.parse(line) as Record<string, unknown>
    ).event === 'ai_fill_batch_mismatch_retry')).toBe(true);
  });

  test('multi-item group ignores a trailing record separator after the last record without retrying', async () => {
    let calls = 0;
    setTextModelProviderForTests(fakeProvider(() => {
      calls += 1;
      return Promise.resolve({
        type: 'ok',
        text: `red dress\n${AI_FILL_RECORD_SEPARATOR}\nblue coat\n${AI_FILL_RECORD_SEPARATOR}\n`,
      });
    }));
    const frames = parseSseText(await (await postAiFillBatch({
      items: [item('First'), item('Second')],
      modelId: 'gpt-image-2.6-sunburst',
    })).text());
    expect(calls).toBe(1);
    expect(frameData(frames, 'result').items).toEqual([
      { ok: true, prompt: 'First red dress.', fills: ['red dress'] },
      { ok: true, prompt: 'Second blue coat.', fills: ['blue coat'] },
    ]);
  });

  test.each([
    ['closing section sign missing', '<<<§ATELIER_AIFILL_RECORD>>>'],
    ['opening section sign missing', '<<<ATELIER_AIFILL_RECORD§>>>'],
    ['both section signs missing', '<<<ATELIER_AIFILL_RECORD>>>'],
  ])('multi-item group accepts a record separator with %s without retrying', async (_label, recordSeparator) => {
    let calls = 0;
    setTextModelProviderForTests(fakeProvider(() => {
      calls += 1;
      return Promise.resolve({
        type: 'ok',
        text: `red dress\n${recordSeparator}\nblue coat\n${recordSeparator}\ngreen skirt`,
      });
    }));
    const frames = parseSseText(await (await postAiFillBatch({
      items: [item('First'), item('Second'), item('Third')],
      modelId: 'gpt-image-2.6-sunburst',
    })).text());
    expect(calls).toBe(1);
    expect(frameData(frames, 'result').items).toEqual([
      { ok: true, prompt: 'First red dress.', fills: ['red dress'] },
      { ok: true, prompt: 'Second blue coat.', fills: ['blue coat'] },
      { ok: true, prompt: 'Third green skirt.', fills: ['green skirt'] },
    ]);
  });

  test('multi-item group ignores a trailing field separator inside the last record without retrying', async () => {
    let calls = 0;
    setTextModelProviderForTests(fakeProvider(() => {
      calls += 1;
      return Promise.resolve({
        type: 'ok',
        text: [
          `red dress${AI_FILL_FIELD_SEPARATOR}beach`,
          `blue coat${AI_FILL_FIELD_SEPARATOR}city\n${AI_FILL_FIELD_SEPARATOR}\n`,
        ].join(AI_FILL_RECORD_SEPARATOR),
      });
    }));
    const frames = parseSseText(await (await postAiFillBatch({
      items: [twoSlotItem('First'), twoSlotItem('Second')],
      modelId: 'gpt-image-2.6-sunburst',
    })).text());
    expect(calls).toBe(1);
    expect(frameData(frames, 'result').items).toEqual([
      { ok: true, prompt: 'First red dress in beach.', fills: ['red dress', 'beach'] },
      { ok: true, prompt: 'Second blue coat in city.', fills: ['blue coat', 'city'] },
    ]);
  });

  test('one-item group ignores a trailing field separator without retrying', async () => {
    let calls = 0;
    setTextModelProviderForTests(fakeProvider(() => {
      calls += 1;
      return Promise.resolve({
        type: 'ok',
        text: `red dress\n${AI_FILL_FIELD_SEPARATOR}\nbeach\n${AI_FILL_FIELD_SEPARATOR}\n`,
      });
    }));
    const frames = parseSseText(await (await postAiFillBatch({
      items: [twoSlotItem('First')],
      modelId: 'gpt-image-2.6-sunburst',
    })).text());
    expect(calls).toBe(1);
    expect(frameData(frames, 'result').items).toEqual([
      { ok: true, prompt: 'First red dress in beach.', fills: ['red dress', 'beach'] },
    ]);
  });

  test.each([
    '   \n\t ',
    AI_FILL_RECORD_SEPARATOR,
    AI_FILL_FIELD_SEPARATOR,
    `${AI_FILL_RECORD_SEPARATOR}\n${AI_FILL_FIELD_SEPARATOR}`,
  ])('treats a whitespace- or separator-only batch answer as a mismatch (%j)', async (text) => {
    let calls = 0;
    setTextModelProviderForTests(fakeProvider(() => {
      calls += 1;
      return Promise.resolve({ type: 'ok', text });
    }));
    const frames = parseSseText(await (await postAiFillBatch({
      items: [item('First'), item('Second')],
      modelId: 'gpt-image-2.6-sunburst',
    })).text());
    expect(calls).toBe(2);
    expect(frames.some((f) => f.event === 'result')).toBe(false);
    expect(frameData(frames, 'error').code).toBe('provider-error');
  });

  test('batch routes Krea to Kimi and gpt-image to GPT with one group each and no classification', async () => {
    const seen: AiFillProviderInput[] = [];
    setTextModelProviderForTests(fakeProvider((input) => {
      seen.push(input);
      const groupSize = input.userContent.match(/<item number=/g)?.length ?? 0;
      const fill = 'adult fill';
      return Promise.resolve({
        type: 'ok',
        text: Array.from({ length: groupSize }, () => fill).join(AI_FILL_RECORD_SEPARATOR),
      });
    }));
    const items = [
      { staticSegments: ['A 25-year-old woman ', '.'], instructions: ['wardrobe'] },
      { staticSegments: ['A 17-year-old girl ', '.'], instructions: ['wardrobe'] },
      { staticSegments: ['Another 25-year-old woman ', '.'], instructions: ['pose'] },
    ];
    const flashFrames = parseSseText(await (await postAiFillBatch({
      items,
      modelId: 'krea-2-gonzalomo',
    })).text());
    const gptFrames = parseSseText(await (await postAiFillBatch({
      items,
      modelId: 'gpt-image-2.6-sunburst',
    })).text());
    expect(seen).toHaveLength(2);
    expect(seen[0]?.systemPrompt).toContain('Kimi K3 multi-item');
    expect(seen[1]?.systemPrompt).not.toContain('Kimi K3 multi-item');
    expect(flashFrames.filter((frame) => frame.event === 'backend').map((frame) => frame.data)).toMatchObject([
      { label: 'Kimi K3' },
    ]);
    expect(gptFrames.filter((frame) => frame.event === 'backend').map((frame) => frame.data)).toMatchObject([
      { label: 'GPT-6.2 Sol' },
    ]);
    expect(frameData(gptFrames, 'result').items).toEqual([
      { ok: true, prompt: 'A 25-year-old woman adult fill.', fills: ['adult fill'] },
      { ok: true, prompt: 'A 17-year-old girl adult fill.', fills: ['adult fill'] },
      { ok: true, prompt: 'Another 25-year-old woman adult fill.', fills: ['adult fill'] },
    ]);
  });

  test('batch keeps a single group for its shared target model', async () => {
    const seen: AiFillProviderInput[] = [];
    setTextModelProviderForTests(fakeProvider((input) => {
      seen.push(input);
      const groupSize = input.userContent.match(/<item number=/g)?.length ?? 0;
      return Promise.resolve({
        type: 'ok',
        text: Array.from({ length: groupSize }, () => 'adult fill').join(AI_FILL_RECORD_SEPARATOR),
      });
    }));
    const frames = parseSseText(await (await postAiFillBatch({
      items: [
        { staticSegments: ['A 25-year-old woman ', '.'], instructions: ['wardrobe'] },
        { staticSegments: ['A 17-year-old girl ', '.'], instructions: ['wardrobe'] },
        { staticSegments: ['Another 25-year-old woman ', '.'], instructions: ['pose'] },
      ],
      modelId: 'gpt-image-2.6-sunburst',
    })).text());
    expect(seen).toHaveLength(1);
    expect(frames.filter((frame) => frame.event === 'backend').map((frame) => frame.data)).toMatchObject([
      { label: 'GPT-6.2 Sol' },
    ]);
    expect(frameData(frames, 'result').items).toEqual([
      { ok: true, prompt: 'A 25-year-old woman adult fill.', fills: ['adult fill'] },
      { ok: true, prompt: 'A 17-year-old girl adult fill.', fills: ['adult fill'] },
      { ok: true, prompt: 'Another 25-year-old woman adult fill.', fills: ['adult fill'] },
    ]);
  });

  test('holds one enhance admission slot for the whole multi-item call', async () => {
    const state: {
      started?: () => void;
      release?: (result: AiFillResult) => void;
    } = {};
    const started = new Promise<void>((resolve) => { state.started = resolve; });
    setTextModelProviderForTests(fakeProvider(() => {
      state.started?.();
      return new Promise<AiFillResult>((resolve) => { state.release = resolve; });
    }));
    const runtime = testRuntime({
      seedLegacyText: true,
      PROMPT_LIBRARY_USERS: 'alice',
      MAX_CONCURRENT_LLM_ENHANCE_PER_USER: '2',
      MAX_CONCURRENT_LLM_TOTAL: '2',
      MAX_CONCURRENT_LLM_ENHANCE_GLOBAL_CAP: '2',
    });
    const response = await runtime.app.fetch(new Request('http://local/api/prompts/ai-fill/batch', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Accept: 'text/event-stream', 'Remote-User': 'alice' },
      body: JSON.stringify({ items: Array.from({ length: 4 }, (_, index) => item(`Item ${index + 1}`)), modelId: 'gpt-image-2.6-sunburst' }),
    }));
    const bodyPromise = response.text();
    await started;
    const secondSlot = enhancePool.acquire('alice');
    expect(secondSlot.ok).toBe(true);
    expect(enhancePool.acquire('alice')).toEqual({ ok: false, reason: 'per-user' });
    if (secondSlot.ok) secondSlot.release();
    state.release?.({
      type: 'ok',
      text: Array.from({ length: 4 }, (_, index) => `fill ${index + 1}`).join(AI_FILL_RECORD_SEPARATOR),
    });
    const frames = parseSseText(await bodyPromise);
    expect(frameData(frames, 'result').items).toHaveLength(4);
  });
});

describe('ai-fill batch terminal errors', () => {
  const item = { staticSegments: ['First ', '.'], instructions: ['wardrobe'] };
  test('an exhausted quota reaches the client as quota-exhausted with its retry hint', async () => {
    setTextModelProviderForTests(fakeProvider(() => Promise.resolve({
      type: 'failed', kind: 'quota', status: 429, detail: 'x', retryAfterSeconds: 300,
    })));
    const frames = parseSseText(await (await postAiFillBatch({ items: [item], modelId: 'gpt-image-2.6-sunburst' })).text());
    expect(frameData(frames, 'error')).toEqual({ message: 'Codex quota exhausted', code: 'quota-exhausted', retryAfterSeconds: 300 });
  });

  test('a provider safety filter reaches the client as content-filter', async () => {
    setTextModelProviderForTests(fakeProvider(() => Promise.resolve({
      type: 'failed', kind: 'content-filter', status: 400, detail: 'blocked by safety filters',
    })));
    const frames = parseSseText(await (await postAiFillBatch({ items: [item], modelId: 'gpt-image-2.6-sunburst' })).text());
    expect(frameData(frames, 'error').code).toBe('content-filter');
  });
});

describe('POST /api/prompts/ai-fill/batch concurrency-based splitting', () => {
  const item = (label: string) => ({
    staticSegments: [`${label} `, '.'],
    instructions: ['wardrobe'],
  });

  async function runtimeWithProvider(maxConcurrency: number | null) {
    const runtime = testRuntime({ PROMPT_LIBRARY_USERS: 'alice', LOG_LEVEL: 'info' });
    const provider = await runtime.text.store.createProvider({
      name: 'Local Text',
      protocol: 'openai-compatible',
      baseUrl: 'http://127.0.0.1:1/v1',
      maxConcurrency,
    });
    const [model] = runtime.text.store.createModels(provider.id, [
      { modelId: 'local-writer', displayName: 'Local Writer' },
    ]);
    if (!model) throw new Error('model was not created');
    runtime.text.store.setDefault('default', model.id);
    return runtime;
  }

  function postBatch(app: ReturnType<typeof testRuntime>['app'], items: ReturnType<typeof item>[]) {
    return app.fetch(new Request('http://local/api/prompts/ai-fill/batch', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Accept: 'text/event-stream', 'Remote-User': 'alice' },
      body: JSON.stringify({ items, modelId: 'krea-2-gonzalomo' }),
    }));
  }

  test('maxConcurrency 3 splits a four-item batch into two concurrent two-item calls merged in request order', async () => {
    const seen: AiFillProviderInput[] = [];
    const gates: ((result: AiFillResult) => void)[] = [];
    let inFlight = 0;
    let firstStartedResolve: (() => void) | undefined;
    const firstStarted = new Promise<void>((resolve) => { firstStartedResolve = resolve; });

    setTextModelProviderForTests(fakeProvider((input) => {
      seen.push(input);
      inFlight += 1;
      firstStartedResolve?.();
      return new Promise<AiFillResult>((resolve) => {
        gates.push((result) => {
          inFlight -= 1;
          resolve(result);
        });
      });
    }));

    const runtime = await runtimeWithProvider(3);
    const response = await postBatch(runtime.app, [
      item('First'),
      item('Second'),
      item('Third'),
      item('Fourth'),
    ]);
    const bodyPromise = response.text();
    await firstStarted;
    await Bun.sleep(10);

    try {
      expect(seen).toHaveLength(2);
      expect(inFlight).toBe(2);
      expect(seen[0]?.batchSize).toBe(2);
      expect(seen[1]?.batchSize).toBe(2);
      expect(seen[0]?.systemPrompt).toContain(AI_FILL_RECORD_SEPARATOR);
      expect(seen[1]?.systemPrompt).toContain(AI_FILL_RECORD_SEPARATOR);
      expect(seen[0]?.userContent.match(/<item number=/g)).toHaveLength(2);
      expect(seen[1]?.userContent.match(/<item number=/g)).toHaveLength(2);

      // Finish the second group before the first to confirm request-order merging.
      gates[1]?.({ type: 'ok', text: `green skirt${AI_FILL_RECORD_SEPARATOR}yellow hat` });
      gates[0]?.({ type: 'ok', text: `red dress${AI_FILL_RECORD_SEPARATOR}blue coat` });
    } finally {
      for (const release of gates) {
        release({ type: 'failed', kind: 'transient', status: 500, detail: 'cleanup' });
      }
    }

    const frames = parseSseText(await bodyPromise);
    expect(frames.filter((frame) => frame.event === 'backend')).toHaveLength(1);
    expect(frameData(frames, 'result').items).toEqual([
      { ok: true, prompt: 'First red dress.', fills: ['red dress'] },
      { ok: true, prompt: 'Second blue coat.', fills: ['blue coat'] },
      { ok: true, prompt: 'Third green skirt.', fills: ['green skirt'] },
      { ok: true, prompt: 'Fourth yellow hat.', fills: ['yellow hat'] },
    ]);
  });

  test('maxConcurrency 3: one group failing upstream still ships the other group items in result', async () => {
    let call = 0;
    setTextModelProviderForTests(fakeProvider(() => {
      call += 1;
      if (call === 1) {
        return Promise.resolve({ type: 'failed', kind: 'transient', status: 502, detail: 'upstream down' });
      }
      return Promise.resolve({
        type: 'ok',
        text: `green skirt${AI_FILL_RECORD_SEPARATOR}yellow hat`,
      });
    }));

    const runtime = await runtimeWithProvider(3);
    const frames = parseSseText(await (await postBatch(runtime.app, [
      item('First'),
      item('Second'),
      item('Third'),
      item('Fourth'),
    ])).text());

    expect(call).toBe(2);
    expect(frames.some((frame) => frame.event === 'error')).toBe(false);
    expect(frameData(frames, 'result').items).toEqual([
      { ok: false, terminal: 'provider-error' },
      { ok: false, terminal: 'provider-error' },
      { ok: true, prompt: 'Third green skirt.', fills: ['green skirt'] },
      { ok: true, prompt: 'Fourth yellow hat.', fills: ['yellow hat'] },
    ]);
    const upstreamLog = runtime.logs
      .map((line) => JSON.parse(line) as Record<string, unknown>)
      .find((entry) => entry.event === 'ai_fill_batch_upstream');
    expect(upstreamLog).toMatchObject({ failureKind: 'transient', status: 502, groups: 2 });
  });

  test('distinct failures preserve quota hints and moderation decisions in request order without isolation', async () => {
    let call = 0;
    setTextModelProviderForTests(fakeProvider(async () => {
      call += 1;
      if (call === 1) {
        // Resolve after the second group to verify request-order selection.
        await Bun.sleep(15);
        return { type: 'failed', kind: 'quota', status: 429, detail: 'x', retryAfterSeconds: 300 };
      }
      return {
        type: 'failed', kind: 'moderation-blocked', status: 422, detail: 'private',
        moderation: { target: 'text', reason: 'graphic-violence' },
      };
    }));

    const runtime = await runtimeWithProvider(3);
    const frames = parseSseText(await (await postBatch(runtime.app, [
      item('First'),
      item('Second'),
      item('Third'),
      item('Fourth'),
    ])).text());

    expect(call).toBe(2);
    const quota = { ok: false, error: { code: 'quota-exhausted', retryAfterSeconds: 300 } };
    const moderation = { ok: false, error: {
      code: 'moderation-blocked', moderation: { target: 'text', reason: 'graphic-violence' },
    } };
    expect(frameData(frames, 'result').items).toMatchObject([quota, quota, moderation, moderation]);
    expect(JSON.stringify(frames)).not.toContain('private');
  });

  test('a provider without maxConcurrency keeps a single upstream call for four items', async () => {
    const seen: AiFillProviderInput[] = [];
    setTextModelProviderForTests(fakeProvider((input) => {
      seen.push(input);
      return Promise.resolve({
        type: 'ok',
        text: ['red dress', 'blue coat', 'green skirt', 'yellow hat'].join(AI_FILL_RECORD_SEPARATOR),
      });
    }));

    const runtime = await runtimeWithProvider(null);
    const frames = parseSseText(await (await postBatch(runtime.app, [
      item('First'),
      item('Second'),
      item('Third'),
      item('Fourth'),
    ])).text());

    expect(seen).toHaveLength(1);
    expect(seen[0]?.batchSize).toBe(4);
    expect(seen[0]?.systemPrompt).toContain(AI_FILL_RECORD_SEPARATOR);
    expect(seen[0]?.userContent.match(/<item number=/g)).toHaveLength(4);
    expect(frameData(frames, 'result').items).toEqual([
      { ok: true, prompt: 'First red dress.', fills: ['red dress'] },
      { ok: true, prompt: 'Second blue coat.', fills: ['blue coat'] },
      { ok: true, prompt: 'Third green skirt.', fills: ['green skirt'] },
      { ok: true, prompt: 'Fourth yellow hat.', fills: ['yellow hat'] },
    ]);
  });

  test('maxConcurrency 5 splits a four-item batch into four one-item single-prompt calls merged in request order', async () => {
    const seen: AiFillProviderInput[] = [];
    const fillsByPrefix = new Map<string, string>([
      ['First ', 'red dress'],
      ['Second ', 'blue coat'],
      ['Third ', 'green skirt'],
      ['Fourth ', 'yellow hat'],
    ]);
    const gates: { readonly input: AiFillProviderInput; readonly resolve: (result: AiFillResult) => void }[] = [];
    let startedCount = 0;
    let allStartedResolve: (() => void) | undefined;
    const allStarted = new Promise<void>((resolve) => { allStartedResolve = resolve; });

    setTextModelProviderForTests(fakeProvider((input) => {
      seen.push(input);
      startedCount += 1;
      if (startedCount === 4) allStartedResolve?.();
      return new Promise<AiFillResult>((resolve) => {
        gates.push({ input, resolve });
      });
    }));

    const runtime = await runtimeWithProvider(5);
    const response = await postBatch(runtime.app, [
      item('First'),
      item('Second'),
      item('Third'),
      item('Fourth'),
    ]);
    const bodyPromise = response.text();
    await allStarted;

    try {
      expect(seen).toHaveLength(4);
      for (const input of seen) {
        expect(input.batchSize).toBe(1);
        expect(input.systemPrompt).not.toContain(AI_FILL_RECORD_SEPARATOR);
        expect(input.userContent).toContain('<skeleton read_only="true">');
        expect(input.userContent).not.toContain('<item number=');
      }

      // Finish in reverse order to confirm request-order merging.
      for (const gate of [...gates].reverse()) {
        const match = [...fillsByPrefix.entries()].find(([prefix]) => gate.input.userContent.includes(prefix));
        if (!match) throw new Error(`unexpected userContent: ${gate.input.userContent}`);
        gate.resolve({ type: 'ok', text: match[1] });
      }
    } finally {
      for (const gate of gates) {
        gate.resolve({ type: 'failed', kind: 'transient', status: 500, detail: 'cleanup' });
      }
    }

    const frames = parseSseText(await bodyPromise);
    expect(frames.filter((frame) => frame.event === 'backend')).toHaveLength(1);
    expect(frameData(frames, 'result').items).toEqual([
      { ok: true, prompt: 'First red dress.', fills: ['red dress'] },
      { ok: true, prompt: 'Second blue coat.', fills: ['blue coat'] },
      { ok: true, prompt: 'Third green skirt.', fills: ['green skirt'] },
      { ok: true, prompt: 'Fourth yellow hat.', fills: ['yellow hat'] },
    ]);
  });

  test('a one-item batch on a provider without maxConcurrency sends the single-item prompt', async () => {
    const seen: AiFillProviderInput[] = [];
    setTextModelProviderForTests(fakeProvider((input) => {
      seen.push(input);
      return Promise.resolve({ type: 'ok', text: 'red dress' });
    }));

    const runtime = await runtimeWithProvider(null);
    const frames = parseSseText(await (await postBatch(runtime.app, [item('First')])).text());

    expect(seen).toHaveLength(1);
    expect(seen[0]?.batchSize).toBe(1);
    expect(seen[0]?.systemPrompt).not.toContain(AI_FILL_RECORD_SEPARATOR);
    expect(seen[0]?.userContent).toContain('<skeleton read_only="true">');
    expect(seen[0]?.userContent).not.toContain('<item number=');
    expect(frameData(frames, 'result').items).toEqual([
      { ok: true, prompt: 'First red dress.', fills: ['red dress'] },
    ]);
  });

  test('maxConcurrency 3: a throwing group waits for siblings and preserves their results', async () => {
    const state = {
      calls: 0,
      inFlight: 0,
      secondFinished: false,
      streamEnded: false,
      sawErrorBeforeSecondFinished: false,
    };
    let secondStartedResolve: (() => void) | undefined;
    const secondStarted = new Promise<void>((resolve) => { secondStartedResolve = resolve; });
    let releaseSecond: ((result: AiFillResult) => void) | undefined;

    setTextModelProviderForTests(fakeProvider(() => {
      state.calls += 1;
      state.inFlight += 1;
      if (state.calls === 1) {
        state.inFlight -= 1;
        return Promise.reject(new Error('unexpected provider failure'));
      }
      secondStartedResolve?.();
      return new Promise<AiFillResult>((resolve) => {
        releaseSecond = (result) => {
          if (state.secondFinished) return;
          state.secondFinished = true;
          state.inFlight -= 1;
          resolve(result);
        };
      });
    }));

    const runtime = await runtimeWithProvider(3);
    const response = await postBatch(runtime.app, [
      item('First'),
      item('Second'),
      item('Third'),
      item('Fourth'),
    ]);
    const reader = response.body?.getReader();
    if (!reader) throw new Error('missing stream body');
    const decoder = new TextDecoder();
    let buffer = '';
    let framesRead: ReturnType<typeof parseSseText> = [];

    const readLoop = (async () => {
      try {
        for (;;) {
          const chunk = await reader.read();
          if (chunk.done) break;
          const value: unknown = chunk.value;
          if (!(value instanceof Uint8Array)) throw new Error('expected Uint8Array stream chunk');
          buffer += decoder.decode(value, { stream: true });
          framesRead = parseSseText(buffer);
          if (!state.secondFinished && framesRead.some((frame) => frame.event === 'error')) {
            state.sawErrorBeforeSecondFinished = true;
          }
        }
        buffer += decoder.decode();
        framesRead = parseSseText(buffer);
      } finally {
        state.streamEnded = true;
      }
    })();

    try {
      await secondStarted;
      await Bun.sleep(20);
      expect(state.calls).toBe(2);
      expect(state.inFlight).toBe(1);
      expect(state.secondFinished).toBe(false);
      expect(state.streamEnded).toBe(false);
      expect(framesRead.some((frame) => frame.event === 'error')).toBe(false);

      releaseSecond?.({
        type: 'ok',
        text: `green skirt${AI_FILL_RECORD_SEPARATOR}yellow hat`,
      });
      await readLoop;
    } finally {
      releaseSecond?.({ type: 'failed', kind: 'transient', status: 500, detail: 'cleanup' });
    }

    expect(state.secondFinished).toBe(true);
    expect(state.sawErrorBeforeSecondFinished).toBe(false);
    expect(state.inFlight).toBe(0);
    expect(state.streamEnded).toBe(true);
    expect(framesRead.some((frame) => frame.event === 'error')).toBe(false);
    expect(frameData(framesRead, 'result').items).toEqual([
      { ok: false, terminal: 'provider-error' },
      { ok: false, terminal: 'provider-error' },
      { ok: true, prompt: 'Third green skirt.', fills: ['green skirt'] },
      { ok: true, prompt: 'Fourth yellow hat.', fills: ['yellow hat'] },
    ]);
  });
});
