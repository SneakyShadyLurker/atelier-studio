import { afterEach, beforeEach, expect, test } from 'bun:test';
import { createElement } from 'react';
import Toast from '../components/Toast';
import { act, fireEvent, render, renderHook, waitFor } from '@testing-library/react';
import type { AiFillBatchItem, GenerateRequest, Model, PromptLibraryResponse } from '@atelier/shared';
import { ApiError } from '../api/client';
import { loadRollQueue, setRollQueueScope } from '../lib/rollQueuePersist';
import { resolveSentence } from '../lib/sentence';
import { rollFromPins } from '../lib/wordLocks';
import { initialAtelierState, useAtelierStore, type ToastAction } from '../store/atelier';
import { useRollQueueSubmit } from './useRollQueueSubmit';

const model = { id: 'sun', name: 'Sun', pool: 'shared', backend: 'cloud' } as unknown as Model;
const stamp = { sortOrder: 0, createdAt: 0, updatedAt: 0 };
const normal = 'Over the hills, {{var::weather}}';
const nested = '{{var::weather}}';
const state = useAtelierStore.getState;
const realFetch = globalThis.fetch;
const fills: AiFillBatchItem[][] = [];
const rewrites: string[] = [];
const filled = (item: AiFillBatchItem) => ({ prompt: item.staticSegments.join('sunset'), fills: ['sunset'] });
const sse = (event: string, value: unknown) => 'event: ' + event + '\ndata: ' + JSON.stringify(value) + '\n\n';

beforeEach(() => {
  useAtelierStore.setState(initialAtelierState, true);
  setRollQueueScope(crypto.randomUUID());
  fills.length = 0;
  rewrites.length = 0;
  globalThis.fetch = ((input: RequestInfo | URL, init?: RequestInit) => {
    const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
    const body = typeof init?.body === 'string' ? init.body : '{}';
    const response = (text: string) => Promise.resolve(new Response(text, { headers: { 'Content-Type': 'text/event-stream' } }));
    if (url.includes('/enhance-prompt')) {
      const { prompt } = JSON.parse(body) as { prompt: string };
      rewrites.push(prompt);
      return response(sse('delta', { text: 'Paint ' + prompt }) + sse('done', {}));
    }
    if (url.includes('/prompts/ai-fill/batch')) {
      const { items } = JSON.parse(body) as { items: AiFillBatchItem[] };
      fills.push(items);
      return response(sse('result', { items: items.map(item => ({ ok: true, ...filled(item) })) }));
    }
    if (!url.includes('/prompts/ai-fill')) return Promise.reject(new Error('Unexpected request'));
    const item = JSON.parse(body) as AiFillBatchItem;
    fills.push([item]);
    return response(sse('result', filled(item)));
  }) as typeof fetch;
});
afterEach(() => { globalThis.fetch = realFetch; });

function mount(body = normal, opts: {
  destination?: string;
  literal?: boolean;
  pending?: boolean;
  model?: Model;
  post?: (req: GenerateRequest, accept: () => void) => Promise<void>;
} = {}) {
  const library: PromptLibraryResponse = {
    templates: [{ ...stamp, id: 'tid', name: 'weather', body }], dimensions: [],
    variableLists: [{
      ...stamp, id: 'list', name: 'weather',
      options: Array.from({ length: opts.literal ? 1 : 24 }, (_, i) => ({
        id: 'o-' + String(i), listId: 'list', tagIds: [], weight: 1, sortOrder: i,
        value: opts.literal ? nested : 'sky ' + String(i),
      })),
    }],
  };
  state().setDraft({ prompt: body, roll: rollFromPins(body, 'tid', 10, {}) });
  const requests: GenerateRequest[] = [];
  const toasts: string[] = [];
  const actions: ToastAction[] = [];
  const hook = renderHook(() => useRollQueueSubmit({
    collectionId: opts.destination,
    effectiveModel: opts.model ?? model, effectiveRatio: '1:1', effectiveDuration: undefined,
    generate: (req, options) => {
      requests.push(req);
      return opts.post?.(req, () => { options?.onAccepted?.('accepted'); }) ?? Promise.resolve();
    },
    fireGenerate: () => { throw new Error('Unexpected BYOK'); },
    setComposerExpanded: () => undefined,
    addToast: (text, _tone, _duration, action) => { if (action) actions.push(action); toasts.push(text); return ''; },
    library: opts.pending ? undefined : library, libraryPending: !!opts.pending,
  }));
  function shown() {
    const { roll } = state().draft;
    if (!roll) throw new Error('Missing roll');
    return { roll, body, sentence: resolveSentence(body, library, roll) };
  }
  function press(enhance = false) {
    const atPress = shown();
    hook.result.current.submitSentence(atPress, enhance);
    return atPress.sentence.text;
  }
  return { ...hook, shown, press, requests, toasts, actions };
}

test('a queue restart without a fresh desk target uses the image lock, never an old picker lock', async () => {
  const h = mount(normal, { destination: 'night' });
  act(() => {
    state().setPickerSeed(87);
    state().setPickerLockSeed(true);
    state().setDraft({ imageSeed: { locked: true, value: 157 } });
    state().stashRoll({ id: 'idea', text: 'Northern sky', source: 'brainstorm', seed: 1 });
    h.result.current.resumeQueue();
  });
  await waitFor(() => { expect(h.requests).toHaveLength(1); });
  expect(h.requests[0]).toMatchObject({ prompt: 'Northern sky', collectionId: 'night', seed: 157 });
});

