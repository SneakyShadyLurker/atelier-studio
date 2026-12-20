import { afterEach, beforeEach, describe, expect, spyOn, test } from 'bun:test';
import { MAX_PROMPT_CHARS } from '@atelier/shared';
import { setTextModelProviderForTests } from '../providers/text/registry';
import { createMockProvider } from '../providers/mock';
import { findModel } from '../providers/registry';
import { generateEvents, jsonRequest, legacyTextModelId, restoreFetch, testRuntime } from '../test/helpers';
import { enhancePool, resetLlmAdmissionForTests } from './llmAdmission';
import {
  type EnhanceChunk,
  type TestTextFeatureProvider,
} from '../providers/text/featureHelpers';
import { cpSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import sharp from 'sharp';
import { BUILTIN_MODELS_DIR } from '../providers/comfyui/catalog';
import {
  H3_IMAGE_EDIT_ENHANCE_SYSTEM_PROMPT,
  H3_IMAGE_ENHANCE_SYSTEM_PROMPT,
  IDEOGRAM_EDIT_ENHANCE_SYSTEM_PROMPT,
  IDEOGRAM_ENHANCE_SYSTEM_PROMPT,
  MOSS_ENHANCE_SYSTEM_PROMPT,
} from '../prompts/enhanceSystemPrompt';
import { MOSS_LAYOUT_SYSTEM_PROMPT, compileMossLayoutPrompt } from '../prompts/mossLayout';
import { mossPlannerInput } from '../prompts/mossScene';
import { H3_IMAGE_PROMPT_EXPAND_BELOW_WORDS, MOSS_PROMPT_EXPAND_BELOW_WORDS } from '../prompts/promptBudget';
import { expandBatchPrompt, prepareMoss, promptNeedsQueuedExpansion } from './expandBatchPrompt';
import { WriterRefusedError } from './rewriteBatchPrompt';

beforeEach(() => {
  restoreFetch();
  resetLlmAdmissionForTests();
});

const temps: string[] = [];

afterEach(() => {
  restoreFetch();
  setTextModelProviderForTests(null);
  resetLlmAdmissionForTests();
  for (const dir of temps.splice(0)) rmSync(dir, { recursive: true, force: true });
});

const H3 = 'minimax-h3-image';
const MOSS = 'moss-base';

function fakeProvider(enhance: TestTextFeatureProvider['enhance']): TestTextFeatureProvider {
  return {
    enhance,
    draftList: () => Promise.resolve({ type: 'failed', status: null, detail: 'not implemented' }),
    draftTemplate: () => Promise.resolve({ type: 'failed', status: null, detail: 'not implemented' }),
    inferDimensions: () => Promise.resolve({ type: 'ok', ops: [] }),
    inferDimensionsSingleAttempt: () => Promise.resolve({ type: 'ok', ops: [] }),
    rescueDimension: () => Promise.resolve({ type: 'failed', kind: 'permanent', status: null, detail: 'not implemented' }),
  };
}

/** A provider that streams `text` and completes, counting its calls. */
function replying(text: string): { readonly calls: () => number } {
  let calls = 0;
  setTextModelProviderForTests(fakeProvider(async function* () {
    await Promise.resolve();
    calls += 1;
    yield { type: 'delta', text } satisfies EnhanceChunk;
    yield { type: 'done' } satisfies EnhanceChunk;
  }));
  return { calls: () => calls };
}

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

function skipReason(runtime: ReturnType<typeof testRuntime>): unknown {
  return logRecords(runtime.logs).find((entry) => entry.event === 'h3_image_prompt_expand_skipped')?.skipReason;
}

function expand(
  runtime: ReturnType<typeof testRuntime>,
  prompt: string,
  modelId = H3,
  signal = new AbortController().signal,
  references: readonly Uint8Array[] = [],
): Promise<string> {
  return expandBatchPrompt(prompt, modelId, {
    config: runtime.config,
    text: runtime.text,
    logger: runtime.logger,
    userId: 'alice',
    signal,
  }, references);
}

async function picture(width: number): Promise<Uint8Array> {
  return (await sharp({ create: { width, height: 8, channels: 3, background: '#336699' } }).png().toUint8Array()).data;
}

function waitForAbort(signal: AbortSignal): Promise<void> {
  return new Promise<void>((resolve) => {
    if (signal.aborted) resolve();
    else signal.addEventListener('abort', () => { resolve(); }, { once: true });
  });
}

const SHORT = 'an adult woman reading by a window';
const EXPANDED = `A candid photograph of ${wordPrompt(150, 'detail')}`;

test('expands a short H3 Image prompt with the H3 Image enhance system prompt', async () => {
  const seen: { prompt: string; systemPrompt?: string }[] = [];
  setTextModelProviderForTests(fakeProvider(async function* (prompt, _images, _signal, systemPrompt) {
    await Promise.resolve();
    seen.push({ prompt, ...(systemPrompt === undefined ? {} : { systemPrompt }) });
    yield { type: 'delta', text: `  ${EXPANDED.slice(0, 40)}` } satisfies EnhanceChunk;
    yield { type: 'delta', text: `${EXPANDED.slice(40)}\n` } satisfies EnhanceChunk;
    yield { type: 'done' } satisfies EnhanceChunk;
  }));
  const runtime = testRuntime({ seedLegacyText: true, LOG_LEVEL: 'info' });

  expect(await expand(runtime, SHORT)).toBe(EXPANDED);
  expect(seen).toEqual([{ prompt: SHORT, systemPrompt: H3_IMAGE_ENHANCE_SYSTEM_PROMPT }]);
  const log = logRecords(runtime.logs).find((entry) => entry.event === 'h3_image_prompt_expanded');
  expect(log).toMatchObject({ beforeWords: 7, afterWords: 154 });
  // Content-free: no prompt text reaches the logs.
  expect(runtime.logs.some((line) => line.includes('reading by a window') || line.includes('detail1'))).toBe(false);
});

test('with reference pictures a short instruction goes to the reference-edit writer with the pictures in order', async () => {
  const seen: { prompt: string; widths: (number | undefined)[]; mimes: string[]; systemPrompt?: string }[] = [];
  setTextModelProviderForTests(fakeProvider(async function* (prompt, images, _signal, systemPrompt) {
    const widths = await Promise.all(images.map(async (image) => (await sharp(image.bytes).metadata()).width));
    seen.push({ prompt, widths, mimes: images.map((image) => image.mime), ...(systemPrompt === undefined ? {} : { systemPrompt }) });
    yield { type: 'delta', text: EXPANDED } satisfies EnhanceChunk;
    yield { type: 'done' } satisfies EnhanceChunk;
  }));
  const runtime = testRuntime({ seedLegacyText: true });
  const instruction = 'make her jacket red';

  expect(await expand(runtime, instruction, H3, undefined, [await picture(16), await picture(24)])).toBe(EXPANDED);
  expect(seen).toEqual([{
    prompt: instruction,
    widths: [16, 24],
    mimes: ['image/jpeg', 'image/jpeg'],
    systemPrompt: H3_IMAGE_EDIT_ENHANCE_SYSTEM_PROMPT,
  }]);
});

test('with reference pictures a prompt that already names a picture is kept without a call', async () => {
  const reply = replying(EXPANDED);
  const runtime = testRuntime({ seedLegacyText: true });
  const written = 'The cup in <Picture 1> is <Subject 1>. The target image shows <Subject 1> with a blue finish.';

  expect(await expand(runtime, written, H3, undefined, [await picture(16)])).toBe(written);
  expect(promptNeedsQueuedExpansion(runtime.config, H3, written, 1)).toBe(false);
  expect(reply.calls()).toBe(0);
  // Without pictures the same short text is an ordinary short prompt.
  expect(promptNeedsQueuedExpansion(runtime.config, H3, written, 0)).toBe(true);
  expect(promptNeedsQueuedExpansion(runtime.config, H3, 'make her jacket red', 1)).toBe(true);
});

test('an unreadable reference picture fails open without a call', async () => {
  const reply = replying(EXPANDED);
  const runtime = testRuntime({ seedLegacyText: true, LOG_LEVEL: 'info' });

  expect(await expand(runtime, SHORT, H3, undefined, [new Uint8Array([1, 2, 3])])).toBe(SHORT);
  expect(reply.calls()).toBe(0);
  expect(skipReason(runtime)).toBe('reference-unreadable');
});

test('expands at 59 words and leaves 60 or more untouched without a call', async () => {
  const reply = replying(EXPANDED);
  const runtime = testRuntime({ seedLegacyText: true });
  const below = wordPrompt(H3_IMAGE_PROMPT_EXPAND_BELOW_WORDS - 1);
  const at = wordPrompt(H3_IMAGE_PROMPT_EXPAND_BELOW_WORDS);
  const longer = wordPrompt(250);

  expect(H3_IMAGE_PROMPT_EXPAND_BELOW_WORDS).toBe(60);
  expect(await expand(runtime, at)).toBe(at);
  expect(await expand(runtime, longer)).toBe(longer);
  expect(reply.calls()).toBe(0);
  expect(await expand(runtime, below)).toBe(EXPANDED);
  expect(reply.calls()).toBe(1);
});

test('leaves cloud image and both H3 video prompts untouched without a call', async () => {
  const reply = replying(EXPANDED);
  const runtime = testRuntime({ seedLegacyText: true });

  for (const modelId of ['gpt-image-2.6-sunburst', 'minimax-h3-i2v', 'minimax-h3-t2v']) {
    expect(await expand(runtime, SHORT, modelId)).toBe(SHORT);
  }
  expect(reply.calls()).toBe(0);
});

test('expands a short MOSS prompt with the MOSS enhance system prompt', async () => {
  const seen: { prompt: string; images: number; systemPrompt?: string }[] = [];
  setTextModelProviderForTests(fakeProvider(async function* (prompt, images, _signal, systemPrompt) {
    await Promise.resolve();
    seen.push({ prompt, images: images.length, ...(systemPrompt === undefined ? {} : { systemPrompt }) });
    yield { type: 'delta', text: EXPANDED } satisfies EnhanceChunk;
    yield { type: 'done' } satisfies EnhanceChunk;
  }));
  const runtime = testRuntime({ seedLegacyText: true, LOG_LEVEL: 'info' });

  // Every MOSS row shares the family, whatever follows the family name.
  for (const modelId of [MOSS, 'moss-base-variant']) {
    expect(await expand(runtime, SHORT, modelId)).toBe(EXPANDED);
  }
  expect(seen).toEqual([
    { prompt: SHORT, images: 0, systemPrompt: MOSS_ENHANCE_SYSTEM_PROMPT },
    { prompt: SHORT, images: 0, systemPrompt: MOSS_ENHANCE_SYSTEM_PROMPT },
  ]);
  const log = logRecords(runtime.logs).find((entry) => entry.event === 'moss_prompt_expanded');
  expect(log).toMatchObject({ beforeWords: 7, afterWords: 154 });
  expect(logRecords(runtime.logs).some((entry) => entry.event === 'h3_image_prompt_expanded')).toBe(false);
  // Content-free: no prompt text reaches the logs.
  expect(runtime.logs.some((line) => line.includes('reading by a window') || line.includes('detail1'))).toBe(false);
});

test('expands a MOSS prompt at 59 words and leaves 60 or more untouched without a call', async () => {
  const reply = replying(EXPANDED);
  const runtime = testRuntime({ seedLegacyText: true });
  const below = wordPrompt(MOSS_PROMPT_EXPAND_BELOW_WORDS - 1);
  const at = wordPrompt(MOSS_PROMPT_EXPAND_BELOW_WORDS);

  expect(MOSS_PROMPT_EXPAND_BELOW_WORDS).toBe(60);
  expect(await expand(runtime, at, MOSS)).toBe(at);
  expect(await expand(runtime, wordPrompt(250), MOSS)).toBe(wordPrompt(250));
  expect(reply.calls()).toBe(0);
  expect(await expand(runtime, below, MOSS)).toBe(EXPANDED);
  expect(reply.calls()).toBe(1);
});

test('a MOSS expansion that is not longer, or fails, keeps the original prompt', async () => {
  let attempt = 0;
  setTextModelProviderForTests(fakeProvider(async function* () {
    await Promise.resolve();
    attempt += 1;
    if (attempt === 1) {
      yield { type: 'delta', text: 'a woman reading' } satisfies EnhanceChunk;
      yield { type: 'done' } satisfies EnhanceChunk;
      return;
    }
    yield { type: 'failed', status: 403, detail: 'refused' } satisfies EnhanceChunk;
  }));
  const runtime = testRuntime({ seedLegacyText: true, LOG_LEVEL: 'info' });

  expect(await expand(runtime, SHORT, MOSS)).toBe(SHORT);
  expect(await expand(runtime, SHORT, MOSS)).toBe(SHORT);
  const reasons = logRecords(runtime.logs)
    .filter((entry) => entry.event === 'moss_prompt_expand_skipped')
    .map((entry) => entry.skipReason);
  expect(reasons).toEqual(['not-longer', 'provider-failed']);
});

test('MOSS_AUTO_EXPAND=false turns the MOSS predicate and pass off and leaves H3 Image on', async () => {
  const reply = replying(EXPANDED);
  const on = testRuntime({ seedLegacyText: true });
  const off = testRuntime({ seedLegacyText: true, MOSS_AUTO_EXPAND: 'false' });

  expect(promptNeedsQueuedExpansion(on.config, MOSS, SHORT, 0)).toBe(true);
  expect(promptNeedsQueuedExpansion(on.config, MOSS, wordPrompt(60), 0)).toBe(false);
  expect(promptNeedsQueuedExpansion(off.config, MOSS, SHORT, 0)).toBe(false);
  expect(promptNeedsQueuedExpansion(off.config, H3, SHORT, 0)).toBe(true);
  expect(await expand(off, SHORT, MOSS)).toBe(SHORT);
  expect(reply.calls()).toBe(0);
  // The H3 switch does not reach MOSS either.
  const h3Off = testRuntime({ seedLegacyText: true, H3_IMAGE_AUTO_EXPAND: 'false' });
  expect(promptNeedsQueuedExpansion(h3Off.config, MOSS, SHORT, 0)).toBe(true);
  expect(promptNeedsQueuedExpansion(h3Off.config, H3, SHORT, 0)).toBe(false);
});

// A long MOSS prompt with two people, and the layout a writer makes of it.
const PAIR_SUMMARY = `A candid photograph of two women standing side by side on a terrace. ${wordPrompt(40, 'place')}`;
const PAIR_LEFT = `The woman on the left ${wordPrompt(30, 'left')}`;
const PAIR_RIGHT = `The woman on the right ${wordPrompt(30, 'right')}`;
const PAIR_PROSE = `${PAIR_SUMMARY} ${PAIR_LEFT} ${PAIR_RIGHT}`;
const PAIR_LAYOUT = JSON.stringify({
  summary: PAIR_SUMMARY,
  items: [{ slot: 'left', caption: PAIR_LEFT }, { slot: 'right', caption: PAIR_RIGHT }],
});

function layoutSkips(runtime: ReturnType<typeof testRuntime>): unknown[] {
  return logRecords(runtime.logs)
    .filter((entry) => entry.event === 'moss_prompt_layout_skipped')
    .map((entry) => entry.skipReason);
}

test('a MOSS prompt with two people is laid out by the layout writer and stored in the slot form', async () => {
  const seen: { prompt: string; systemPrompt?: string }[] = [];
  setTextModelProviderForTests(fakeProvider(async function* (prompt, _images, _signal, systemPrompt) {
    await Promise.resolve();
    seen.push({ prompt, ...(systemPrompt === undefined ? {} : { systemPrompt }) });
    // Writers wrap JSON in fences and write the entries in any order.
    yield { type: 'delta', text: `\`\`\`json\n${JSON.stringify({
      summary: PAIR_SUMMARY,
      items: [{ slot: 'right', caption: PAIR_RIGHT }, { slot: 'left', caption: PAIR_LEFT }],
    })}\n\`\`\`` } satisfies EnhanceChunk;
    yield { type: 'done' } satisfies EnhanceChunk;
  }));
  const runtime = testRuntime({ seedLegacyText: true, LOG_LEVEL: 'info' });

  const stored = await expand(runtime, PAIR_PROSE, MOSS);
  expect(stored).toBe(PAIR_LAYOUT);
  expect(seen).toEqual([{ prompt: mossPlannerInput(PAIR_PROSE), systemPrompt: MOSS_LAYOUT_SYSTEM_PROMPT }]);
  // The stored layout renders with a box for each woman.
  expect(compileMossLayoutPrompt(stored, { width: 1216, height: 1632 })).toContain('"bbox":[-751,-536,751,-36]');
  const log = logRecords(runtime.logs).find((entry) => entry.event === 'moss_prompt_laid_out');
  expect(log).toMatchObject({ beforeWords: 123, afterWords: 123 });
  // Content-free: no prompt text reaches the logs.
  expect(runtime.logs.some((line) => line.includes('place1') || line.includes('terrace'))).toBe(false);
  // A stored layout is never shown to a writer again.
  expect(await expand(runtime, stored, MOSS)).toBe(stored);
  expect(promptNeedsQueuedExpansion(runtime.config, MOSS, stored, 0)).toBe(false);
  expect(seen).toHaveLength(1);
});

test('a MOSS layout answer that fits no slot, cuts the prompt or repeats it keeps the prose', async () => {
  const answers = [
    '{"items":[]}',
    'not json at all',
    // The place is gone: the answer holds well under nine tenths of the words.
    JSON.stringify({ summary: 'A candid photograph of two women.', items: [{ slot: 'left', caption: PAIR_LEFT }, { slot: 'right', caption: PAIR_RIGHT }] }),
    JSON.stringify({ summary: `${PAIR_SUMMARY} ${PAIR_SUMMARY}`, items: [{ slot: 'left', caption: PAIR_LEFT }, { slot: 'right', caption: PAIR_RIGHT }] }),
    // A box of the writer's own.
    JSON.stringify({ summary: PAIR_SUMMARY, items: [{ slot: 'left', caption: PAIR_LEFT, bbox: [0, 0, 500, 500] }, { slot: 'right', caption: PAIR_RIGHT }] }),
  ];
  let attempt = 0;
  setTextModelProviderForTests(fakeProvider(async function* () {
    await Promise.resolve();
    yield { type: 'delta', text: answers[attempt++] ?? '' } satisfies EnhanceChunk;
    yield { type: 'done' } satisfies EnhanceChunk;
  }));
  const runtime = testRuntime({ seedLegacyText: true, LOG_LEVEL: 'info' });

  for (const _answer of answers) expect(await expand(runtime, PAIR_PROSE, MOSS)).toBe(PAIR_PROSE);
  expect(attempt).toBe(answers.length);
  expect(layoutSkips(runtime)).toEqual(answers.map(() => 'no-layout'));
});

test('a short MOSS prompt is expanded first and the expanded text is then laid out', async () => {
  const seen: (string | undefined)[] = [];
  setTextModelProviderForTests(fakeProvider(async function* (_prompt, _images, _signal, systemPrompt) {
    await Promise.resolve();
    seen.push(systemPrompt);
    yield { type: 'delta', text: systemPrompt === MOSS_LAYOUT_SYSTEM_PROMPT ? PAIR_LAYOUT : PAIR_PROSE } satisfies EnhanceChunk;
    yield { type: 'done' } satisfies EnhanceChunk;
  }));
  const runtime = testRuntime({ seedLegacyText: true });

  // The short prompt names no layout itself; the expanded one does.
  expect(await expand(runtime, SHORT, MOSS)).toBe(PAIR_LAYOUT);
  expect(seen).toEqual([MOSS_ENHANCE_SYSTEM_PROMPT, MOSS_LAYOUT_SYSTEM_PROMPT]);
});

test('Auto expands a group sketch that cannot be assigned, then lays out the new phrases', async () => {
  const { config, logger, text } = testRuntime({ seedLegacyText: true });
  const deps = { config, logger, text, userId: 'alice', signal: AbortSignal.timeout(5000) };
  const sketch = 'Two women in a park.';
  const expanded = 'Two women in a park. Ada wears red. Bea wears blue.';
  const seen: string[] = [];
  setTextModelProviderForTests(fakeProvider(async function* (prompt, _images, _signal, systemPrompt) {
    await Promise.resolve();
    seen.push(prompt);
    yield { type: 'delta', text: systemPrompt === MOSS_ENHANCE_SYSTEM_PROMPT ? expanded : JSON.stringify({
      arrangement: 'single', panels: 1, contact: false,
      regions: [{ label: 'character', ids: [2] }, { label: 'character', ids: [3] }],
    }) };
    yield { type: 'done' };
  }));
  const result = await prepareMoss(sketch, MOSS, '1:1', deps, { mode: 'auto' });
  expect(result.prose).toBe(expanded);
  expect(result.plan?.subjects.map((s) => s.description)).toEqual(['Ada wears red.', 'Bea wears blue.']);
  expect(seen).toEqual([sketch, mossPlannerInput(expanded)]);
  seen.length = 0;
  const incomplete = 'Two women in a park. A calm afternoon.';
  expect((await prepareMoss(incomplete, MOSS, '1:1', deps, { mode: 'auto' })).plan).toEqual(result.plan);
  expect(seen).toEqual([mossPlannerInput(incomplete), incomplete, mossPlannerInput(expanded)]);
  seen.length = 0;
  expect((await prepareMoss(expanded, MOSS, '1:1', deps, { mode: 'auto' })).plan).toEqual(result.plan);
  expect(seen).toEqual([mossPlannerInput(expanded)]);
  for (const mode of ['preserve', 'layout'] as const) {
    expect((await prepareMoss(sketch, MOSS, '1:1', deps, { mode })).prose).toBe(sketch);
  }
  expect(seen).not.toContain(sketch);
});

test('automatic diptych fallback keeps both views when repeated text exceeds the budget', async () => {
  const { config, logger, text } = testRuntime({ seedLegacyText: true });
  const deps = { config, logger, text, userId: 'alice', signal: AbortSignal.timeout(5000) };
  const prompt = 'A woman in red ' + '花'.repeat(2200);
  replying(JSON.stringify({ items: [] }));
  const preview = await prepareMoss(prompt, MOSS, '16:9', deps, { mode: 'diptych' });
  expect(preview.plan).toBeUndefined();
  expect(preview.fallback).toContain('4,096-token');
  expect(preview.conditioning).toContain('Left shows the front, right the rear');
  expect(preview.conditioning).toContain(prompt);
  expect(preview.prose).toBe(preview.conditioning);
});

test('MOSS_AUTO_LAYOUT=false turns the layout predicate and pass off and leaves expansion on', async () => {
  const reply = replying(PAIR_LAYOUT);
  const on = testRuntime({ seedLegacyText: true });
  const off = testRuntime({ seedLegacyText: true, MOSS_AUTO_LAYOUT: 'false' });
  const expandOff = testRuntime({ seedLegacyText: true, MOSS_AUTO_EXPAND: 'false' });

  expect(promptNeedsQueuedExpansion(on.config, MOSS, PAIR_PROSE, 0)).toBe(true);
  expect(promptNeedsQueuedExpansion(off.config, MOSS, PAIR_PROSE, 0)).toBe(false);
  expect(promptNeedsQueuedExpansion(off.config, MOSS, SHORT, 0)).toBe(true);
  expect(promptNeedsQueuedExpansion(off.config, MOSS, 'Two women in a park.', 0)).toBe(true);
  expect(await expand(off, PAIR_PROSE, MOSS)).toBe(PAIR_PROSE);
  expect(reply.calls()).toBe(0);
  // Each switch is its own: with expansion off a long prompt is still laid out,
  // and a short one with nothing to lay out is not prepared at all.
  expect(promptNeedsQueuedExpansion(expandOff.config, MOSS, PAIR_PROSE, 0)).toBe(true);
  expect(promptNeedsQueuedExpansion(expandOff.config, MOSS, SHORT, 0)).toBe(false);
  expect(await expand(expandOff, PAIR_PROSE, MOSS)).toBe(PAIR_LAYOUT);
  expect(reply.calls()).toBe(1);
  // A MOSS row without a graph that takes the prompt unwrapped keeps prose.
  expect(promptNeedsQueuedExpansion(on.config, 'moss-base-variant', PAIR_PROSE, 0)).toBe(false);
  expect(await expand(on, PAIR_PROSE, 'moss-base-variant')).toBe(PAIR_PROSE);
  expect(reply.calls()).toBe(1);
  // No other family is ever laid out.
  for (const modelId of [H3, 'gpt-image-2.6-sunburst']) {
    expect(promptNeedsQueuedExpansion(on.config, modelId, PAIR_PROSE, 0)).toBe(false);
  }
});

test('a refusal from the layout writer stops the batch like any other writer refusal', async () => {
  setTextModelProviderForTests(fakeProvider(async function* () {
    await Promise.resolve();
    yield { type: 'delta', text: "I'm sorry, but I can't help with that request." } satisfies EnhanceChunk;
    yield { type: 'done' } satisfies EnhanceChunk;
  }));
  const runtime = testRuntime({ seedLegacyText: true, LOG_LEVEL: 'info' });

  const failure = await expand(runtime, PAIR_PROSE, MOSS).catch((error: unknown) => error);
  expect(failure).toBeInstanceOf(WriterRefusedError);
});

test('a word-for-word layout of a short prompt is accepted: words are counted per field, not on the JSON', async () => {
  // 16 words in three fields. As whitespace tokens the compact JSON has 14,
  // which is under nine tenths.
  const prose = 'Two women stand side by side. The left one wears red. The right one wears blue.';
  const layout = JSON.stringify({
    summary: 'Two women stand side by side.',
    items: [{ slot: 'left', caption: 'The left one wears red.' }, { slot: 'right', caption: 'The right one wears blue.' }],
  });
  replying(layout);
  const runtime = testRuntime({ seedLegacyText: true, LOG_LEVEL: 'info', MOSS_AUTO_EXPAND: 'false' });

  expect(await expand(runtime, prose, MOSS)).toBe(layout);
  expect(logRecords(runtime.logs).find((entry) => entry.event === 'moss_prompt_laid_out'))
    .toMatchObject({ beforeWords: 16, afterWords: 16 });
});

test('spatial language in independent panels does not force opposite views', async () => {
  const { config, logger, text } = testRuntime({ seedLegacyText: true });
  const deps = { config, logger, text, userId: 'alice', signal: AbortSignal.timeout(5000) };
  const prose = 'Two panels side by side. Left panel: Ada stands in front of a blue door. Right panel: Ben sits with trees behind him.';
  replying(JSON.stringify({ arrangement: 'columns', panels: 2, contact: false, regions: [
    { label: 'character', ids: [2], panel: 1 }, { label: 'character', ids: [3], panel: 2 },
  ] }));
  for (const mode of ['auto', 'preserve', 'layout'] as const) {
    const preview = await prepareMoss(prose, MOSS, '16:9', deps, { mode });
    expect(preview.plan?.items.map((item) => item.subjectId)).toEqual(['s1', 's2']);
    expect(preview.plan?.subjects.map((s) => s.description)).toEqual([
      'Left panel: Ada stands in front of a blue door.', 'Right panel: Ben sits with trees behind him.',
    ]);
  }
  replying(JSON.stringify({ items: [] }));
  const views = await prepareMoss('A front-and-back diptych. A woman in red.', MOSS, '16:9', deps, { mode: 'auto' });
  expect(views.plan?.items.map((item) => item.subjectId)).toEqual(['s1', 's1']);
});

test('Auto and Preserve plan both views when only the view directions identify the diptych', async () => {
  const { config, logger, text } = testRuntime({ seedLegacyText: true });
  const deps = { config, logger, text, userId: 'alice', signal: AbortSignal.timeout(5000) };
  const reply = replying(JSON.stringify({ items: [] }));
  for (const mode of ['auto', 'preserve'] as const) {
    for (const views of ['Front/back', 'Front-and-back', 'Front view and rear view']) {
      const prompt = views + '. A woman in red.';
      const result = await prepareMoss(prompt, MOSS, '16:9', deps, { mode });
      expect(result.prose).toBe(prompt);
      expect(result.plan?.items.map((item) => item.subjectId)).toEqual(['s1', 's1']);
    }
  }
  expect(reply.calls()).toBe(6);
});

test('explicit Enhance can polish without lengthening, automatic expansion cannot', async () => {
  const { config, logger, text } = testRuntime({ seedLegacyText: true });
  const deps = { config, logger, text, userId: 'alice', signal: AbortSignal.timeout(5000) };
  const prose = 'A woman playing her violin.';
  replying('A violinist performing.');
  expect((await prepareMoss(prose, MOSS, '1:1', deps, { mode: 'enhance' })).prose).toBe('A violinist performing.');
  expect((await prepareMoss(prose, MOSS, '1:1', deps, { mode: 'auto' })).prose).toBe(prose);
});

test('explicit Enhance reports unchanged text, missing writers and busy admission without masking refusal', async () => {
  const prompt = 'A violinist in a green coat.';
  const preview = (runtime: ReturnType<typeof testRuntime>, mode: 'enhance' | 'original' = 'enhance') => {
    const { config, logger, text } = runtime;
    return prepareMoss(prompt, MOSS, '1:1', { config, logger, text, userId: 'alice', signal: AbortSignal.timeout(5000) }, { mode });
  };
  const fallback = { prose: prompt, conditioning: prompt, fallback: 'No rewrite was applied. Using your original prompt.' };
  const reply = replying(prompt);
  expect(await preview(testRuntime({ seedLegacyText: false }))).toEqual(fallback);
  const runtime = testRuntime({ seedLegacyText: true, MAX_CONCURRENT_LLM_ENHANCE_PER_USER: '1' });
  const slot = enhancePool.acquire('alice');
  if (!slot.ok) throw new Error('expected enhance slot');
  try {
    expect(await preview(runtime)).toEqual(fallback);
  } finally { slot.release(); }
  expect(await preview(runtime, 'original')).toEqual({ prose: prompt, conditioning: prompt });
  expect(reply.calls()).toBe(0);
  expect(await preview(runtime)).toEqual(fallback);
  expect(reply.calls()).toBe(1);
  replying("I'm sorry, but I can't help with that request.");
  expect(await preview(runtime).catch((error: unknown) => error)).toBeInstanceOf(WriterRefusedError);
});

test('a MOSS row whose graph wraps the prompt in other text is never laid out', async () => {
  // The built-in row, overridden with a graph that joins a trigger word to the prompt.
  const root = mkdtempSync(join(tmpdir(), 'atelier-moss-wrapped-'));
  temps.push(root);
  const dir = join(root, MOSS);
  cpSync(join(BUILTIN_MODELS_DIR, MOSS), dir, { recursive: true });
  const manifestPath = join(dir, 'model.json');
  writeFileSync(manifestPath, JSON.stringify({ ...JSON.parse(readFileSync(manifestPath, 'utf8')) as object, overrides: true }));
  const graphPath = join(dir, 'workflow.json');
  const graph = JSON.parse(readFileSync(graphPath, 'utf8')) as Record<string, { class_type: string; inputs: Record<string, unknown> }>;
  const encoder = Object.values(graph).find((node) => node.inputs.text === '{{prompt}}');
  if (!encoder) throw new Error('the built-in MOSS graph has no prompt encoder');
  encoder.inputs.text = ['90', 0];
  graph['90'] = { class_type: 'StringConcatenate', inputs: { string_a: 'photo', string_b: '{{prompt}}', delimiter: '. ' } };
  writeFileSync(graphPath, JSON.stringify(graph));

  const reply = replying(PAIR_LAYOUT);
  const wrapped = testRuntime({ seedLegacyText: true, COMFYUI_MODELS_DIR: root, LOCAL_MODELS_USERS: 'alice' });
  expect(promptNeedsQueuedExpansion(wrapped.config, MOSS, PAIR_PROSE, 0)).toBe(false);
  expect(await expand(wrapped, PAIR_PROSE, MOSS)).toBe(PAIR_PROSE);
  expect(reply.calls()).toBe(0);
  // Its short prompts are still expanded.
  expect(promptNeedsQueuedExpansion(wrapped.config, MOSS, SHORT, 0)).toBe(true);
  expect(promptNeedsQueuedExpansion(wrapped.config, MOSS, 'Two women in a park.', 0)).toBe(true);
  // History replays a wrapped row's auto mode even though it has no box editor.
  const entry = findModel(MOSS, wrapped.config);
  if (!entry) throw new Error('missing wrapped model');
  expect(entry.model.mossLayout).toBe(false);
  const binding = spyOn(entry, 'bind').mockReturnValue(createMockProvider({ slowDelayMs: 1, tileDelays: undefined }));
  const base = { modelId: MOSS, ratio: '1:1', count: 1, prompt: SHORT };
  try {
    replying('A portrait of a violinist in a green coat on the stage of a small concert hall.');
    const events = await generateEvents(wrapped.app, { ...base, moss: { mode: 'auto' } }, 'alice');
    expect(events.some((e) => e.event === 'done')).toBe(true);
    for (const mode of ['layout', 'diptych']) {
      const response = await jsonRequest(wrapped.app, '/api/generate', { ...base, moss: { mode } }, 'alice');
      expect(response.status).toBe(400);
    }
  } finally { binding.mockRestore(); }
  // The same prompt on the built-in graph is laid out.
  const builtin = testRuntime({ seedLegacyText: true });
  expect(promptNeedsQueuedExpansion(builtin.config, MOSS, PAIR_PROSE, 0)).toBe(true);
});

test('MOSS expansion gives up on its own timeout knob', async () => {
  setTextModelProviderForTests(fakeProvider(async function* (_prompt, _images, signal) {
    await waitForAbort(signal);
    if (!signal.aborted) yield { type: 'done' } satisfies EnhanceChunk;
  }));
  const runtime = testRuntime({ seedLegacyText: true, LOG_LEVEL: 'info', MOSS_EXPAND_TIMEOUT_MS: '1000' });

  expect(await expand(runtime, SHORT, MOSS)).toBe(SHORT);
  const skipped = logRecords(runtime.logs).find((entry) => entry.event === 'moss_prompt_expand_skipped');
  expect(skipped?.skipReason).toBe('timeout');
});

test('H3_IMAGE_AUTO_EXPAND=false turns the preparation predicate and the pass off', async () => {
  const reply = replying(EXPANDED);
  const on = testRuntime({ seedLegacyText: true });
  const off = testRuntime({ seedLegacyText: true, H3_IMAGE_AUTO_EXPAND: 'false' });

  expect(promptNeedsQueuedExpansion(on.config, H3, SHORT, 0)).toBe(true);
  expect(promptNeedsQueuedExpansion(on.config, H3, wordPrompt(60), 0)).toBe(false);
  expect(promptNeedsQueuedExpansion(off.config, H3, SHORT, 0)).toBe(false);
  expect(await expand(off, SHORT)).toBe(SHORT);
  expect(reply.calls()).toBe(0);
});

test('fails open on a provider failure or a thrown provider', async () => {
  let attempt = 0;
  setTextModelProviderForTests(fakeProvider(async function* () {
    await Promise.resolve();
    attempt += 1;
    if (attempt === 1) {
      yield { type: 'failed', status: 403, detail: 'refused' } satisfies EnhanceChunk;
      return;
    }
    throw new Error('upstream crashed');
  }));
  const runtime = testRuntime({ seedLegacyText: true, LOG_LEVEL: 'info' });

  expect(await expand(runtime, SHORT)).toBe(SHORT);
  expect(await expand(runtime, SHORT)).toBe(SHORT);
  const reasons = logRecords(runtime.logs)
    .filter((entry) => entry.event === 'h3_image_prompt_expand_skipped')
    .map((entry) => entry.skipReason);
  expect(reasons).toEqual(['provider-failed', 'error']);
});

test('gives up on its own timeout knob and keeps the original prompt', async () => {
  setTextModelProviderForTests(fakeProvider(async function* (_prompt, _images, signal) {
    await waitForAbort(signal);
    if (!signal.aborted) yield { type: 'done' } satisfies EnhanceChunk;
  }));
  const runtime = testRuntime({ seedLegacyText: true, LOG_LEVEL: 'info', H3_IMAGE_EXPAND_TIMEOUT_MS: '1000' });

  expect(await expand(runtime, SHORT)).toBe(SHORT);
  expect(skipReason(runtime)).toBe('timeout');
});

test('gives up when the batch is canceled underneath it', async () => {
  const canceled = new AbortController();
  setTextModelProviderForTests(fakeProvider(async function* (_prompt, _images, signal) {
    canceled.abort();
    await waitForAbort(signal);
    if (!signal.aborted) yield { type: 'done' } satisfies EnhanceChunk;
  }));
  const runtime = testRuntime({ seedLegacyText: true, LOG_LEVEL: 'info' });

  expect(await expand(runtime, SHORT, H3, canceled.signal)).toBe(SHORT);
  expect(skipReason(runtime)).toBe('batch-canceled');
});

test('a stream that ends without completing cannot replace the prompt', async () => {
  setTextModelProviderForTests(fakeProvider(async function* () {
    await Promise.resolve();
    yield { type: 'delta', text: EXPANDED } satisfies EnhanceChunk;
  }));
  const runtime = testRuntime({ seedLegacyText: true, LOG_LEVEL: 'info' });

  expect(await expand(runtime, SHORT)).toBe(SHORT);
  // The accumulating rewrite reports a stream without its terminal as a failure.
  expect(skipReason(runtime)).toBe('provider-failed');
});

for (const [label, text, reason] of [
  ['empty output', '   \n', 'empty'],
  ['refusal prose', 'I can’t fulfill this request. It describes a sexualized depiction of a 15-year-old.', 'refusal'],
  ['an over-long output', `${wordPrompt(80)} ${'x'.repeat(MAX_PROMPT_CHARS)}`, 'over-char-limit'],
  ['an output that is not longer', 'an adult woman reads near the window', 'not-longer'],
] as const) {
  test(`handles ${label}`, async () => {
    replying(text);
    const runtime = testRuntime({ seedLegacyText: true, LOG_LEVEL: 'info' });

    if (reason === 'refusal') {
      const failure = await expand(runtime, SHORT).catch((error: unknown) => error);
      expect(failure).toEqual(new Error('The writer refused this prompt.'));
    } else expect(await expand(runtime, SHORT)).toBe(SHORT);
    expect(skipReason(runtime)).toBe(reason);
  });
}

describe('Ideogram caption conversion', () => {
  const IDEOGRAM = 'ideogram-4-6';
  const CAPTION = {
    compositional_deconstruction: {
      elements: [{ desc: 'An adult woman reading in an armchair by the window, left of centre.', type: 'obj' }],
      background: 'A small living room with white walls and a wooden floor.',
    },
    aspect_ratio: '3:4',
    high_level_description: 'A candid phone photo of a woman reading by a window.',
  };
  const NORMALIZED = '{"high_level_description":"A candid phone photo of a woman reading by a window.",'
    + '"compositional_deconstruction":{"background":"A small living room with white walls and a wooden floor.",'
    + '"elements":[{"type":"obj","desc":"An adult woman reading in an armchair by the window, left of centre."}]}}';
  const EDIT = { instruction_caption: { high_level_instruction: 'The woman from image 1 in a red jacket' } };
  const EDIT_NORMALIZED = '{"instruction_caption":{"high_level_instruction":"The woman from image 1 in a red jacket",'
    + '"content_change_instructions":[],"content_that_stay_the_same":[],"style_change_instructions":[],"style_that_stay_the_same":[]}}';

  function ideogramSkips(runtime: ReturnType<typeof testRuntime>): unknown[] {
    return logRecords(runtime.logs)
      .filter((entry) => entry.event === 'ideogram_prompt_caption_skipped')
      .map((entry) => entry.skipReason);
  }

  test('converts a prose prompt of any length with the caption writer and stores the normalised caption', async () => {
    const seen: { prompt: string; images: number; systemPrompt?: string }[] = [];
    setTextModelProviderForTests(fakeProvider(async function* (prompt, images, _signal, systemPrompt) {
      await Promise.resolve();
      seen.push({ prompt, images: images.length, ...(systemPrompt === undefined ? {} : { systemPrompt }) });
      yield { type: 'delta', text: `\`\`\`json\n${JSON.stringify(CAPTION, null, 2)}\n\`\`\`` } satisfies EnhanceChunk;
      yield { type: 'done' } satisfies EnhanceChunk;
    }));
    const runtime = testRuntime({ seedLegacyText: true, LOG_LEVEL: 'info' });
    const long = wordPrompt(300);

    expect(await expand(runtime, SHORT, IDEOGRAM)).toBe(NORMALIZED);
    expect(await expand(runtime, long, IDEOGRAM)).toBe(NORMALIZED);
    expect(seen).toEqual([
      { prompt: SHORT, images: 0, systemPrompt: IDEOGRAM_ENHANCE_SYSTEM_PROMPT },
      { prompt: long, images: 0, systemPrompt: IDEOGRAM_ENHANCE_SYSTEM_PROMPT },
    ]);
    expect(logRecords(runtime.logs).filter((entry) => entry.event === 'ideogram_prompt_captioned')).toHaveLength(2);
    // Content-free: no prompt or caption text reaches the logs.
    expect(runtime.logs.some((line) => line.includes('reading by a window') || line.includes('armchair'))).toBe(false);
  });

  test('with reference pictures the edit writer sees them and only an instruction caption is accepted', async () => {
    const seen: { widths: (number | undefined)[]; systemPrompt?: string }[] = [];
    let reply = JSON.stringify(CAPTION);
    setTextModelProviderForTests(fakeProvider(async function* (_prompt, images, _signal, systemPrompt) {
      const widths = await Promise.all(images.map(async (image) => (await sharp(image.bytes).metadata()).width));
      seen.push({ widths, ...(systemPrompt === undefined ? {} : { systemPrompt }) });
      yield { type: 'delta', text: reply } satisfies EnhanceChunk;
      yield { type: 'done' } satisfies EnhanceChunk;
    }));
    const runtime = testRuntime({ seedLegacyText: true, LOG_LEVEL: 'info' });
    const pictures = [await picture(16), await picture(24)];

    expect(await expand(runtime, 'make her jacket red', IDEOGRAM, undefined, pictures)).toBe('make her jacket red');
    reply = JSON.stringify(EDIT);
    expect(await expand(runtime, 'make her jacket red', IDEOGRAM, undefined, pictures)).toBe(EDIT_NORMALIZED);
    expect(seen).toEqual([
      { widths: [16, 24], systemPrompt: IDEOGRAM_EDIT_ENHANCE_SYSTEM_PROMPT },
      { widths: [16, 24], systemPrompt: IDEOGRAM_EDIT_ENHANCE_SYSTEM_PROMPT },
    ]);
    expect(ideogramSkips(runtime)).toEqual(['not-a-caption']);
  });

  test('asks the caption writer for JSON mode with and without pictures; other expansions do not', async () => {
    const formats: unknown[] = [];
    setTextModelProviderForTests(fakeProvider(async function* (_prompt, images, _signal, _systemPrompt, opts) {
      await Promise.resolve();
      formats.push(opts?.responseFormat ?? 'none');
      yield { type: 'delta', text: JSON.stringify(images.length > 0 ? EDIT : CAPTION) } satisfies EnhanceChunk;
      yield { type: 'done' } satisfies EnhanceChunk;
    }));
    const runtime = testRuntime({ seedLegacyText: true, LOG_LEVEL: 'info' });

    expect(await expand(runtime, SHORT, IDEOGRAM)).toBe(NORMALIZED);
    expect(await expand(runtime, 'make her jacket red', IDEOGRAM, undefined, [await picture(16)])).toBe(EDIT_NORMALIZED);
    await expand(runtime, SHORT, MOSS);
    expect(formats).toEqual(['json_object', 'json_object', 'none']);
  });

  test('a caption that outgrows the prompt limit once normalised is skipped as over-char-limit', async () => {
    // Normalising adds the four instruction lists, so a reply just inside the limit ends just over it.
    const shell = JSON.stringify({ instruction_caption: { high_level_instruction: '' } });
    const reply = JSON.stringify({ instruction_caption: { high_level_instruction: 'a'.repeat(MAX_PROMPT_CHARS - shell.length) } });
    expect(reply.length).toBe(MAX_PROMPT_CHARS);
    setTextModelProviderForTests(fakeProvider(async function* () {
      await Promise.resolve();
      yield { type: 'delta', text: reply } satisfies EnhanceChunk;
      yield { type: 'done' } satisfies EnhanceChunk;
    }));
    const runtime = testRuntime({ seedLegacyText: true, LOG_LEVEL: 'info' });

    expect(await expand(runtime, 'make her jacket red', IDEOGRAM, undefined, [await picture(16)])).toBe('make her jacket red');
    expect(ideogramSkips(runtime)).toEqual(['over-char-limit']);
  });

  test('without pictures an instruction caption or prose reply is rejected and the prompt renders as written', async () => {
    let reply = JSON.stringify(EDIT);
    setTextModelProviderForTests(fakeProvider(async function* () {
      await Promise.resolve();
      yield { type: 'delta', text: reply } satisfies EnhanceChunk;
      yield { type: 'done' } satisfies EnhanceChunk;
    }));
    const runtime = testRuntime({ seedLegacyText: true, LOG_LEVEL: 'info' });

    expect(await expand(runtime, SHORT, IDEOGRAM)).toBe(SHORT);
    reply = EXPANDED;
    expect(await expand(runtime, SHORT, IDEOGRAM)).toBe(SHORT);
    expect(ideogramSkips(runtime)).toEqual(['not-a-caption', 'not-a-caption']);
  });

  test("an assigned caption writer serves the conversion over the user's Enhance pick; without one Enhance routing applies", async () => {
    // A prose reply is rejected, and the skip log names the model that wrote it.
    replying(EXPANDED);
    const runtime = testRuntime({ seedLegacyText: true, LOG_LEVEL: 'info' });
    const mimo = legacyTextModelId(runtime.db, 'mimo');
    const grok = legacyTextModelId(runtime.db, 'grok');
    runtime.db.run('INSERT OR IGNORE INTO users (id, created_at) VALUES (?, ?)', ['alice', Date.now()]);
    runtime.text.store.writeUserPick('alice', 'enhance', { modelId: mimo, effort: null });
    const writers = () => logRecords(runtime.logs)
      .filter((entry) => entry.event === 'ideogram_prompt_caption_skipped')
      .map((entry) => entry.textModelId);

    runtime.text.store.setDefault('caption', grok);
    expect(await expand(runtime, SHORT, IDEOGRAM)).toBe(SHORT);
    expect(await expand(runtime, 'make her jacket red', IDEOGRAM, undefined, [await picture(16)])).toBe('make her jacket red');
    runtime.text.store.setDefault('caption', null);
    expect(await expand(runtime, SHORT, IDEOGRAM)).toBe(SHORT);
    expect(writers()).toEqual([grok, grok, mimo]);
  });

  test('a prompt that already is a caption is kept without a call', async () => {
    const reply = replying(EXPANDED);
    const runtime = testRuntime({ seedLegacyText: true });
    const written = JSON.stringify(CAPTION);

    expect(await expand(runtime, written, IDEOGRAM)).toBe(written);
    expect(promptNeedsQueuedExpansion(runtime.config, IDEOGRAM, written, 0)).toBe(false);
    expect(promptNeedsQueuedExpansion(runtime.config, IDEOGRAM, SHORT, 0)).toBe(true);
    expect(promptNeedsQueuedExpansion(runtime.config, IDEOGRAM, wordPrompt(400), 0)).toBe(true);
    expect(reply.calls()).toBe(0);
  });

  test('IDEOGRAM_AUTO_CAPTION=false turns the predicate and the pass off', async () => {
    const reply = replying(JSON.stringify(CAPTION));
    const off = testRuntime({ seedLegacyText: true, IDEOGRAM_AUTO_CAPTION: 'false' });

    expect(promptNeedsQueuedExpansion(off.config, IDEOGRAM, SHORT, 0)).toBe(false);
    expect(await expand(off, SHORT, IDEOGRAM)).toBe(SHORT);
    expect(reply.calls()).toBe(0);
    // The switch is Ideogram-only.
    expect(promptNeedsQueuedExpansion(off.config, H3, SHORT, 0)).toBe(true);
  });

  test('gives up on its own timeout knob and keeps the original prompt', async () => {
    setTextModelProviderForTests(fakeProvider(async function* (_prompt, _images, signal) {
      await waitForAbort(signal);
      if (!signal.aborted) yield { type: 'done' } satisfies EnhanceChunk;
    }));
    const runtime = testRuntime({ seedLegacyText: true, LOG_LEVEL: 'info', IDEOGRAM_CAPTION_TIMEOUT_MS: '1000' });

    expect(await expand(runtime, SHORT, IDEOGRAM)).toBe(SHORT);
    expect(ideogramSkips(runtime)).toEqual(['timeout']);
  });

  test('an unreadable reference picture fails open without a call', async () => {
    const reply = replying(JSON.stringify(EDIT));
    const runtime = testRuntime({ seedLegacyText: true, LOG_LEVEL: 'info' });

    expect(await expand(runtime, SHORT, IDEOGRAM, undefined, [new Uint8Array([1, 2, 3])])).toBe(SHORT);
    expect(reply.calls()).toBe(0);
    expect(ideogramSkips(runtime)).toEqual(['reference-unreadable']);
  });
});
