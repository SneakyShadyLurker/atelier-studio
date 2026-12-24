import { MAX_PROMPT_CHARS, type Model, type PromptLibraryResponse, type PromptTemplate, type TagDimension, type VariableList } from '@atelier/shared';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, expect, test } from 'bun:test';
import { textModelKeys } from '../../api/textModels';
import { resetWarmTextModelForTests } from '../../api/warmTextModel';
import { PromptDraftStore } from '../../components/PromptManager/draftStore';
import { APP_VIEW_PROMPTS, useAtelierStore } from '../../store/atelier';
import { TemplateRoll } from './TemplateRoll';

const originalFetch = globalThis.fetch;
const initial = useAtelierStore.getState();
const button = (name: string | RegExp) => screen.getByRole('button', { name });
const queue = () => useAtelierStore.getState().draft.rollQueue;
const template: PromptTemplate = {
  id: 'template', name: 'Woven cloth', body: '{{var::cloth}} beneath {{var::light}}', sortOrder: 0, createdAt: 1, updatedAt: 1,
};
const list = (name: string, count: number): VariableList => ({
  id: 'list-' + name, name, createdAt: 1, updatedAt: 1, sortOrder: 0,
  options: Array.from({ length: count }, (_, i) => ({
    id: name + '-' + String(i), listId: 'list-' + name, value: name + ' ' + String(i), tagIds: [], sortOrder: i, weight: 1,
  })),
});

const dims: readonly TagDimension[] = [{
  id: 'd-epoch',
  name: 'epoch',
  tags: [
    { id: 'tag-anc', dimensionId: 'd-epoch', label: 'ancient', sortOrder: 0 },
    { id: 'tag-fut', dimensionId: 'd-epoch', label: 'future', sortOrder: 1 },
  ],
}];

const era: VariableList = {
  id: 'list-era',
  name: 'era',
  sortOrder: 0,
  createdAt: 1,
  updatedAt: 1,
  options: [
    { id: 'era-ancient', listId: 'list-era', value: 'ancient era', tagIds: ['tag-anc'], sortOrder: 0, weight: 1 },
    { id: 'era-cyber', listId: 'list-era', value: 'cyber era', tagIds: ['tag-fut'], sortOrder: 1, weight: 1 },
    { id: 'era-manual', listId: 'list-era', value: 'victorian era', tagIds: [], sortOrder: 2, weight: 0 },
  ],
};

const wardrobe: VariableList = {
  id: 'list-wardrobe',
  name: 'wardrobe',
  sortOrder: 1,
  createdAt: 1,
  updatedAt: 1,
  options: [
    { id: 'ward-chiton', listId: 'list-wardrobe', value: 'chiton', tagIds: ['tag-anc'], sortOrder: 0, weight: 1 },
    { id: 'ward-techwear', listId: 'list-wardrobe', value: 'techwear', tagIds: ['tag-fut'], sortOrder: 1, weight: 1 },
    { id: 'ward-plain', listId: 'list-wardrobe', value: 'plain linen', tagIds: [], sortOrder: 2, weight: 1 },
  ],
};

function mount({
  body = template.body, missing = false, locked = false, reply = asyncReply,
  variableLists = [list('cloth', 2), list('light', 9)], dimensions = [],
  pins = {}, model,
}: {
  model?: Model;
  body?: string;
  missing?: boolean;
  locked?: boolean;
  reply?: () => Promise<Response>;
  variableLists?: readonly VariableList[];
  dimensions?: readonly TagDimension[];
  pins?: Record<string, string>;
} = {}) {
  const store = new PromptDraftStore();
  const client = new QueryClient({ defaultOptions: { queries: { retry: false, staleTime: Infinity } } });
  const selected = { ...template, body };
  const library: PromptLibraryResponse = {
    templates: [selected], variableLists, dimensions,
  };
  useAtelierStore.setState({ view: APP_VIEW_PROMPTS, promptManagerTab: 'templates', draft: { ...initial.draft, prompt: '', rollQueue: [] } });
  store.setRoll(selected.id, { templateId: selected.id, seed: 138, pins, lockSeed: locked, sweepKey: null });
  const warm: string[] = [];
  const writes: string[] = [];
  globalThis.fetch = Object.assign((...args: Parameters<typeof fetch>) => {
    const [input, init] = args;
    const url = input instanceof Request ? input.url : String(input);
    if (url.endsWith('/text-models/warm')) warm.push(typeof init?.body === 'string' ? init.body : '');
    if (url.includes('/prompts/ai-fill')) {
      writes.push(typeof init?.body === 'string' ? init.body : '');
      return reply();
    }
    return Promise.resolve(Response.json({}));
  }, originalFetch);
  client.setQueryData(textModelKeys.all(), { models: missing ? [] : [{ id: 'writer' }], tasks: [], defaults: { byTask: {} }, writers: {} });
  render(<QueryClientProvider client={client}>
    <TemplateRoll library={library} template={selected} store={store} modelId={model?.id ?? 'studio-image'}
      target={model ? { model } : undefined} saved={false} onSaved={() => undefined} />
  </QueryClientProvider>);
  return { store, draft: () => store.getRoll(selected.id), warm, writes };
}