for (const mixed of [true, false]) {
  test('Resume waits for acceptance and ' + (mixed ? 'keeps a mixed search' : 'opens one saved destination'), async () => {
    const first = Promise.withResolvers<undefined>();
    const h = mount(normal, { destination: 'night', post: async (_req, accept) => {
      await first.promise;
      accept();
    } });
    state().navigate({ kind: 'pinned' }, 'dusk');
    state().followSubmissions(true);
    state().setDraft({ rollQueue: [
      { id: 'saved', text: 'First', source: 'sweep', seed: 1, submission: {
        request: { modelId: model.id, ratio: '1:1', count: 1, collectionId: mixed ? 'day' : 'night' },
        lockedSeed: null, wantsMotion: false, motionFields: {},
      } },
      { id: 'new', text: 'Second', source: 'brainstorm', seed: 2 },
    ] });
    act(() => { h.result.current.resumeQueue(); });
    await waitFor(() => { expect(h.requests).toHaveLength(1); });
    expect(state().view).toEqual({ kind: 'pinned' });
    expect(state().q).toBe('dusk');
    await act(async () => { first.resolve(undefined); await first.promise; });
    await waitFor(() => { expect(state().draining).toBe(false); });
    expect(h.requests.map(r => r.collectionId)).toEqual([mixed ? 'day' : 'night', 'night']);
    expect(state().view).toEqual(mixed ? { kind: 'pinned' } : { kind: 'collection', id: 'night' });
    expect(state().q).toBe(mixed ? 'dusk' : '');
  });
}

test('ten synchronous presses use the ten displayed sentences and the same locked image seed', async () => {
  const h = mount();
  state().setPickerSeed(87);
  state().setPickerLockSeed(true);
  const seen: string[] = [];
  act(() => { for (let i = 0; i < 10; i++) seen.push(h.press()); });
  expect(new Set(seen).size).toBe(10);
  await waitFor(() => { expect(h.requests).toHaveLength(10); });
  expect(h.requests.map(r => r.prompt)).toEqual(seen);
  expect(h.requests.every(r => r.seed === 87 && r.provenance?.templateId === 'tid')).toBe(true);
  expect(new Set(h.requests.map(r => r.idempotencyKey)).size).toBe(10);
  expect(state().draft.prompt).toBe(normal);
});

test('literal grammar in values survives ordinary and enhanced presses', async () => {
  const h = mount(normal, { literal: true });
  act(() => { h.press(); h.press(true); });
  await waitFor(() => { expect(h.requests).toHaveLength(2); });
  expect(h.requests.map(r => r.prompt)).toEqual([normal, 'Paint ' + normal]);
  expect(rewrites).toEqual([normal]);
  expect(fills).toEqual([]);
});

test('coalescing fills only explicit instructions and never reads the changed draft', async () => {
  const h = mount(normal + ' at {{ai-fill: time}}', { literal: true });
  act(() => { h.press(); h.press(); state().setDraft({ prompt: 'unrelated' }); });
  await waitFor(() => { expect(h.requests).toHaveLength(2); });
  expect(fills).toHaveLength(1);
  expect(fills[0]).toHaveLength(2);
  for (const item of fills[0] ?? []) {
    expect(item.instructions).toEqual(['time']);
    expect(item.staticSegments).toEqual([normal + ' at ', '']);
  }
  expect(h.requests.map(r => r.prompt)).toEqual([normal + ' at sunset', normal + ' at sunset']);
});

test('a loading library blocks the press without changing the displayed roll', () => {
  const h = mount(normal, { pending: true });
  const before = h.shown();
  act(() => { h.press(); });
  expect(h.requests).toHaveLength(0);
  expect(state().draft.roll).toBe(before.roll);
  expect(h.toasts.join(' ')).toContain('still loading');
});

test('a frozen queue press waiting for a receipt transfers exactly once in press order', async () => {
  const first = Promise.withResolvers<undefined>();
  const h = mount(normal, { post: () => first.promise });
  try {
    act(() => { h.press(); });
    await waitFor(() => { expect(h.requests).toHaveLength(1); });
    const stash = (text: string) => state().stashRoll({ id: crypto.randomUUID(), text, seed: 1, source: 'sweep', resolved: true });
    stash('Before');
    const displayed = h.shown().sentence.text;
    act(() => { h.press(); });
    stash('After');
    const waiting = loadRollQueue();
    expect(waiting.map(r => r.text)).toEqual(['Before', displayed, 'After']);
    first.resolve(undefined);
    await waitFor(() => { expect(h.requests).toHaveLength(4); });
    expect(h.requests.slice(1).map(r => r.idempotencyKey)).toEqual(waiting.map(r => r.id));
    await waitFor(() => { expect(loadRollQueue()).toHaveLength(0); });
    expect(state().draft.rollQueue).toHaveLength(0);
  } finally {
    first.resolve(undefined);
  }
});

