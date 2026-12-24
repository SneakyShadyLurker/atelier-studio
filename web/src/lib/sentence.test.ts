import { sentenceSignature } from './variation';
import { expect, test } from 'bun:test';
import type { PromptLibraryResponse, VariableList } from '@atelier/shared';
import { literalBraces } from './literalText';
import { resolveText } from './promptResolver';
import { fixedPassages, matchBatchRoll, resolveSentence, sentenceParts, type SentencePart } from './sentence';
import { editRoll, rollBindings, rollFromPins, setWordLock, type SentenceRoll } from './wordLocks';

const stamp = { sortOrder: 0, createdAt: 0, updatedAt: 0 };
function list(name: string, ...values: string[]): VariableList {
  return {
    ...stamp, name, id: name,
    options: values.map((value, i) => ({
      value, listId: name, id: name + String(i), tagIds: [], sortOrder: i, weight: 1,
    })),
  };
}
const hair = list('hair', 'curl', 'braid', 'waves');
const light = list('light', 'sunlight', 'mist', 'the light');
const nested = list('nested', '{{var::hair}}');
const library = (body: string, ...lists: VariableList[]): PromptLibraryResponse => ({
  templates: [{ ...stamp, name: 'Portrait', id: 'template', body }],
  variableLists: lists.length ? lists : [hair, light, nested], dimensions: [],
});
const roll = (seed: number): SentenceRoll => ({ templateId: 'template', seed, locks: [] });
const join = (parts: readonly SentencePart[]) => parts.map(p => p.text).join('');
const words = (parts: readonly SentencePart[]) => parts.filter(p => p.kind === 'word');
const provenance = { templateId: 'template', templateName: 'Portrait', rollSeed: 9, pins: {} };

test('parts reproduce the resolver, including comments, branches, subjects, dice and repeated values in prose', () => {
  const tokens = [
    '{{var::hair}}', '{{var::hair@1}}', '{{var::hair@2}}', '{{var::light}}', '{{var::nested}}',
    '{{random::{{var::hair}}::{{pick::{{roll::1d6}}::{{var::light}}}}}}', '{{// {{var::hair}} }}',
    '{{ai-fill: light on {{var::hair}}}}', '{{roll::2d6}}', '{{var::missing}}', '{{user}}{{newline}}',
  ];
  const lib = library('');
  for (let seed = 0; seed < 150; seed++) {
    const body = 'curl, ' + Array.from({ length: 1 + seed % 9 }, (_, i) =>
      tokens[(seed * (i + 1) + i * i) % tokens.length]).join(' and ') + ' curl';
    const reference = resolveText(body, lib.variableLists, lib.dimensions, { seed, pins: {} });
    const parts = sentenceParts(body, lib, roll(seed));
    expect(join(parts)).toBe(reference.text);
    expect(sentenceParts(body, lib, roll(seed))).toEqual(parts);
    for (const word of words(parts)) {
      expect(reference.picks[word.occurrence.key]).toBe(word.option.id);
      expect(word.option.value).toBe(word.text);
    }
  }
});

test('the second hair stays locked with and without the first, even after deleting the branch', () => {
  const body = '{{random::{{var::hair}}::none}} then {{var::hair}}';
  const lib = library(body);
  const target = words(sentenceParts(body, lib, roll(1))).at(-1);
  if (!target) throw new Error('Expected the final word');
  const fixed = setWordLock(roll(1), target.address, 'hair1');
  const keys = new Set<string>();
  for (let seed = 0; seed < 1000; seed++) {
    const current = { ...fixed, seed };
    const sentence = resolveSentence(body, lib, current);
    const selected = words(sentence.parts);
    const last = selected.at(-1);
    expect(last?.text).toBe('braid');
    expect(last?.locked).toBe(true);
    expect(selected.filter(word => word.locked)).toHaveLength(1);
    expect(last?.address.index).toBe(1);
    if (last) keys.add(last.occurrence.key);
    const shorter = '{{var::hair}}';
    const edited = editRoll(body, shorter, current);
    expect(edited.templateId).toBeNull();
    expect(edited.seed).toBe(seed);
    expect(rollBindings(shorter, edited).pins).toEqual({ 'hair#0': 'hair1' });
    expect(words(sentenceParts(shorter, lib, edited))[0]?.locked).toBe(true);
  }
  expect([...keys].sort()).toEqual(['hair#0', 'hair#1']);
});

