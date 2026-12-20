import { afterEach, expect, test } from 'bun:test';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { type Batch, type Model, type MossPlan } from '@atelier/shared';
import { buildHistoricalRequest } from '../../lib/historicalGeneration';
import { canSubmitDraft, toGenerateRequest, useAtelierStore } from '../../store/atelier';
import { BoxEditor, moveBox } from './BoxEditor';
import { matchesBatch } from './Review';

const model: Model = {
  id: 'moss-base', name: 'MOSS Base', backend: 'local', pool: 'local', tag: 'local',
  latency: 'medium', mossLayout: true, concurrencyCapPerUser: 1, maxCountPerBatch: 4, supportedRatios: ['16:9', '3:4'],
};
const plan = {
  version: 1, canvas: 'multi_panel', summary: 'A diptych of a violinist.',
  subjects: [{ id: 'A', description: 'Violinist in a green coat.' }],
  items: [
    { label: 'character', caption: 'Front', subjectId: 'A', bbox: [25, 30, 475, 970] },
    { label: 'character', caption: 'Rear', subjectId: 'A', bbox: [525, 30, 975, 970] },
  ],
} satisfies MossPlan;

afterEach(() => {
  cleanup();
  useAtelierStore.setState({ draft: useAtelierStore.getInitialState().draft });
});

test('moving and resizing clamp the box to the canvas without inverting it', () => {
  const box: [number, number, number, number] = [50, 20, 200, 320];
  expect(moveBox(box, 1000, -250, false)).toEqual([850, 0, 1000, 300]);
  expect(moveBox(box, -1000, -350, true)).toEqual([50, 20, 51, 21]);
  expect(moveBox(box, 1000, 900, true)).toEqual([50, 20, 1000, 1000]);
});

test('keyboard edits target the selected appearance or the shared identity', () => {
  const changes: MossPlan[] = [];
  render(<BoxEditor ratio="16:9" plan={plan} change={(next) => { changes.push(next); }} />);
  fireEvent.change(screen.getByLabelText('Selected box'), { target: { value: '1' } });
  fireEvent.change(screen.getByLabelText('Box description'), { target: { value: 'From behind' } });
  expect(changes[0]?.items.map((i) => i.caption)).toEqual(['Front', 'From behind']);
  fireEvent.change(screen.getByLabelText('Subject A in every view'), { target: { value: 'Black coat' } });
  expect(changes[1]?.subjects[0]?.description).toBe('Black coat');
  expect(changes[1]?.items.map((i) => i.subjectId)).toEqual(['A', 'A']);
});

test('the draft cannot reuse a plan for another ratio, model or edited prompt', () => {
  const { setDraft } = useAtelierStore.getState();
  const options = { mode: 'diptych' as const, plan };
  const draft = { modelId: model.id, ratio: '16:9' as const, prompt: 'A violinist' };
  setDraft({ ...draft, moss: { ...draft, options } });
  const state = useAtelierStore.getState().draft;
  expect(toGenerateRequest(state, model.id, '16:9', model).moss).toEqual(options);
  expect(toGenerateRequest(state, model.id, '3:4', model).moss).toBeUndefined();
  expect(toGenerateRequest(state, 'other', '16:9', model).moss).toBeUndefined();
  setDraft({ prompt: 'A flute player' });
  expect(useAtelierStore.getState().draft.moss?.options).toEqual({ mode: 'diptych' });
  setDraft({ ratio: '3:4' });
  expect(useAtelierStore.getState().draft.moss).toBeUndefined();
  expect(canSubmitDraft({ refImages: [] }, { supportsReferenceImages: true, requiresReferenceImages: true })).toBe(false);
});

test('Ideogram binds a caption and its reference roles only to the same ordered pictures', () => {
  const { setDraft, removeRefImage } = useAtelierStore.getState();
  const target = { ...model, id: 'ideogram-4-6', mossLayout: false, ideogramLayout: true, supportsReferenceImages: true };
  const draft = { modelId: target.id, ratio: '16:9' as const, prompt: 'Move the performer to the stage' };
  const references = ['performer', 'stage'];
  const refImages = references.map((id) => ({
    clientId: id, serverId: id, status: 'ready' as const, mime: 'image/png', sizeBytes: 1, previewUrl: '/ref.png',
  }));
  const caption = JSON.stringify({ instruction_caption: { high_level_instruction: 'Put the performer on the stage in image 2.' } });
  const settings = { mode: 'auto' as const, referenceMode: 'compose' as const, roles: ['identity' as const, 'environment' as const] };
  const options = { ...settings, caption };
  const submit = () => toGenerateRequest(useAtelierStore.getState().draft, target.id, draft.ratio, target);
  setDraft({ ...draft, refImages, ideogram: { ...draft, references, options } });
  expect(submit()).toMatchObject({ refImageIds: references, ideogram: options });
  setDraft({ refImages: [...refImages].reverse() });
  expect(submit().refImageIds).toEqual(['stage', 'performer']);
  expect(submit().ideogram).toEqual({ mode: 'auto' });
  setDraft({ refImages, ideogram: { ...draft, references, options } });
  setDraft({ prompt: 'Move the performer to the back of the stage' });
  expect(submit().ideogram).toEqual(settings);
  removeRefImage('stage');
  expect(submit().refImageIds).toEqual(['performer']);
  expect(submit().ideogram).toEqual({ mode: 'auto' });
});

test('reroll keeps the prompt, plan and references without history-only fields', () => {
  const batch: Batch = {
    id: 'b', prompt: 'A violinist', ratio: '16:9', modelId: model.id, modelLabel: model.name,
    collectionId: null, pinned: false, status: 'done', createdAt: 1,
    tiles: [{ id: 't', status: 'done', ext: 'png', mime: 'image/png', seed: 1, completedAt: 2, url: '/i', refImageIds: ['ref'] }],
    moss: { mode: 'layout', plan, prose: 'Prepared', conditioning: 'Model input' },
  };
  const request = buildHistoricalRequest(batch, { kind: 'reroll' });
  expect(request.prompt).toBe(batch.prompt);
  expect(request.moss).toEqual({ mode: 'layout', plan });
  expect(request.refImageIds).toEqual(['ref']);
  expect(request.count).toBe(1);
});

test('ratings must identify every finished tile exactly once and use bounded scores', () => {
  const first = { tileId: 't1', score: 93, issues: [], reason: 'Clear' };
  const second = { ...first, tileId: 't2' };
  expect(matchesBatch({ results: [second, first] }, ['t1', 't2'])).toBe(true);
  for (const bad of [first, { ...second, tileId: 'other' }, { ...second, score: 120 }, { ...second, issues: [0] }]) {
    expect(matchesBatch({ results: [first, bad] }, ['t1', 't2'])).toBe(false);
  }
});
