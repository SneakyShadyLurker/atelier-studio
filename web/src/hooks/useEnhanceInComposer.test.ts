import { afterEach, beforeEach, describe, expect, test } from 'bun:test';
import { act, cleanup, renderHook } from '@testing-library/react';
import type { EnhancePromptRequest, Model, VariableList } from '@atelier/shared';
import { initialAtelierState, useAtelierStore } from '../store/atelier';
import { useEnhanceInComposer } from './useEnhanceInComposer';

// The real preparation and transport over a stubbed fetch.

const model = { id: 'gpt-image-2.6-sunburst', name: 'GPT Image', pool: 'shared', backend: 'cloud', supportsReferenceImages: true } as unknown as Model;
const ideogramModel = { id: 'ideo', name: 'Ideogram', pool: 'local', backend: 'local', ideogramLayout: true } as unknown as Model;
const era: VariableList = {
  id: 'e', name: 'era', sortOrder: 0, createdAt: 0, updatedAt: 0,
  options: [{ id: 'e1', listId: 'e', value: 'ancient era', tagIds: [], sortOrder: 0, weight: 1 }],
};
const library = { variableLists: [era], dimensions: [] };
const TEMPLATE = 'a fox in the {{var::era}}';
const store = useAtelierStore.getState;
const realFetch = globalThis.fetch;

interface Sent { readonly path: string; readonly body: Record<string, unknown> & Partial<EnhancePromptRequest>; readonly signal: AbortSignal | null | undefined }

const sse = (event: string, data: unknown) => `event: ${event}\ndata: ${JSON.stringify(data)}\n\n`;
const stream = (body: string) => new Response(body, { status: 200, headers: { 'Content-Type': 'text/event-stream' } });
const rewrite = (text: string) => stream(sse('delta', { text }) + sse('done', {}));

function stub(answer: (sent: Sent, call: number) => Response | Promise<Response>): Sent[] {
  const calls: Sent[] = [];
  globalThis.fetch = ((input: RequestInfo | URL, init?: RequestInit) => {
    const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
    const sent: Sent = { path: url.replace(/^.*\/api/, ''), body: JSON.parse(typeof init?.body === 'string' ? init.body : '{}') as Sent['body'], signal: init?.signal };
    calls.push(sent);
    return Promise.resolve(answer(sent, calls.length - 1));
  }) as typeof fetch;
  return calls;
}

function setup(options: { prompt?: string; model?: Model; libraryPending?: boolean } = {}) {
  const effectiveModel = options.model ?? model;
  store().setDraft({ prompt: options.prompt ?? TEMPLATE, modelId: effectiveModel.id, ratio: '1:1' });
  return renderHook(() => useEnhanceInComposer({
    effectiveModel, effectiveRatio: '1:1', library: options.libraryPending ? undefined : library, libraryPending: options.libraryPending ?? false,
  }));
}

const settle = () => act(async () => { await new Promise((resolve) => setTimeout(resolve, 5)); });
const press = async (hook: ReturnType<typeof setup>) => { act(() => { hook.result.current(); }); await settle(); };
const toasts = () => store().toasts.map((toast) => toast.text);

beforeEach(() => { useAtelierStore.setState(initialAtelierState, true); });
afterEach(() => {
  cleanup();
  globalThis.fetch = realFetch;
});