test('Stop keeps a frozen queue press waiting behind an earlier receipt', async () => {
  const first = Promise.withResolvers<undefined>();
  const h = mount(normal, { post: () => first.promise });
  try {
    act(() => { h.press(); });
    await waitFor(() => { expect(h.requests).toHaveLength(1); });
    state().stashRoll({ id: crypto.randomUUID(), text: 'Evening', seed: 1, source: 'sweep', resolved: true });
    const displayed = h.shown().sentence.text;
    act(() => { h.press(); });
    const waiting = loadRollQueue();
    act(() => { h.result.current.stopDraining(); });
    first.resolve(undefined);
    await waitFor(() => { expect(state().draft.rollQueue.map(r => r.text)).toEqual(['Evening', displayed]); });
    expect(waiting.map(r => r.text)).toEqual(['Evening', displayed]);
    expect(loadRollQueue().map(r => r.id)).toEqual(waiting.map(r => r.id));
    expect(h.requests).toHaveLength(1);
  } finally {
    first.resolve(undefined);
  }
});

for (const suffix of ['', ' at {{ai-fill: time}}']) {
  test('Stop and reload keep the pressed sentence behind a sweep' + suffix, async () => {
    const h = mount(normal + suffix);
    const prior = ['First', 'Second', 'Third'];
    for (const text of prior) {
      state().stashRoll({ id: crypto.randomUUID(), text, seed: 1, source: 'sweep', resolved: true });
    }
    const displayed = h.shown().sentence.text;
    act(() => { h.press(); });
    const during = loadRollQueue();
    act(() => { h.result.current.stopDraining(); });
    await waitFor(() => { expect(state().draining).toBe(false); });
    const after = loadRollQueue();
    expect(h.requests).toHaveLength(0);
    expect(h.shown().sentence.text).not.toBe(displayed);
    expect(during.map(r => r.text)).toEqual([...prior, displayed]);
    expect(after.map(r => r.id)).toEqual(during.map(r => r.id));
    expect(state().draft.rollQueue.map(r => r.id)).toEqual(during.map(r => r.id));
    h.unmount();
    useAtelierStore.setState(initialAtelierState, true);
    const resumed = mount('');
    state().setDraft({ rollQueue: after });
    act(() => { resumed.result.current.resumeQueue(); });
    await waitFor(() => { expect(resumed.requests).toHaveLength(4); });
    expect(resumed.requests.map(r => r.idempotencyKey)).toEqual(during.map(r => r.id));
    expect(resumed.requests.map(r => r.prompt)).toEqual([...prior, displayed.replace('{{ai-fill: time}}', 'sunset')]);
    await waitFor(() => { expect(loadRollQueue()).toHaveLength(0); });
  });
}

test('capacity requeue, Stop, restore and Resume retain the frozen fill and key', async () => {
  const h = mount(normal + ' at {{ai-fill: time}}', {
    literal: true, model: { ...model, pool: 'local' },
    post: () => Promise.reject(new ApiError(429, 'queue full', { code: 'QUEUE_FULL', retry_after_seconds: 30 })),
  });
  act(() => { h.press(); });
  await waitFor(() => { expect(state().draft.rollQueue).toHaveLength(1); });
  act(() => { h.result.current.stopDraining(); });
  h.unmount();
  const saved = loadRollQueue();
  expect(saved).toHaveLength(1);
  expect(saved[0]?.resolved).toEqual({ instructions: ['time'], staticSegments: [normal + ' at ', ''] });
  useAtelierStore.setState(initialAtelierState, true);
  const resumed = mount('', { model: { ...model, pool: 'local' } });
  state().setDraft({ rollQueue: saved });
  act(() => { resumed.result.current.submitDraft(); });
  await waitFor(() => { expect(resumed.requests).toHaveLength(1); });
  expect(resumed.requests[0]).toEqual(h.requests[0]);
  expect(resumed.requests[0]?.aiFill?.staticSegments).toEqual([normal + ' at ', '']);
  expect(resumed.requests[0]?.idempotencyKey).toBe(saved[0]?.id);
  expect(fills).toEqual([]);
});

for (const family of ['moss', 'ideogram'] as const) {
  test(family + ' uses a layout exactly once when its frozen words roll on', async () => {
    const target = { ...model, mossLayout: family === 'moss', ideogramLayout: family === 'ideogram' };
    const h = mount(normal, { model: target });
    const first = h.shown().sentence.text;
    const common = { prompt: first, modelId: target.id, ratio: '1:1' as const };
    const caption = JSON.stringify({ high_level_description: first });
    state().setDraft(family === 'moss' ? {
      moss: { ...common, options: { mode: 'layout', plan: {
        version: 1, canvas: 'single', summary: first, subjects: [],
        items: [{ label: 'object', caption: 'cloud', bbox: [25, 30, 475, 970] }],
      } } },
    } : {
      ideogram: { ...common, references: [], options: { mode: 'layout', boxes: true, caption } },
    });
    act(() => { h.press(); h.press(); });
    await waitFor(() => { expect(h.requests).toHaveLength(2); });
    expect(h.requests[0]?.prompt).toBe(first);
    expect(h.requests[1]?.prompt).not.toBe(first);
    if (family === 'moss') {
      expect(h.requests[0]?.moss?.plan?.summary).toBe(first);
      expect(h.requests[1]?.moss?.mode).toBe('layout');
      expect(h.requests[1]?.moss?.plan).toBeUndefined();
    } else {
      expect(h.requests[0]?.ideogram?.caption).toBe(caption);
      expect(h.requests[1]?.ideogram).toMatchObject({ mode: 'layout', boxes: true });
      expect(h.requests[1]?.ideogram?.caption).toBeUndefined();
    }
  });
}