function asyncReply() {
  const payload = JSON.stringify({ prompt: 'The indigo sail', fills: ['indigo'] });
  return Promise.resolve(new Response('event: result\ndata: ' + payload + '\n\n', { headers: { 'Content-Type': 'text/event-stream' } }));
}

afterEach(() => {
  cleanup();
  globalThis.fetch = originalFetch;
  resetWarmTextModelForTests();
  useAtelierStore.setState(initial, true);
});

test('Use prompt after the selected template disappears uses the visible fallback', () => {
  const { store } = mount();
  act(() => { store.setSelection({ ...store.getSelection(), templateId: 'deleted' }); });
  fireEvent.click(button('Use prompt'));
  expect(useAtelierStore.getState().draft.prompt).toBe(template.body);
});

test('Use prompt keeps image preferences when the host has a temporary fallback', () => {
  mount({ model: { id: 'temporary', defaultRatio: '1:1', defaultCount: 1 } as Model });
  const settings = { modelId: 'offline', ratio: '4:5', count: 2 } as const;
  act(() => { useAtelierStore.getState().setDraft(settings); });
  fireEvent.click(button('Use prompt'));
  const { draft } = useAtelierStore.getState();
  expect(draft).toMatchObject({ ...settings, prompt: template.body });
  expect(draft.forkModelId).toBeUndefined();
});

test('locking after another roll binds the displayed seed to the desk', () => {
  const { draft } = mount();
  fireEvent.click(button('Lock seed'));
  fireEvent.click(button('Lock seed'));
  fireEvent.click(button('Roll again'));
  const next = draft()?.seed;
  if (next === undefined) throw new Error('Expected the next roll');
  expect(next).not.toBe(138);
  fireEvent.click(button('Lock seed'));
  fireEvent.click(button('Use prompt'));
  expect(useAtelierStore.getState().draft.imageSeed).toEqual({ value: next, locked: true });
});

test('Undo restores an authored layout after replacing a desk prompt', () => {
  mount();
  const { setDraft } = useAtelierStore.getState();
  const modelId = 'studio-image';
  const prompt = 'Front and back';
  act(() => { setDraft({ prompt, modelId, ratio: '4:5', moss: {
    prompt, modelId, ratio: '4:5',
    options: { mode: 'diptych', plan: {
      version: 1, canvas: 'multi_panel', summary: prompt,
      subjects: [{ id: 'A', description: 'Violinist' }],
      items: [
        { label: 'character', subjectId: 'A', caption: 'Front', bbox: [25, 30, 425, 970] },
        { label: 'character', subjectId: 'A', caption: 'Rear', bbox: [525, 30, 975, 970] },
      ],
    } },
  } }); });
  const before = useAtelierStore.getState().draft;
  fireEvent.click(button('Use prompt'));
  fireEvent.click(button('Replace'));
  const applied = useAtelierStore.getState();
  expect(applied.draft.moss?.options.plan).toBeUndefined();
  act(() => { applied.toasts.at(-1)?.action?.onClick(); });
  expect(useAtelierStore.getState().draft.moss).toEqual(before.moss);
});

test('a later desk edit wins over Undo of a library handoff', () => {
  mount();
  fireEvent.click(button('Use prompt'));
  const applied = useAtelierStore.getState();
  const undo = applied.toasts.at(-1)?.action;
  expect(undo?.label).toBe('Undo');
  act(() => {
    applied.setDraft({ ratio: '16:9' });
    undo?.onClick();
  });
  const current = useAtelierStore.getState().draft;
  expect(current.prompt).toBe(template.body);
  expect(current.ratio).toBe('16:9');
});