describe('Enhance in the Composer', () => {
  test('rewrites the rolled prompt, puts it in the Composer, generates nothing, and Undo restores the template', async () => {
    const calls = stub(() => rewrite('A red fox among standing stones'));
    const hook = setup();
    await press(hook);
    expect(calls.map((call) => call.path)).toEqual(['/enhance-prompt']);
    expect(calls[0]?.body).toMatchObject({ prompt: 'a fox in the ancient era', modelId: model.id, ratio: '1:1' });
    expect(store().draft.prompt).toBe('A red fox among standing stones');
    expect(store()).toMatchObject({ enhancingDraft: false, enhanceLanded: true, resolving: 0, toasts: [] });
    act(() => { store().undoEnhance(); });
    expect(store().draft.prompt).toBe(TEMPLATE);
  });

  test('a second press on the untouched rewrite starts from the template again', async () => {
    const calls = stub((_, call) => rewrite(`rewrite ${String(call)}`));
    const hook = setup();
    await press(hook);
    await press(hook);
    expect(calls.map((call) => call.body.prompt)).toEqual(['a fox in the ancient era', 'a fox in the ancient era']);
    expect(store().draft.prompt).toBe('rewrite 1');
    act(() => { store().undoEnhance(); });
    expect(store().draft.prompt).toBe(TEMPLATE);
  });

  test('the text stands until the whole rewrite is there, and presses meanwhile send nothing', async () => {
    const gate = Promise.withResolvers<Response>();
    const calls = stub(() => gate.promise);
    const hook = setup({ prompt: 'a fox' });
    await press(hook);
    await press(hook);
    expect(calls).toHaveLength(1);
    expect(store()).toMatchObject({ enhancingDraft: true, draft: { prompt: 'a fox' } });
    gate.resolve(rewrite('REWRITE'));
    await settle();
    expect(store().draft.prompt).toBe('REWRITE');
  });

  test('an edit meanwhile wins: the request is cancelled and the typed text kept', async () => {
    const gate = Promise.withResolvers<Response>();
    const calls = stub(() => gate.promise);
    const hook = setup({ prompt: 'a fox' });
    await press(hook);
    act(() => { store().setDraft({ prompt: 'a fox, sleeping' }); });
    expect(calls[0]?.signal?.aborted).toBe(true);
    gate.resolve(rewrite('REWRITE'));
    await settle();
    expect(store()).toMatchObject({ enhancingDraft: false, draft: { prompt: 'a fox, sleeping' } });
    expect(store().draft.enhanced).toBeUndefined();
    expect(toasts()).toEqual(['Enhance stopped because the Composer changed.']);
  });

  test('a model change cancels it too, a count change does not, and Clear needs no second notice', async () => {
    for (const [patch, landed, notices] of [
      [{ modelId: 'other' }, false, 1],
      [{ count: 4 }, true, 0],
      [{ prompt: '' }, false, 0],
    ] as const) {
      useAtelierStore.setState(initialAtelierState, true);
      const gate = Promise.withResolvers<Response>();
      stub(() => gate.promise);
      const hook = setup({ prompt: 'a fox' });
      await press(hook);
      act(() => { store().setDraft(patch); });
      gate.resolve(rewrite('REWRITE'));
      await settle();
      expect(store().draft.prompt === 'REWRITE').toBe(landed);
      expect(store().toasts).toHaveLength(notices);
      hook.unmount();
    }
  });

  test('the model in use falling back to another cancels it, though the draft keeps its choice', async () => {
    const gate = Promise.withResolvers<Response>();
    const calls = stub(() => gate.promise);
    store().setDraft({ prompt: 'a fox', modelId: ideogramModel.id, ratio: '1:1' });
    const hook = renderHook(({ effectiveModel }: { effectiveModel: Model }) => useEnhanceInComposer({
      effectiveModel, effectiveRatio: '1:1', library, libraryPending: false,
    }), { initialProps: { effectiveModel: ideogramModel } });
    act(() => { hook.result.current(); });
    await settle();
    // A refreshed model list alone is no change.
    hook.rerender({ effectiveModel: { ...ideogramModel } });
    expect(calls[0]?.signal?.aborted).toBe(false);
    hook.rerender({ effectiveModel: model });
    expect(calls[0]?.signal?.aborted).toBe(true);
    gate.resolve(rewrite('{}'));
    await settle();
    expect(store()).toMatchObject({ enhancingDraft: false, enhanceLanded: false, draft: { prompt: 'a fox' } });
    expect(toasts()).toEqual(['Enhance stopped because the Composer changed.']);
  });

  test('a failure says so and leaves the text and its history alone', async () => {
    for (const body of [sse('delta', { text: 'half a rewr' }), sse('error', { message: 'The writer refused.', code: 'refusal' }), sse('done', {})]) {
      useAtelierStore.setState(initialAtelierState, true);
      stub(() => stream(body));
      const hook = setup({ prompt: 'a fox' });
      await press(hook);
      expect(store()).toMatchObject({ enhancingDraft: false, draft: { prompt: 'a fox' } });
      expect(store().draft.enhanced).toBeUndefined();
      expect(store().toasts).toHaveLength(1);
      expect(store().toasts[0]?.tone).toBe('error');
      expect(toasts()[0]).not.toContain('generated');
      hook.unmount();
    }
  });

  test('AI fills are filled before the rewrite', async () => {
    const calls = stub(({ path }) => (path === '/enhance-prompt'
      ? rewrite('REWRITE')
      : stream(sse('result', { prompt: 'a red fox', fills: ['red'] }))));
    await press(setup({ prompt: 'a {{ai-fill: colour}} fox' }));
    expect(calls.at(-1)?.body.prompt).toBe('a red fox');
    expect(store().draft.prompt).toBe('REWRITE');
  });

  test('raw template tokens never reach the writer while the library loads', async () => {
    const calls = stub(() => rewrite('REWRITE'));
    await press(setup({ libraryPending: true }));
    expect(calls).toEqual([]);
    expect(store().draft.prompt).toBe(TEMPLATE);
    expect(store().toasts).toHaveLength(1);
  });

  test('Ideogram: the Composer shows the caption, and Generate sends the plan behind it', async () => {
    const caption = '{"high_level_description":"a fox"}';
    const plan = {
      scene: { version: 1, canvas: 'single', summary: 'a fox', subjects: [], items: [{ label: 'object', caption: 'a fox', bbox: [100, 100, 900, 900] }] },
      background: 'snow', aesthetics: 'quiet', lighting: 'soft', medium: 'photograph', treatment: 'plain',
    };
    const calls = stub(() => stream(sse('done', { mode: 'auto', conditioning: caption, estimatedTokens: 20, plan })));
    await press(setup({ prompt: 'a fox', model: ideogramModel }));
    expect(calls.map((call) => [call.path, call.body.enhance])).toEqual([['/ideogram/preview', true]]);
    expect(toasts()).toEqual([]);
    expect(store().draft).toMatchObject({ prompt: caption, ideogram: { prompt: caption, modelId: 'ideo', ratio: '1:1', options: { mode: 'auto', plan } } });
    act(() => { store().undoEnhance(); });
    expect(store().draft.prompt).toBe('a fox');
    expect(store().draft.ideogram).toBeUndefined();
  });

  test('leaving the app cancels it', async () => {
    const calls = stub(() => new Promise<Response>(() => undefined));
    const hook = setup({ prompt: 'a fox' });
    await press(hook);
    hook.unmount();
    expect(calls[0]?.signal?.aborted).toBe(true);
  });
});