test('a past batch targets its own model, count and ratio before the previous draft can rerender', async () => {
  const h = mount();
  const shown = h.shown();
  const target = { model: { ...model, id: 'alternate' }, ratio: '4:5' as const, duration: undefined };
  act(() => {
    state().setDraft({ modelId: target.model.id, count: 3, ratio: '4:5' });
    h.result.current.submitSentence(shown, false, target);
  });
  await waitFor(() => { expect(h.requests).toHaveLength(1); });
  expect(h.requests[0]).toMatchObject({ modelId: target.model.id, prompt: shown.sentence.text, ratio: '4:5', count: 3 });
});

for (const family of ['moss', 'ideogram'] as const) {
  test('Resume binds the visible ' + family + ' mode without applying a preview to other words', async () => {
    const target = { ...model, mossLayout: family === 'moss', ideogramLayout: family === 'ideogram' };
    const h = mount(normal, { model: target });
    const first = h.shown().sentence.text;
    const common = { prompt: first, modelId: target.id, ratio: '1:1' as const };
    state().setDraft(family === 'moss' ? {
      moss: { ...common, options: { mode: 'layout', plan: {
        version: 1, canvas: 'single', summary: first, subjects: [],
        items: [{ label: 'object', caption: 'cloud', bbox: [25, 30, 475, 970] }],
      } } },
    } : {
      ideogram: { ...common, references: [], options: { mode: 'layout', boxes: true, caption: first } },
    });
    state().stashRoll({ id: crypto.randomUUID(), text: 'Evening', seed: 11, source: 'sweep', resolved: true });
    act(() => { h.result.current.resumeQueue({ model: target, ratio: '1:1', duration: undefined }); });
    await waitFor(() => { expect(h.requests).toHaveLength(1); });
    expect(h.requests[0]?.prompt).toBe('Evening');
    if (family === 'moss') expect(h.requests[0]?.moss).toEqual({ mode: 'layout' });
    else {
      expect(h.requests[0]?.ideogram).toMatchObject({ mode: 'layout', boxes: true });
      expect(h.requests[0]?.ideogram?.caption).toBeUndefined();
    }
  });
}

for (const kind of ['Enhance', 'buffered writer', 'writer preparing']) {
  test('Stop retains a frozen ' + kind + ' before its POST and Resume sends it once', async () => {
    const enhance = kind === 'Enhance';
    const h = mount(enhance ? normal : normal + ' at {{ai-fill: time}}');
    let display = '';
    const fetch = globalThis.fetch;
    try {
      if (kind === 'writer preparing') {
        let began = false;
        globalThis.fetch = ((_input: RequestInfo | URL, init?: RequestInit) => new Promise<Response>((_resolve, reject) => {
          began = true;
          init?.signal?.addEventListener('abort', () => { reject(new DOMException('Stopped', 'AbortError')); });
        })) as typeof fetch;
        act(() => { display = h.press(); });
        await waitFor(() => { expect(began).toBe(true); });
      } else {
        act(() => { display = h.press(enhance); });
      }
      expect(loadRollQueue().map(item => item.text)).toEqual([display]);
      act(() => { h.result.current.stopDraining(); });
      await waitFor(() => { expect(state().preparing).toBe(0); });
      expect(h.requests).toHaveLength(0);
      expect(h.shown().sentence.text).not.toBe(display);
      const saved = loadRollQueue();
      expect(saved.map(item => item.text)).toEqual([display]);
      expect(state().draft.rollQueue).toEqual(saved);
      globalThis.fetch = fetch;
      act(() => { h.result.current.resumeQueue(); });
      await waitFor(() => { expect(h.requests).toHaveLength(1); });
      expect(h.requests[0]?.prompt).toBe(enhance ? 'Paint ' + display : display.replace('{{ai-fill: time}}', 'sunset'));
      expect(h.requests[0]?.idempotencyKey).toBe(saved[0]?.id);
      await waitFor(() => { expect(loadRollQueue()).toHaveLength(0); });
    } finally {
      globalThis.fetch = fetch;
    }
  });
}