test('a sleeping lock returns with its branch and never attaches to a different subject', () => {
  const body = '{{random::{{var::hair@2}}::none}} with {{var::hair@1}}';
  const lib = library(body);
  const locked: SentenceRoll = {
    ...roll(0), locks: [{ index: 0, listName: 'hair', subject: 2, optionId: 'hair2' }],
  };
  const draws = new Set<number>();
  for (let seed = 1; seed <= 30; seed++) {
    const line = words(sentenceParts(body, lib, { ...locked, seed }));
    draws.add(line.length);
    expect(line.at(-1)?.locked).toBe(false);
    if (line.length === 2) {
      expect(line[0]?.locked).toBe(true);
      expect(line[0]?.option.id).toBe('hair2');
    }
  }
  expect([...draws].sort()).toEqual([1, 2]);
  expect(editRoll(body, body.replace('@2', '@1'), locked).locks).toEqual([]);
});

test('an ambiguous deletion does not silently transfer a lock', () => {
  const word = '{{var::hair}}';
  const body = word + ' and ' + word;
  const fixed = rollFromPins(body, 'template', 5, { hair: 'hair0' });
  expect(fixed.locks).toHaveLength(2);
  expect(editRoll(body, word, fixed).locks).toEqual([]);
  expect(editRoll(body, 'prefix ' + body, fixed).locks).toEqual(fixed.locks);
  expect(editRoll(body, '', fixed).locks).toEqual([]);
});

test('an option containing a token stays literal before, inside and after a fill', () => {
  const body = '{{var::nested}} {{ai-fill: add {{var::nested}}}} {{var::nested}}';
  const result = resolveSentence(body, library(body), roll(3));
  expect(result.text).toBe('{{var::hair}} {{ai-fill: add {{var::hair}}}} {{var::hair}}');
  expect(fixedPassages(result.parts)).toEqual({
    staticSegments: ['{{var::hair}} ', ' {{var::hair}}'], instructions: ['add {{var::hair}}'],
  });
  expect(words(result.parts)).toHaveLength(2);
  const literal = '{{var::literal}}';
  expect(fixedPassages(sentenceParts(literal, library(literal, list('literal', '{{ai-fill: sky}}')), roll(3))))
    .toEqual({ staticSegments: ['{{ai-fill: sky}}'], instructions: [] });
});

test('a post-pass that changes the chosen value keeps the exact result as plain text', () => {
  const body = 'The {{var::macro}}';
  expect(sentenceParts(body, library(body, list('macro', '{{user}}')), roll(7)))
    .toEqual([{ kind: 'plain', text: 'The User' }]);
});