test('two quick presses stash two live seeds and two quick lock presses cancel each other', () => {
  const { draft } = mount();
  const stash = button('Stash and roll');
  act(() => { fireEvent.click(stash); fireEvent.click(stash); });
  expect(queue()).toHaveLength(2);
  expect(queue()[0]?.seed).toBe(138);
  expect(queue()[1]?.seed).not.toBe(138);
  expect(queue()[0]?.provenance?.templateId).toBe('template');
  const lock = button('Lock seed');
  act(() => { fireEvent.click(lock); fireEvent.click(lock); });
  expect(draft()?.lockSeed).toBe(false);
  fireEvent.click(lock);
  expect(button('Stash and roll').hasAttribute('disabled')).toBe(true);
});

test('a change from two to nine options in the same commit asks about nine before queueing', () => {
  mount({ locked: true });
  fireEvent.click(button('Sweep cloth'));
  const small = button('Queue 2 prompts');
  const large = button('Sweep light');
  const changes = new MutationObserver(() => undefined);
  changes.observe(document.body, { childList: true, subtree: true, characterData: true, characterDataOldValue: true });
  act(() => { fireEvent.click(large); fireEvent.click(small); });
  const records = changes.takeRecords();
  changes.disconnect();
  expect(records.some(record => record.oldValue?.includes('Queue 2 prompts?'))).toBe(false);
  expect(queue()).toHaveLength(0);
  expect(screen.getByText('Queue 9 prompts?')).toBeTruthy();
  fireEvent.click(button('Queue 9'));
  expect(queue()).toHaveLength(9);
  expect(new Set(queue().map(item => item.text)).size).toBe(9);
  expect(queue().every(item => item.provenance?.templateId === template.id)).toBe(true);
});

test('without AI instructions Simulate respects the seed lock and never requests a writer', () => {
  const { draft, writes } = mount({ missing: true });
  fireEvent.click(button('Simulate'));
  const after = draft()?.seed;
  expect(after).not.toBe(138);
  fireEvent.click(button('Lock seed'));
  fireEvent.click(button('Simulate'));
  expect(draft()?.seed).toBe(after);
  expect(writes).toEqual([]);
  expect(screen.queryByRole('dialog')).toBeNull();
  expect(button('Copy')).toBeTruthy();
  expect(useAtelierStore.getState().draft.prompt).toBe('');
});

for (const code of ['ctrlKey', 'metaKey']) {
  test(code + '+A selects only the sentence, excluding the actions and status', () => {
    mount();
    const p = screen.getByLabelText('Resolved prompt preview');
    expect(fireEvent.keyDown(p, { key: 'a', [code]: true })).toBe(false);
    expect(window.getSelection()?.toString()).toBe(p.textContent);
    expect(fireEvent.keyDown(p, { key: 'a' })).toBe(true);
    const getSelection = window.getSelection.bind(window);
    try {
      window.getSelection = () => null;
      expect(fireEvent.keyDown(p, { key: 'A', [code]: true })).toBe(false);
    } finally { window.getSelection = getSelection; }
  });
}

const instruction = 'The {{ai-fill: a color}} sail';
test('a locked simulation is billed once, copies the final text only and hands the original instructions to the desk', async () => {
  const { warm, writes } = mount({ body: instruction, locked: true });
  expect(warm).toHaveLength(1);
  expect(JSON.parse(warm[0] ?? '{}')).toEqual({ modelId: 'studio-image', intent: 'ai-fill' });
  expect(writes).toHaveLength(0);
  expect(screen.queryByRole('button', { name: 'Copy' })).toBeNull();
  fireEvent.click(button('Simulate'));
  expect((await screen.findByLabelText('Simulated prompt preview')).textContent).toBe('The indigo sail');
  fireEvent.click(button('Simulate'));
  expect(writes).toHaveLength(1);
  const old = Object.getOwnPropertyDescriptor(navigator, 'clipboard');
  const copies: string[] = [];
  Object.defineProperty(navigator, 'clipboard', { configurable: true, value: {
    writeText: (text: string) => { copies.push(text); return Promise.resolve(); },
  } });
  try {
    fireEvent.click(button('Copy'));
    await waitFor(() => { expect(copies).toEqual(['The indigo sail']); });
  } finally {
    if (old) Object.defineProperty(navigator, 'clipboard', old);
    else Reflect.deleteProperty(navigator, 'clipboard');
  }
  fireEvent.click(button('Use prompt'));
  const { draft } = useAtelierStore.getState();
  expect(draft.prompt).toBe(instruction);
  expect(draft.roll).toMatchObject({ templateId: 'template', seed: 138 });
  expect(queue()).toEqual([]);
});