test('Stop while waiting for an answer recovers only the later paid variation in press order', async () => {
  const receipt = Promise.withResolvers<undefined>();
  const h = mount(normal + ' at {{ai-fill: time}}', { post: () => receipt.promise });
  const displays: string[] = [];
  try {
    act(() => { displays.push(h.press(), h.press()); });
    await waitFor(() => { expect(h.requests).toHaveLength(1); });
    expect(fills.flat()).toHaveLength(2);
    const later = { id: crypto.randomUUID(), text: 'Later', source: 'sweep' as const, seed: 1, awaitingPress: true as const };
    state().stashRoll(later);
    act(() => { h.result.current.stopDraining(); });
    const [first, second] = displays.map(display => display.replace('{{ai-fill: time}}', 'sunset'));
    if (!first || !second) throw new Error('Expected two displayed prompts');
    expect(h.requests[0]?.prompt).toBe(first);
    const saved = loadRollQueue();
    expect(saved.map(r => r.text)).toEqual([second, 'Later']);
    expect(saved[1]?.awaitingPress).toBe(true);
    receipt.resolve(undefined);
    act(() => { h.result.current.resumeQueue(); });
    await waitFor(() => { expect(h.requests).toHaveLength(3); });
    expect(h.requests.map(r => r.prompt)).toEqual([first, second, 'Later']);
    expect(fills.flat()).toHaveLength(2);
    expect(h.requests.slice(1).map(r => r.idempotencyKey)).toEqual(saved.map(item => item.id));
    await waitFor(() => { expect(loadRollQueue()).toHaveLength(0); });
  } finally {
    receipt.resolve(undefined);
  }
});

test('Stop cannot restore a frozen variation discarded by Clear', () => {
  const h = mount(normal + ' at {{ai-fill: time}}');
  act(() => { h.press(); state().clearRollQueue(); h.result.current.stopDraining(); });
  expect(state().draft.rollQueue).toEqual([]);
  expect(loadRollQueue()).toEqual([]);
  expect(h.requests).toEqual([]);
});

for (const blank of [false, true]) {
  test('a refused ' + (blank ? 'filled' : 'direct') + ' variation waits for its own retry with the exact request', async () => {
    let refused = true;
    const h = mount(normal + (blank ? ' at {{ai-fill: time}}' : ''), {
      post: () => refused ? Promise.reject(new ApiError(400, 'Refused')) : Promise.resolve(),
    });
    const first = h.shown().sentence.text;
    act(() => { h.press(); });
    const next = h.shown().sentence.text;
    expect(next).not.toBe(first);
    await waitFor(() => { expect(state().draft.rollQueue[0]?.heldForRetry).toBe(true); });
    const held = state().draft.rollQueue[0];
    if (!held) throw new Error('Missing refused press');
    expect(h.requests[0]?.prompt).toBe(held.text);
    expect(held.submission?.prepared).toBe(true);
    expect(loadRollQueue()[0]).toEqual(held);
    expect(h.shown().sentence.text).toBe(next);
    refused = false;
    act(() => { h.result.current.resumeQueue(); h.press(); });
    await waitFor(() => { expect(h.requests).toHaveLength(2); });
    expect(h.requests[1]?.idempotencyKey).not.toBe(held.id);
    expect(state().draft.rollQueue).toEqual([held]);
    state().stashRoll({ id: 'later', text: 'Do not send', source: 'sweep', resolved: true, seed: 1, awaitingPress: true });
    act(() => { h.result.current.resumeQueue(undefined, held.id); });
    await waitFor(() => { expect(h.requests).toHaveLength(3); });
    expect(h.requests[2]).toEqual(h.requests[0]);
    expect(fills).toHaveLength(blank ? 2 : 0);
    expect(state().draft.rollQueue.map(roll => roll.id)).toEqual(['later']);
  });
}

test('a failed writer keeps the frozen words without replacing later edits', async () => {
  const h = mount();
  const writer = globalThis.fetch;
  globalThis.fetch = Object.assign(() => Promise.reject(new Error('Writer offline')), writer);
  const first = h.shown().sentence.text;
  act(() => { h.press(true); state().setDraft({ prompt: 'Later edits' }); });
  await waitFor(() => { expect(state().draft.rollQueue[0]?.heldForRetry).toBe(true); });
  expect(h.requests).toEqual([]);
  expect(state().draft.prompt).toBe('Later edits');
  const held = state().draft.rollQueue[0];
  expect(held?.text).toBe(first);
  globalThis.fetch = writer;
  act(() => { h.result.current.resumeQueue(undefined, held?.id); });
  await waitFor(() => { expect(h.requests).toHaveLength(1); });
  expect(h.requests[0]?.prompt).toBe('Paint ' + first);
});

for (const i2v of [false, true]) {
  test('a pictured H3 ' + (i2v ? 'animation' : 'video') + ' reuses the script until the words change', async () => {
    const script = 'Slow pan, then pause.';
    const video: Model = { ...model, outputsVideo: true, supportsI2V: i2v, promptFormat: 'h3-motion' };
    const h = mount(script, { model: video });
    const target = { model: video, ratio: '1:1' as const, duration: undefined };
    state().setDraft({ modelId: video.id, forkModelId: video.id, forkMotionScript: script,
      ...(i2v ? { motionPrompt: script, i2vSourceUploadId: 'source' } : {}) });
    const press = () => { h.result.current.submitSentence(h.shown(), false, target); };
    act(press);
    await waitFor(() => { expect(h.requests).toHaveLength(1); });
    expect(h.requests[0]?.prompt).toBe(script);
    if (i2v) expect(h.requests[0]?.motionPrompt).toBe(script);
    expect(rewrites).toEqual([]);
    const edit = script + ' Hold.';
    if (i2v) state().setDraft({ motionPrompt: edit });
    else state().setDraft({ prompt: edit });
    act(() => {
      const shown = h.shown();
      h.result.current.submitSentence(i2v ? shown : { ...shown, body: edit, sentence: resolveSentence(edit, undefined, shown.roll) }, false, target);
    });
    await waitFor(() => { expect(h.requests).toHaveLength(2); });
    expect(rewrites).toEqual([edit]);
    expect(h.requests[1]?.prompt).toBe('Paint ' + edit);
    if (i2v) state().setDraft({ motionPrompt: script });
    else state().setDraft({ prompt: script });
    act(press);
    await waitFor(() => { expect(h.requests).toHaveLength(3); });
    expect(h.requests[2]?.prompt).toBe(script);
    expect(rewrites).toEqual([edit]);
  });
}

