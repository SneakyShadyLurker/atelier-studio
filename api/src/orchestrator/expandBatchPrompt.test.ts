import { afterEach, beforeEach, describe, expect, test } from 'bun:test';
import { MAX_PROMPT_CHARS } from '@atelier/shared';
import { setTextModelProviderForTests } from '../providers/text/registry';
import { legacyTextModelId, restoreFetch, testRuntime } from '../test/helpers';
import { resetLlmAdmissionForTests } from './llmAdmission';
import {
  type EnhanceChunk,
  type TestTextFeatureProvider,
} from '../providers/text/featureHelpers';
import sharp from 'sharp';
import {
  H3_IMAGE_EDIT_ENHANCE_SYSTEM_PROMPT,
  H3_IMAGE_ENHANCE_SYSTEM_PROMPT,
  IDEOGRAM_EDIT_ENHANCE_SYSTEM_PROMPT,
  IDEOGRAM_ENHANCE_SYSTEM_PROMPT,
  MOSS_ENHANCE_SYSTEM_PROMPT,
} from '../prompts/enhanceSystemPrompt';
import { H3_IMAGE_PROMPT_EXPAND_BELOW_WORDS, MOSS_PROMPT_EXPAND_BELOW_WORDS } from '../prompts/promptBudget';
import { expandBatchPrompt } from './expandBatchPrompt';
import { needsQueuedPromptPreparation } from './queuedPromptPreparation';

beforeEach(() => {
  restoreFetch();
  resetLlmAdmissionForTests();
});

afterEach(() => {
  restoreFetch();
  setTextModelProviderForTests(null);
  resetLlmAdmissionForTests();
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
  expect(needsQueuedPromptPreparation(runtime.config, H3, written, 1, () => true)).toBe(false);
  expect(reply.calls()).toBe(0);
  // Without pictures the same short text is an ordinary short prompt.
  expect(needsQueuedPromptPreparation(runtime.config, H3, written, 0, () => true)).toBe(true);
  expect(needsQueuedPromptPreparation(runtime.config, H3, 'make her jacket red', 1, () => true)).toBe(true);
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

test('leaves Krea and both H3 video prompts untouched without a call', async () => {
  const reply = replying(EXPANDED);
  const runtime = testRuntime({ seedLegacyText: true });

  for (const modelId of ['krea-2-gonzalomo', 'minimax-h3-i2v', 'minimax-h3-t2v']) {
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

  expect(needsQueuedPromptPreparation(on.config, MOSS, SHORT, 0, () => true)).toBe(true);
  expect(needsQueuedPromptPreparation(on.config, MOSS, wordPrompt(60), 0, () => true)).toBe(false);
  expect(needsQueuedPromptPreparation(off.config, MOSS, SHORT, 0, () => true)).toBe(false);
  expect(needsQueuedPromptPreparation(off.config, H3, SHORT, 0, () => true)).toBe(true);
  expect(await expand(off, SHORT, MOSS)).toBe(SHORT);
  expect(reply.calls()).toBe(0);
  // The H3 switch does not reach MOSS either.
  const h3Off = testRuntime({ seedLegacyText: true, H3_IMAGE_AUTO_EXPAND: 'false' });
  expect(needsQueuedPromptPreparation(h3Off.config, MOSS, SHORT, 0, () => true)).toBe(true);
  expect(needsQueuedPromptPreparation(h3Off.config, H3, SHORT, 0, () => true)).toBe(false);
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

  expect(needsQueuedPromptPreparation(on.config, H3, SHORT, 0, () => true)).toBe(true);
  expect(needsQueuedPromptPreparation(on.config, H3, wordPrompt(60), 0, () => true)).toBe(false);
  expect(needsQueuedPromptPreparation(off.config, H3, SHORT, 0, () => true)).toBe(false);
  // The switch is H3-only: Krea condensation keeps its own trigger.
  expect(needsQueuedPromptPreparation(off.config, 'krea-2-gonzalomo', wordPrompt(400), 0, () => true)).toBe(true);
  // A user who turned "Condense long prompts" off gets no preparation at all.
  expect(needsQueuedPromptPreparation(on.config, 'krea-2-gonzalomo', wordPrompt(400), 0, () => false)).toBe(false);
  // The switch is read only for a condensation candidate.
  const unread = () => { throw new Error('condense switch read for a non-candidate'); };
  expect(needsQueuedPromptPreparation(on.config, H3, SHORT, 0, unread)).toBe(true);
  expect(needsQueuedPromptPreparation(on.config, 'krea-2-gonzalomo', SHORT, 0, unread)).toBe(false);
  expect(needsQueuedPromptPreparation(on.config, 'krea-2-gonzalomo', SHORT, 0, () => true)).toBe(false);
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
    expect(needsQueuedPromptPreparation(runtime.config, IDEOGRAM, written, 0, () => true)).toBe(false);
    expect(needsQueuedPromptPreparation(runtime.config, IDEOGRAM, SHORT, 0, () => true)).toBe(true);
    expect(needsQueuedPromptPreparation(runtime.config, IDEOGRAM, wordPrompt(400), 0, () => true)).toBe(true);
    expect(reply.calls()).toBe(0);
  });

  test('IDEOGRAM_AUTO_CAPTION=false turns the predicate and the pass off', async () => {
    const reply = replying(JSON.stringify(CAPTION));
    const off = testRuntime({ seedLegacyText: true, IDEOGRAM_AUTO_CAPTION: 'false' });

    expect(needsQueuedPromptPreparation(off.config, IDEOGRAM, SHORT, 0, () => true)).toBe(false);
    expect(await expand(off, SHORT, IDEOGRAM)).toBe(SHORT);
    expect(reply.calls()).toBe(0);
    // The switch is Ideogram-only.
    expect(needsQueuedPromptPreparation(off.config, H3, SHORT, 0, () => true)).toBe(true);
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