test('a missing writer explains the action, keeps the instructions and leaves Use and Stash available', async () => {
  const { writes } = mount({ body: instruction, missing: true });
  expect(screen.getByText(/AI fills need a text model/)).toBeTruthy();
  for (const label of ['Stash and roll', 'Use prompt', 'Simulate']) expect(button(label).hasAttribute('disabled')).toBe(false);
  fireEvent.click(button('Simulate'));
  expect(await screen.findByRole('dialog', { name: 'Simulate needs a text model.' })).toBeTruthy();
  expect(writes).toEqual([]);
});

test('stashing while the writer works freezes that roll and ignores the stale reply', async () => {
  const { promise, resolve } = Promise.withResolvers<Response>();
  const { draft, writes } = mount({ body: instruction, reply: () => promise });
  fireEvent.click(button('Simulate'));
  const seed = draft()?.seed;
  await waitFor(() => { expect(writes).toHaveLength(1); });
  expect(button('Roll again').hasAttribute('disabled')).toBe(true);
  fireEvent.click(button('Stash and roll'));
  expect(queue()[0]?.seed).toBe(seed);
  expect(queue()[0]?.resolved).toMatchObject({ instructions: ['a color'] });
  expect(draft()?.seed).not.toBe(seed);
  await act(async () => { resolve(await asyncReply()); });
  expect(screen.queryByText('The indigo sail')).toBeNull();
  expect(screen.getByLabelText('Prompt preview')).toBeTruthy();
});

test('manual-only choices stay marked, searchable and selectable', () => {
  const { draft } = mount({ body: '{{var::era}}', variableLists: [era], dimensions: dims });
  fireEvent.click(button(/^era, /));
  const manual = button(/victorian era manual only/i);
  expect(manual.hasAttribute('disabled')).toBe(false);
  const filter = screen.getByLabelText('Filter era values');
  fireEvent.change(filter, { target: { value: 'victorian' } });
  expect(screen.queryByRole('button', { name: 'ancient era' })).toBeNull();
  fireEvent.click(manual);
  expect(draft()?.pins['era#0']).toBe('era-manual');
  expect(screen.getByLabelText('Resolved prompt preview').textContent).toBe('victorian era');
});

test('pinning a value explains incompatible options and Use prompt preserves the exact occurrence', () => {
  const body = '{{var::era}} portrait in {{var::wardrobe}}';
  mount({ body, variableLists: [era, wardrobe], dimensions: dims });
  fireEvent.click(button(/^era, /));
  fireEvent.click(button('ancient era'));
  fireEvent.click(button(/^wardrobe, /));
  const blocked = button(/techwear/i);
  expect(blocked.getAttribute('aria-disabled')).toBe('true');
  expect(blocked.hasAttribute('disabled')).toBe(true);
  expect(blocked.textContent).toContain('excluded by era = ancient era');
  fireEvent.click(button('Close'));
  fireEvent.click(button('Roll again'));
  expect(screen.getByLabelText('Resolved prompt preview').textContent).toStartWith('ancient era portrait in ');
  fireEvent.click(button('Use prompt'));
  const { draft } = useAtelierStore.getState();
  expect(draft.prompt).toBe(body);
  expect(draft.roll?.locks).toEqual([{ listName: 'era', subject: null, index: 0, optionId: 'era-ancient' }]);
  expect(draft.roll?.templateId).toBe(template.id);
});