test('Retry after a second refusal targets only that row and leaves stopped work alone', async () => {
  let failures = 2;
  const h = mount(normal, { post: () => failures-- > 0 ? Promise.reject(new ApiError(400, 'Refused')) : Promise.resolve() });
  act(() => { h.press(); });
  await waitFor(() => { expect(state().draft.rollQueue[0]?.heldForRetry).toBe(true); });
  const held = state().draft.rollQueue[0];
  if (!held) throw new Error('Missing refusal');
  const { heldForRetry: _held, ...ready } = held;
  const stopped = { ...ready, id: 'paused', text: 'Not requested' };
  state().stashRoll(stopped);
  act(() => { h.result.current.resumeQueue(undefined, held.id); });
  await waitFor(() => { expect(h.actions.at(-1)?.label).toBe('Retry'); });
  expect(h.requests.map(r => r.idempotencyKey)).toEqual([held.id, held.id]);
  act(() => { h.actions.at(-1)?.onClick(); });
  await waitFor(() => { expect(h.requests).toHaveLength(3); });
  expect(h.requests[2]).toEqual(h.requests[0]);
  expect(state().draft.rollQueue).toEqual([stopped]);
});

test('Generate during a retry stream authorizes the displayed sweep and the new sentence', async () => {
  const stream = Promise.withResolvers<undefined>();
  let n = 0;
  const h = mount(normal, { post: (_req, accept) => {
    n++;
    if (n === 1) return Promise.reject(new ApiError(400, 'Refused'));
    if (n === 2) {
      accept();
      return stream.promise;
    }
    return Promise.resolve();
  } });
  try {
    act(() => { h.press(); });
    await waitFor(() => { expect(state().draft.rollQueue[0]?.heldForRetry).toBe(true); });
    const id = state().draft.rollQueue[0]?.id;
    const sweep = ['Snow', 'Rain', 'Sun'];
    for (const text of sweep) state().stashRoll({ text, id: text, source: 'sweep', seed: 1, awaitingPress: true, resolved: true });
    act(() => { h.result.current.resumeQueue(undefined, id); });
    await waitFor(() => { expect(h.requests).toHaveLength(2); });
    expect(state().draining).toBe(true);
    expect(state().draft.rollQueue.map(r => r.text)).toEqual(sweep);
    const next = h.shown().sentence.text;
    act(() => { h.press(); });
    await waitFor(() => { expect(h.requests.slice(2).map(r => r.prompt)).toEqual([...sweep, next]); });
    expect(state().draft.rollQueue).toHaveLength(0);
  } finally { stream.resolve(undefined); }
  await waitFor(() => { expect(state().draining).toBe(false); });
});

test('reload keeps the exact frozen cloud presses during preparation and after the writer answers', async () => {
  const response = Promise.withResolvers<undefined>();
  const h = mount(normal + ' at {{ai-fill: time}}', { post: () => response.promise });
  const seen: string[] = [];
  try {
    act(() => { seen.push(h.press(), h.press()); });
    const pending = loadRollQueue();
    expect(pending.map(r => r.text)).toEqual(seen);
    await waitFor(() => { expect(h.requests).toHaveLength(1); });
    const later = seen[1]?.replace('{{ai-fill: time}}', 'sunset');
    if (!later) throw new Error('Expected the second displayed variation');
    await waitFor(() => { expect(loadRollQueue().map(r => r.text)).toEqual([later]); });
    expect(loadRollQueue()[0]).toMatchObject({ resolved: true, id: pending[1]?.id });
    response.resolve(undefined);
    await waitFor(() => { expect(h.requests).toHaveLength(2); });
    expect(h.requests.map(r => r.idempotencyKey)).toEqual(pending.map(r => r.id));
    await waitFor(() => { expect(loadRollQueue()).toHaveLength(0); });
  } finally { response.resolve(undefined); }
});

