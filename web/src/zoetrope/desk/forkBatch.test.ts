import { expect, test } from 'bun:test';
import type { Batch, Model, PromptLibraryResponse } from '@atelier/shared';
import { commitRoll } from '../../lib/commitRoll';
import { resolveSentence } from '../../lib/sentence';
import { chooseWord } from '../../lib/wordChoice';
import { editRoll } from '../../lib/wordLocks';
import { initialAtelierState } from '../../store/atelier';
import { batchSentence, forkBatch } from './forkBatch';

const stamp = { sortOrder: 0, createdAt: 0, updatedAt: 0 };
const library = (body: string): PromptLibraryResponse => ({
  templates: [{ id: 'editorial', name: 'Editorial', body, ...stamp }], dimensions: [],
  variableLists: [{
    ...stamp, id: 'lighting', name: 'lighting',
    options: ['dawn', 'sunlight', 'night'].map((value, i) => ({
      id: value, listId: 'lighting', value, sortOrder: i, weight: 1, tagIds: [],
    })),
  }],
});
const word = '{{var::lighting}}';
const batch: Batch = {
  id: 'study', modelId: 'image', modelLabel: 'Image', prompt: 'A portrait in dawn',
  ratio: '4:5', status: 'done', createdAt: 1, pinned: false, collectionId: null,
  provenance: { templateName: 'Editorial', templateId: 'editorial', rollSeed: 11, pins: { lighting: 'dawn' } },
  tiles: ['first', 'second'].map(id => ({
    id, status: 'done', ext: 'png', mime: 'image/png', seed: 1, url: '/sample.png',
    completedAt: 2, refImageIds: ['first-ref', 'second-ref'],
  })),
};

test('copy the stored settings and all words without touching the old draft, batch or queue', () => {
  const lib = library('A portrait in ' + word);
  const old = {
    ...initialAtelierState.draft, prompt: 'my draft', motionPrompt: 'previous clip',
    rollQueue: [{ id: 'queued', seed: 1, source: 'sweep' as const, text: 'waiting' }],
  };
  const shown = batchSentence(batch, lib);
  const model = { id: 'image' } as Model;
  const { draft, warning } = forkBatch(old, batch, shown, new Map([[model.id, model]]), new Set());
  expect(warning).toBeNull();
  expect(draft.roll?.locks.map(lock => lock.optionId)).toEqual(['dawn']);
  expect(draft).toMatchObject({ modelId: 'image', ratio: '4:5', count: 2, prompt: 'A portrait in ' + word });
  expect(draft.motionPrompt).toBeUndefined();
  expect(draft.refImages.map(ref => ref.serverId)).toEqual(['first-ref', 'second-ref']);
  expect(draft.rollQueue).toBe(old.rollQueue);
  expect(batch.prompt).toBe('A portrait in dawn');
  expect(old.prompt).toBe('my draft');
  expect(commitRoll(shown, draft, lib.templates, null)?.text).toBe(batch.prompt);
});

test('missing references and retired models are both reported, never guessed', () => {
  const shown = batchSentence(batch, undefined);
  const fork = forkBatch(initialAtelierState.draft, batch, shown, new Map(), new Set(['first-ref']));
  expect(fork.draft.modelId).toBe(batch.modelId);
  expect(fork.draft.refImages.map(ref => ref.serverId)).toEqual(['second-ref']);
  expect(fork.warning).toContain('model');
  expect(fork.warning).toContain('reference');
  expect(forkBatch(initialAtelierState.draft, batch, shown, undefined, new Set()).warning).toBeNull();
});

test('a completed AI passage stays literal through a change to an adjacent verified word', () => {
  const lib = library('At {{ai-fill: place}}, in ' + word);
  const completed = 'At {{var::lighting}} {{ai-fill: sea}} {{roll::1d6}}, in ';
  const prompt = completed + 'dawn';
  const shown = batchSentence({ ...batch, prompt }, lib);
  expect(shown.sentence.text).toBe(prompt);
  const target = shown.sentence.parts.find(part => part.kind === 'word');
  if (target?.kind !== 'word') throw new Error('Expected the verified lighting choice');
  expect(target.locked).toBe(true);
  const roll = chooseWord(shown.roll, shown.sentence, target, 'night', lib);
  const sentence = resolveSentence(shown.body, lib, roll);
  expect(sentence.text).toBe(completed + 'night');
  const sent = commitRoll({ ...shown, roll, sentence }, { prompt: shown.body, roll }, lib.templates, null);
  expect(sent?.resolved).toBe(true);
  expect(sent?.provenance).toBeUndefined();
  if (!sent) throw new Error('Expected a committed sentence');
  expect(resolveSentence(shown.body, lib, sent.next).text).toBe(completed + 'night');
});

test('unverified token-looking text survives a manual edit that adds a live token', () => {
  const lib = library('Different ' + word);
  const prompt = 'A {{user}} in ' + word + ' next to {{ai-fill: sky}}';
  const shown = batchSentence({ ...batch, prompt }, lib);
  expect(shown.sentence.text).toBe(prompt);
  expect(shown.sentence.parts).toEqual([{ kind: 'plain', text: prompt }]);
  const edited = 'Keep ' + prompt;
  const roll = editRoll(prompt, edited, shown.roll);
  const after = edited + ' by ' + word;
  const result = resolveSentence(after, lib, editRoll(edited, after, roll));
  expect(result.text).toStartWith(edited + ' by ');
  expect(result.parts.filter(part => part.kind === 'word')).toHaveLength(1);
  expect(result.parts.some(part => part.kind === 'fill')).toBe(false);
});

test('outer spaces do not detach a verified past picture from its template', () => {
  const body = '{{// portrait}}\nA portrait in ' + word + '\n';
  const picture = batchSentence(batch, library(body));
  expect(picture.roll.templateId).toBe('editorial');
  expect(picture.body).toBe(body);
  expect(picture.sentence.text).toBe(batch.prompt);
});

test('return from video remembers the pictured still and a pictured motion script remains identifiable', () => {
  const previous = { ...initialAtelierState.draft, lastImageModelId: 'other' };
  const still = { id: batch.modelId } as Model;
  const video: Model = { ...still, id: 'video', outputsVideo: true, promptFormat: 'h3-motion' };
  const models = new Map([[still.id, still], [video.id, video]]);
  const shot = forkBatch(previous, batch, batchSentence(batch, undefined), models, new Set()).draft;
  expect(shot.lastImageModelId).toBe(still.id);
  const clip = { ...batch, modelId: video.id, motionPrompt: 'Slow pan' };
  const motion = forkBatch(shot, clip, batchSentence(clip, undefined), models, new Set()).draft;
  expect(motion.lastImageModelId).toBe(still.id);
  expect(motion.forkMotionScript).toBe(clip.motionPrompt);
  const legacy = { ...batch, modelId: video.id, i2vSourceUploadId: 'source' };
  const legacyModels = new Map([[video.id, { ...video, supportsI2V: true }]]);
  const replay = forkBatch(shot, legacy, batchSentence(legacy, undefined), legacyModels, new Set()).draft;
  expect(replay.motionPrompt).toBe(batch.prompt);
  expect(replay.forkMotionScript).toBe(replay.motionPrompt);
  expect(forkBatch(motion, batch, batchSentence(batch, undefined), models, new Set()).draft.forkMotionScript).toBeUndefined();
});