test('a repeated word keeps independent locks and a distinct choice menu for each occurrence', () => {
  const { draft } = mount({ body: '{{var::era}} and {{var::era}}', variableLists: [era], dimensions: dims });
  fireEvent.click(button(/^era 1 of 2, /));
  fireEvent.click(button('ancient era'));
  expect(draft()?.pins).toEqual({ 'era#0': 'era-ancient' });
  expect(button('Lock era 2 of 2').getAttribute('aria-pressed')).toBe('false');
  fireEvent.click(button('Lock era 2 of 2'));
  expect(draft()?.pins['era#1']).toBeDefined();
  fireEvent.click(button('Lock era 1 of 2'));
  expect(draft()?.pins['era#0']).toBeUndefined();
  expect(draft()?.pins['era#1']).toBeDefined();
});

test('reserved list names and old bare locks keep their own values and can be unlocked', () => {
  const { draft } = mount({ body: '{{var::__proto__}}', variableLists: [list('__proto__', 2)], pins: { ['__proto__']: '__proto__-1' } });
  expect(button(/^__proto__, /).textContent).toContain('__proto__ 1');
  fireEvent.click(button('Lock __proto__'));
  expect(Object.entries(draft()?.pins ?? {})).toEqual([]);
  fireEvent.click(button(/^__proto__, /));
  fireEvent.click(button('__proto__ 0'));
  expect(Object.entries(draft()?.pins ?? {})).toEqual([['__proto__#0', '__proto__-0']]);
});

test('a long instruction counts only its static skeleton, a long literal blocks all outgoing text', () => {
  const long = 'a'.repeat(MAX_PROMPT_CHARS + 1);
  mount({ body: 'a {{ai-fill: ' + long + '}} dress' });
  expect(screen.getByText('8 of ' + String(MAX_PROMPT_CHARS) + ' characters, before AI fills. AI fills expand at Generate.')).toBeTruthy();
  expect(button('Use prompt').hasAttribute('disabled')).toBe(false);
  cleanup();
  mount({ body: long });
  expect(screen.getByRole('alert').textContent).toContain('Shorten');
  for (const name of ['Stash and roll', 'Use prompt', 'Simulate', 'Copy']) expect(button(name).hasAttribute('disabled')).toBe(true);
  expect(queue()).toHaveLength(0);
});

for (const failed of [false, true]) {
  test('simulation keeps the instruction and reports ' + (failed ? 'the specific failure' : 'an empty answer'), async () => {
    const event = failed ? 'error' : 'result';
    const payload = JSON.stringify(failed ? { code: 'provider-error', message: 'Writer unavailable' } : { prompt: '', fills: [''] });
    mount({ body: instruction, reply: () => Promise.resolve(new Response(
      'event: ' + event + '\ndata: ' + payload + '\n\n', { headers: { 'Content-Type': 'text/event-stream' } },
    )) });
    fireEvent.click(button('Simulate'));
    await waitFor(() => {
      expect(useAtelierStore.getState().toasts.at(-1)?.text).toContain(failed ? 'Writer unavailable' : 'empty prompt');
    });
    expect(screen.getByLabelText('Prompt preview').textContent).toBe('The a color sail');
    expect(button('Simulate').hasAttribute('disabled')).toBe(false);
  });
}

test('removing an inherited lock keeps every other occurrence locked', () => {
  const { draft } = mount({ body: '{{var::era}} and {{var::era}}', variableLists: [era], pins: { era: 'era-ancient' } });
  expect(screen.queryByText(/No longer available/)).toBeNull();
  expect(button('Lock era 1 of 2').getAttribute('aria-pressed')).toBe('true');
  fireEvent.click(button('Lock era 1 of 2'));
  expect(draft()?.pins).toEqual({ 'era#1': 'era-ancient' });
  expect(button('Lock era 2 of 2').getAttribute('aria-pressed')).toBe('true');
});

test('Roll again writes each blank from its original instruction and keeps the editor separate', async () => {
  const { draft, writes } = mount({ body: instruction });
  expect(writes).toEqual([]);
  fireEvent.click(button('Roll again'));
  expect((await screen.findByLabelText('Simulated prompt preview')).textContent).toBe('The indigo sail');
  expect(draft()?.seed).not.toBe(138);
  expect(writes).toHaveLength(1);
  expect(writes[0]).toContain('a color');
  expect(button('Copy')).toBeTruthy();
  expect(queue()).toEqual([]);
  expect(useAtelierStore.getState().draft.prompt).toBe('');
});