for (const mode of ['Generate', 'Enhance', 'replay', 'timeout'] as const) {
  test('a recovery toast retries the joined ' + mode + ' request after the first retry succeeded', async () => {
    const stream = Promise.withResolvers<undefined>();
    let n = 0;
    const h = mount(normal, { post: (_req, accept) => {
      n++;
      if (n === 1) return Promise.reject(new ApiError(400, 'Refused'));
      if (n === 2) { accept(); return stream.promise; }
      if (n === 3) return Promise.reject(mode === 'timeout' ? new DOMException('lost', 'TimeoutError') : new ApiError(400, 'Refused'));
      return Promise.resolve();
    } });
    try {
      act(() => { h.press(); });
      await waitFor(() => { expect(state().draft.rollQueue[0]?.heldForRetry).toBe(true); });
      const held = state().draft.rollQueue[0];
      if (!held) throw new Error('Missing refusal');
      act(() => { h.result.current.resumeQueue(undefined, held.id); });
      await waitFor(() => { expect(h.requests).toHaveLength(2); });
      act(() => {
        if (mode === 'replay') h.result.current.submitPrepared({ prompt: 'Replayed image', modelId: 'sun', count: 1, ratio: '1:1', seed: 33 });
        else h.press(mode === 'Enhance');
      });
      await waitFor(() => { expect(h.requests).toHaveLength(3); });
      stream.resolve(undefined);
      await waitFor(() => { expect(state().draining).toBe(false); });
      expect(h.actions.at(-1)?.label).toBe(mode === 'timeout' ? 'Resume queue' : 'Retry');
      expect(state().draft.rollQueue[0]?.id).toBe(h.requests[2]?.idempotencyKey);
      expect(h.requests[2]?.idempotencyKey).not.toBe(held.id);
      if (mode !== 'timeout') {
        const { heldForRetry: _held, ...ready } = held;
        state().stashRoll({ ...ready, id: 'later', text: 'Not part of this failure' });
      }
      act(() => { h.actions.at(-1)?.onClick(); });
      await waitFor(() => { expect(h.requests).toHaveLength(4); });
      expect(h.requests[3]).toEqual(h.requests[2]);
      expect(state().draft.rollQueue.map(r => r.id)).toEqual(mode === 'timeout' ? [] : ['later']);
    } finally { stream.resolve(undefined); }
  });
}

test('a waiting Generate keeps its sweep when Try again starts first', async () => {
  const receipt = Promise.withResolvers<undefined>();
  let n = 0;
  const h = mount(normal, { post: () => {
    n++;
    if (n === 1) return Promise.reject(new ApiError(400, 'Refused'));
    return n === 2 ? receipt.promise : Promise.resolve();
  } });
  try {
    act(() => { h.press(); });
    await waitFor(() => { expect(state().draft.rollQueue[0]?.heldForRetry).toBe(true); });
    const id = state().draft.rollQueue[0]?.id;
    act(() => { h.press(); });
    await waitFor(() => { expect(h.requests).toHaveLength(2); });
    const sweep = ['Snow', 'Rain', 'Sun'];
    for (const text of sweep) state().stashRoll({ text, id: text, source: 'sweep', seed: 1, awaitingPress: true, resolved: true });
    const next = h.shown().sentence.text;
    act(() => { h.press(); h.result.current.resumeQueue(undefined, id); });
    receipt.resolve(undefined);
    await waitFor(() => { expect(h.requests).toHaveLength(7); });
    expect(h.requests[2]).toEqual(h.requests[0]);
    expect(h.requests.slice(3).map(r => r.prompt)).toEqual([...sweep, next]);
    expect(state().draft.rollQueue).toHaveLength(0);
  } finally { receipt.resolve(undefined); }
});

test('two different held rows can retry before either stream finishes', async () => {
  const stream = Promise.withResolvers<undefined>();
  let n = 0;
  const h = mount(normal, { post: (_req, accept) => {
    if (++n <= 2) return Promise.reject(new ApiError(400, 'Refused'));
    accept();
    return stream.promise;
  } });
  try {
    act(() => { h.press(); });
    await waitFor(() => { expect(state().draft.rollQueue).toHaveLength(1); });
    act(() => { h.press(); });
    await waitFor(() => { expect(state().draft.rollQueue).toHaveLength(2); });
    const ids = state().draft.rollQueue.map(r => r.id);
    act(() => { h.result.current.resumeQueue(undefined, ids[1]); });
    await waitFor(() => { expect(h.requests).toHaveLength(3); });
    act(() => { h.result.current.resumeQueue(undefined, ids[0]); });
    await waitFor(() => { expect(h.requests).toHaveLength(4); });
    expect(h.requests.slice(2).map(r => r.idempotencyKey)).toEqual(ids.reverse());
    expect(state().draft.rollQueue).toHaveLength(0);
  } finally { stream.resolve(undefined); }
});

test('one Retry covers both the refused row and a joined failure, once each', async () => {
  const refusal = Promise.withResolvers<undefined>();
  let n = 0;
  const h = mount(normal, { post: () => {
    n++;
    if (n === 2) return refusal.promise;
    if (n <= 3) return Promise.reject(new ApiError(400, 'Refused'));
    return Promise.resolve();
  } });
  try {
    act(() => { h.press(); });
    await waitFor(() => { expect(state().draft.rollQueue[0]?.heldForRetry).toBe(true); });
    const id = state().draft.rollQueue[0]?.id;
    act(() => { h.result.current.resumeQueue(undefined, id); });
    await waitFor(() => { expect(h.requests).toHaveLength(2); });
    act(() => { h.press(); });
    refusal.reject(new ApiError(400, 'Refused'));
    await waitFor(() => { expect(h.actions.at(-1)?.label).toBe('Retry'); });
    expect(h.toasts.some(message => message.includes("Couldn't start 2 prompts"))).toBe(true);
    act(() => { h.actions.at(-1)?.onClick(); });
    await waitFor(() => { expect(h.requests).toHaveLength(5); });
    expect(h.requests.slice(3)).toEqual(h.requests.slice(1, 3));
    expect(state().draft.rollQueue).toHaveLength(0);
  } finally { refusal.resolve(undefined); }
});