test('batch words require matching pins, template and ordered fixed passages, including the ends', () => {
  const body = 'In {{var::light}}: {{ai-fill: scene}} and {{var::hair}} over {{ai-fill: water}}.';
  const lib = library(body);
  const prompt = 'In mist: a bridge and braid over a river.';
  const record = { ...provenance, pins: { 'light#0': 'light1', 'hair#0': 'hair1' } };
  const batch = { prompt, provenance: record };
  const match = matchBatchRoll(batch, lib);
  if (!match) throw new Error('Expected the recorded template to match');
  expect(join(match.sentence.parts)).toBe(prompt);
  expect(words(match.sentence.parts).map(w => w.text)).toEqual(['mist', 'braid']);
  expect(matchBatchRoll(batch, undefined)).toBeNull();
  expect(matchBatchRoll({ prompt }, lib)).toBeNull();
  expect(matchBatchRoll({ prompt, provenance: { ...record, templateId: null } }, lib)).toBeNull();
  expect(matchBatchRoll(batch, library(body, light, list('hair', 'curl', 'loose')))).toBeNull();
  expect(matchBatchRoll(batch, library(body.replace('over', 'under')))).toBeNull();
  for (const wrong of [' ' + prompt, prompt + ' ', prompt.replace('braid', 'curl'), prompt.replace('and braid over', 'over braid and')]) {
    expect(matchBatchRoll({ ...batch, prompt: wrong }, lib)).toBeNull();
  }
  // A phrase which consumes the last space of the fixed prefix cannot
  // be an interior match. Two distinct matches after the prefix can be.
  expect(matchBatchRoll({ ...batch, prompt: prompt.replace('a bridge', 'and braid over') }, lib)).not.toBeNull();
  expect(matchBatchRoll({ ...batch, prompt: prompt.replace('a bridge', 'fog and braid over hills') }, lib)).toBeNull();
  expect(matchBatchRoll({ ...batch, provenance: { ...record, pins: { ...record.pins, deleted: 'old' } } }, lib)).toBeNull();
});

test('literal braces from a picture stay literal when included in a new fill instruction', () => {
  const opening = 'At sea {{ai-fill: describe ';
  const stored = '{{var::hair}}';
  const body = opening + stored + '}} at dusk';
  const current = { ...roll(4), literal: literalBraces(stored, opening.length) };
  const sentence = resolveSentence(body, library(body), current);
  expect(sentence.text).toBe(body);
  expect(join(sentence.parts)).toBe(body);
  expect(fixedPassages(sentence.parts)).toEqual({
    staticSegments: ['At sea ', ' at dusk'], instructions: ['describe ' + stored],
  });
});

test('post-pass dice keep real blanks including a dice instruction, never option-supplied blanks', () => {
  const body = '{{var::literal}} {{var::macro}} {{ai-fill: light on {{var::macro}}}} at {{ai-fill: time}}';
  const lib = library(body, list('macro', '{{roll::1d1}} lamp'), list('literal', '{{ai-fill: from the option}}'));
  const sentence = resolveSentence(body, lib, roll(9));
  expect(join(sentence.parts)).toBe(sentence.text);
  expect(fixedPassages(sentence.parts)).toEqual({
    staticSegments: ['{{ai-fill: from the option}} 1 lamp ', ' at ', ''], instructions: ['light on 1 lamp', 'time'],
  });
});

test('stored prompts retain their words after the same edge trim used by Generate', () => {
  for (const body of ['A {{var::hair}}\n', '{{// note}}\nA {{var::hair}}', '  A {{var::hair}} {{ai-fill: light}} \n']) {
    const lib = library(body);
    const record = { ...provenance, pins: { 'hair#0': 'hair1' } };
    const prompt = body.includes('ai-fill') ? 'A braid in mist' : 'A braid';
    const match = matchBatchRoll({ prompt, provenance: record }, lib);
    expect(match?.body).toBe(body);
    expect(join(match?.sentence.parts ?? [])).toBe(prompt);
    expect(words(match?.sentence.parts ?? []).map(w => w.text)).toEqual(['braid']);
  }
});

test('recent choices beside literal braces are compared as shown', () => {
  const body = 'Taken from {{a photo}} with {{var::hair}}';
  const lib = library(body);
  const current = { ...roll(7), literal: literalBraces('{{a photo}}', body.indexOf('{')) };
  const initial = resolveSentence(body, lib, current);
  const next = resolveSentence(body, lib, { ...current, recent: [sentenceSignature(initial.text)] });
  expect(next.text).not.toBe(initial.text);
  expect(next.text).toContain('{{a photo}}');
});
