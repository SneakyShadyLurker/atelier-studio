import { afterEach, beforeEach, expect, test } from 'bun:test';
import { act, cleanup, renderHook } from '@testing-library/react';
import type { Batch, Model } from '@atelier/shared';
import type { Studio } from '../../app/useStudio';
import { initialAtelierState, useAtelierStore } from '../../store/atelier';
import { useDesk } from './useDesk';

const original: Model = {
  id: 'preview', name: 'Preview', backend: 'cloud', pool: 'shared', tag: 'cloud', latency: 'slow',
  supportedRatios: ['1:1', '4:5'], defaultRatio: '1:1', supportsReferenceImages: true, concurrencyCapPerUser: 4, maxCountPerBatch: 4,
};
const available: Model = { ...original, id: 'second', name: 'Second', supportedRatios: ['1:1'] };
const past: Batch = {
  id: 'one', prompt: 'The pier', ratio: '4:5', modelId: original.id, modelLabel: original.name,
  createdAt: 0, collectionId: null, pinned: false, status: 'done',
  tiles: ['one', 'two'].map((id, seed) => ({
    id, seed, status: 'done', mime: 'image/png', ext: 'png', url: '/preview/' + id, completedAt: 0,
  })),
};
const state = useAtelierStore.getState;

function mount(front: Batch | undefined, inventory = [original, available]) {
  const submitted: Parameters<Studio['submitSentence']>[] = [];
  const resumed: Parameters<Studio['resumeQueue']>[] = [];
  const studio = {
    resumeQueue: (...args: Parameters<Studio['resumeQueue']>) => { resumed.push(args); },
    submitSentence: (...args: Parameters<Studio['submitSentence']>) => { submitted.push(args); },
    modelById: new Map(inventory.map(model => [model.id, model])),
    modelsQuery: { isSuccess: true }, promptLibrary: {},
    effectiveModelId: available.id, effectiveRatio: '1:1', effectiveDuration: undefined,
  } as unknown as Studio;
  const hook = renderHook<ReturnType<typeof useDesk>, { picture: Batch | undefined }>(
    ({ picture }) => useDesk(studio, picture, () => undefined), {
      initialProps: { picture: front },
    },
  );
  return { ...hook, submitted, resumed };
}

beforeEach(() => {
  useAtelierStore.setState(initialAtelierState);
  state().setDraft({ prompt: 'Earlier draft', modelId: available.id });
});
afterEach(() => {
  cleanup();
  for (const toast of state().toasts) state().dismissToast(toast.id);
  useAtelierStore.setState(initialAtelierState);
});

test('a held Generate uses its pictured settings while Undo restores the previous draft without touching new queue entries', () => {
  const { result, rerender, submitted } = mount(past);
  const generate = result.current.submit;
  rerender({ picture: { ...past, id: 'next', prompt: 'New arrival', modelId: available.id, ratio: '1:1' } });
  act(() => { generate(); });
  expect(submitted).toHaveLength(1);
  expect(submitted[0]?.[0].sentence.text).toBe('The pier');
  expect(submitted[0]?.[2]).toMatchObject({ model: original, ratio: '4:5' });
  expect(state().draft).toMatchObject({ prompt: 'The pier', count: 2, ratio: '4:5', modelId: original.id });
  rerender({ picture: undefined });
  const queued = { id: 'added', text: 'Still queued', source: 'sweep' as const, seed: 1 };
  act(() => { state().setDraft({ rollQueue: [queued] }); });
  const undo = state().toasts.find(toast => toast.action?.label === 'Undo');
  if (!undo?.action) throw new Error('Missing Undo');
  act(() => { undo.action?.onClick(); });
  expect(state().draft).toMatchObject({ prompt: 'Earlier draft', modelId: available.id, rollQueue: [queued] });
  expect(submitted).toHaveLength(1);
});

test('an absent model stays absent after Edit, even when the studio can offer a fallback', () => {
  const { result, rerender, submitted } = mount(past, [available]);
  expect(result.current.problem).toMatch(/available model/);
  act(() => { result.current.edit(); });
  rerender({ picture: undefined });
  expect(result.current.modelId).toBe(original.id);
  expect(result.current.model).toBeUndefined();
  act(() => { result.current.submit(); });
  expect(submitted).toEqual([]);
  act(() => { result.current.setting(() => { state().setDraft({ modelId: available.id }); }); });
  expect(result.current.model).toBe(available);
});

test('Resume takes the pictured settings and never borrows a fallback model from the draft', () => {
  const missing = mount(past, [available]);
  act(() => { expect(missing.result.current.resume()).toBe(false); });
  expect(missing.resumed).toEqual([]);
  expect(state().draft.prompt).toBe('Earlier draft');
  missing.unmount();
  const reader = mount(past);
  act(() => { expect(reader.result.current.resume()).toBe(true); });
  expect(reader.resumed).toEqual([[{ model: original, ratio: '4:5', duration: undefined }]]);
  expect(state().draft).toMatchObject({ prompt: 'The pier', count: 2, ratio: '4:5', modelId: original.id });
});

test('repeating Generate keeps the saved draft available until Undo', () => {
  const reader = mount(past);
  act(() => { reader.result.current.submit(); });
  reader.rerender({ picture: undefined });
  act(() => { reader.result.current.submit(); });
  expect(reader.submitted).toHaveLength(2);
  const undo = state().toasts.find(toast => toast.text === 'Previous draft saved');
  expect(undo?.action?.label).toBe('Undo');
  act(() => { undo?.action?.onClick(); });
  expect(state().draft.prompt).toBe('Earlier draft');
});

test('a pending upload blocks a fork before it can replace the existing draft', () => {
  state().setDraft({ refImages: [{ clientId: 'ref', mime: 'image/png', status: 'uploading', sizeBytes: 1200, previewUrl: 'blob:ref' }] });
  const { result, submitted } = mount(past);
  act(() => { result.current.submit(); });
  expect(state().draft.prompt).toBe('Earlier draft');
  expect(state().draft.refImages[0]?.status).toBe('uploading');
  expect(submitted).toEqual([]);
  expect(state().toasts.at(-1)?.text).toContain('finish uploading');
});

test('a fork cannot silently fall back to another model after the reader remounts', () => {
  const reader = mount(past, [available]);
  act(() => { reader.result.current.edit(); });
  reader.unmount();
  const next = mount(undefined, [available]);
  expect(next.result.current.modelId).toBe(original.id);
  expect(next.result.current.problem).toMatch(/available model/);
  act(() => { next.result.current.submit(); });
  expect(next.submitted).toEqual([]);
  act(() => { next.result.current.setting(() => { state().setDraft({ modelId: available.id }); }); });
  act(() => { next.result.current.submit(); });
  expect(next.submitted[0]?.[2]?.model).toBe(available);
});