test('Retry takes over a capacity-held replay without waking stopped work', async () => {
  const h = mount(normal, { post: () => {
    if (h.requests.length <= 2) return Promise.reject(new ApiError(400, 'Refused'));
    if (h.requests.length === 3) return Promise.reject(new ApiError(429, 'Busy', { code: 'QUEUE_FULL', retry_after_seconds: 30 }));
    return Promise.resolve();
  } });
  act(() => { h.press(); });
  await waitFor(() => { expect(state().draft.rollQueue[0]?.heldForRetry).toBe(true); });
  const held = state().draft.rollQueue[0];
  if (!held) throw new Error('Missing refusal');
  const { heldForRetry: _held, ...ready } = held;
  const stopped = { ...ready, id: 'paused', text: 'Not requested' };
  state().stashRoll(stopped);
  act(() => { h.result.current.resumeQueue(undefined, held.id); });
  await waitFor(() => { expect(h.actions.at(-1)?.label).toBe('Retry'); });
  const retry = h.actions.at(-1);
  act(() => { h.result.current.submitPrepared({ prompt: 'Replayed image', modelId: 'sun', count: 1, ratio: '1:1', seed: 33 }); });
  await waitFor(() => { expect(h.result.current.retryingPrepared).toBe(true); });
  act(() => { retry?.onClick(); });
  await waitFor(() => { expect(h.requests).toHaveLength(5); });
  const [failed, , replay] = h.requests;
  if (!failed || !replay) throw new Error('Missing original requests');
  expect(h.requests.slice(3)).toContainEqual(replay);
  expect(h.requests.slice(3)).toContainEqual(failed);
  expect(state().draft.rollQueue).toEqual([stopped]);
});

test('clicking the capacity toast resumes only the saved roll, never the active prompt', async () => {
  const now = Date.now;
  const h = mount(normal, { post: () => {
    if (h.requests.length > 1) return Promise.resolve();
    Date.now = () => now() + 8 * 60_000 + 1;
    return Promise.reject(new ApiError(429, 'Busy', { code: 'QUEUE_FULL', retry_after_seconds: 30 }));
  } });
  try {
    act(() => {
      state().stashRoll({ id: 'keep', text: 'Queued picture', source: 'sweep', resolved: true, seed: 1 });
      h.result.current.resumeQueue();
    });
    await waitFor(() => { expect(h.actions.at(-1)?.label).toBe('Resume'); });
  } finally { Date.now = now; }
  const action = h.actions.at(-1);
  if (!action) throw new Error('Missing Resume');
  act(() => { state().addToast('Still at capacity', 'soft', 30_000, action); });
  const toast = render(createElement(Toast));
  fireEvent.click(toast.getByRole('button', { name: 'Resume' }));
  await waitFor(() => { expect(h.requests).toHaveLength(2); });
  expect(h.requests.map(r => [r.idempotencyKey, r.prompt])).toEqual([['keep', 'Queued picture'], ['keep', 'Queued picture']]);
  expect(state().draft.rollQueue).toHaveLength(0);
  expect(state().draft.prompt).toBe(normal);
});

for (const enhance of [false, true]) {
  test('the accepted press binds its own destination through ' + (enhance ? 'Enhance' : 'a fill'), async () => {
    const selection = { destination: 'night' };
    const h = mount(normal + ' at {{ai-fill: time}}', selection);
    act(() => { h.press(enhance); });
    selection.destination = 'day';
    h.rerender();
    act(() => { h.press(enhance); });
    await waitFor(() => { expect(h.requests).toHaveLength(2); });
    expect(h.requests.map(req => req.collectionId)).toEqual(['night', 'day']);
  });
}

test('Stop and reload keep the bound collection even when resumed elsewhere', async () => {
  const h = mount(normal, {
    destination: 'night', model: { ...model, pool: 'local' },
    post: () => Promise.reject(new ApiError(429, 'queue full', { code: 'QUEUE_FULL', retry_after_seconds: 30 })),
  });
  act(() => { h.press(); });
  await waitFor(() => { expect(state().draft.rollQueue).toHaveLength(1); });
  act(() => { h.result.current.stopDraining(); });
  h.unmount();
  const saved = loadRollQueue();
  expect(saved[0]?.submission?.request.collectionId).toBe('night');
  useAtelierStore.setState(initialAtelierState, true);
  const resumed = mount('', { destination: 'day', model: { ...model, pool: 'local' } });
  state().setDraft({ rollQueue: saved });
  act(() => { resumed.result.current.resumeQueue(); });
  await waitFor(() => { expect(resumed.requests).toHaveLength(1); });
  expect(resumed.requests[0]).toEqual(h.requests[0]);
  expect(resumed.requests[0]?.collectionId).toBe('night');
});