test('each unlocked Simulate sends a fresh roll and hides the old text until its own reply', async () => {
  const { promise, resolve } = Promise.withResolvers<Response>();
  let first = true;
  const { draft, writes } = mount({
    body: instruction, reply: () => {
      if (!first) return promise;
      first = false;
      return asyncReply();
    },
  });
  fireEvent.click(button('Simulate'));
  expect((await screen.findByLabelText('Simulated prompt preview')).textContent).toBe('The indigo sail');
  const seed = draft()?.seed;
  fireEvent.click(button('Simulate'));
  await waitFor(() => { expect(writes).toHaveLength(2); });
  expect(draft()?.seed).not.toBe(seed);
  expect(screen.queryByText('The indigo sail')).toBeNull();
  expect(screen.getByLabelText('Prompt preview').textContent).toBe('The a color sail');
  expect(screen.queryByRole('button', { name: 'Copy' })).toBeNull();
  expect(screen.getByText(/Writing 1 blank/)).toBeTruthy();
  expect(writes[1]).toContain('a color');
  expect(writes[1]).not.toContain('indigo');
  const result = JSON.stringify({ prompt: 'The scarlet sail', fills: ['scarlet'] });
  await act(async () => {
    resolve(new Response('event: result\ndata: ' + result + '\n\n', {
      headers: { 'Content-Type': 'text/event-stream' },
    }));
    await promise;
  });
  expect((await screen.findByLabelText('Simulated prompt preview')).textContent).toBe('The scarlet sail');
  expect(writes).toHaveLength(2);
  expect(button('Copy')).toBeTruthy();
  expect(queue()).toEqual([]);
});

test('sweep chooses one word, hides Simulate and queues a small sweep immediately with a locked seed', () => {
  const { draft, writes } = mount({ locked: true });
  const cloth = button('Sweep cloth');
  const light = button('Sweep light');
  expect(cloth.getAttribute('aria-pressed')).toBe('false');
  fireEvent.click(light);
  expect(light.getAttribute('aria-pressed')).toBe('true');
  expect(button('Queue 9 prompts')).toBeTruthy();
  fireEvent.click(cloth);
  expect(cloth.getAttribute('aria-pressed')).toBe('true');
  expect(light.getAttribute('aria-pressed')).toBe('false');
  expect(screen.queryByRole('button', { name: 'Simulate' })).toBeNull();
  fireEvent.click(button('Queue 2 prompts'));
  expect(queue()).toHaveLength(2);
  expect(new Set(queue().map(item => item.text)).size).toBe(2);
  expect(queue().map(item => item.provenance?.templateId)).toEqual(['template', 'template']);
  expect(writes).toEqual([]);
  expect(draft()?.sweepKey).toBeNull();
  expect(draft()?.lockSeed).toBe(true);
  expect(button('Simulate')).toBeTruthy();
});

test('two synchronous presses on a locked simulation start one request', async () => {
  const { promise, resolve } = Promise.withResolvers<Response>();
  const { writes } = mount({ body: instruction, locked: true, reply: () => promise });
  const simulate = button('Simulate');
  expect(screen.getByText('Simulate asks the writer to fill 1 blank.')).toBeTruthy();
  expect(button('Roll again').hasAttribute('disabled')).toBe(true);
  act(() => { fireEvent.click(simulate); fireEvent.click(simulate); });
  await waitFor(() => { expect(writes).toHaveLength(1); });
  await act(async () => { resolve(await asyncReply()); });
  expect((await screen.findByLabelText('Simulated prompt preview')).textContent).toBe('The indigo sail');
  fireEvent.click(simulate);
  expect(writes).toHaveLength(1);
});

test('Roll again keeps the sweep selected when the writer is missing', async () => {
  const { draft, writes } = mount({ body: instruction + ' in {{var::cloth}}', missing: true });
  fireEvent.click(button('Sweep cloth'));
  const sweep = draft()?.sweepKey;
  expect(sweep).toBeTruthy();
  expect(screen.queryByRole('button', { name: 'Simulate' })).toBeNull();
  fireEvent.click(button('Roll again'));
  expect(await screen.findByRole('dialog', { name: 'Roll again needs a text model.' })).toBeTruthy();
  expect(draft()?.seed).not.toBe(138);
  expect(draft()?.sweepKey).toBe(sweep);
  expect(writes).toEqual([]);
});
