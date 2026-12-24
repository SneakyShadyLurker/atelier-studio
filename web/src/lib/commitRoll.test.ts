import { expect, test } from 'bun:test';
import type { PromptLibraryResponse, VariableList } from '@atelier/shared';
import { commitRoll } from './commitRoll';
import { matchBatchRoll, resolveSentence } from './sentence';
import { rollFromPins } from './wordLocks';

const stamp = { sortOrder: 0, createdAt: 0, updatedAt: 0 };
const list: VariableList = {
  ...stamp, id: 'list', name: 'weather',
  options: Array.from({ length: 64 }, (_, n) => ({
    id: 'option-' + String(n), listId: 'list', value: 'sky ' + String(n), tagIds: [], sortOrder: n, weight: 1,
  })),
};
const body = 'Over the hills, {{var::weather}}';
const lib: PromptLibraryResponse = {
  templates: [{ ...stamp, id: 'template', name: 'Weather', body }], dimensions: [], variableLists: [list],
};

test('a press takes the shown words, carries the locked image seed and advances only the word roll', () => {
  let roll = rollFromPins(body, 'template', 1, {});
  const sent = new Set<string>();
  for (let i = 0; i < 10; i++) {
    const sentence = resolveSentence(body, lib, roll);
    const press = commitRoll({ body, roll, sentence }, { prompt: body, roll }, lib.templates, 27, () => roll.seed + 1);
    if (!press?.provenance) throw new Error('Expected the press to retain the template');
    expect(press.text).toBe(sentence.text);
    expect(press.lockedSeed).toBe(27);
    expect(press.provenance.rollSeed).toBe(roll.seed);
    expect(press.next.seed).toBe(roll.seed + 1);
    expect(press.next.locks).toEqual([]);
    const recorded = { prompt: press.text, provenance: { ...press.provenance, templateName: 'Weather' } };
    expect(matchBatchRoll(recorded, lib)?.sentence.text).toBe(press.text);
    sent.add(press.text);
    roll = press.next;
  }
  expect(sent.size).toBe(10);
});

test('reject stale text or roll, and never attach a record after an edit or a library replacement', () => {
  const roll = rollFromPins(body, 'template', 1, { weather: 'option-3' });
  const sentence = resolveSentence(body, lib, roll);
  const shown = { body, roll, sentence };
  expect(commitRoll(shown, { prompt: body + ' changed', roll }, lib.templates, null)).toBeNull();
  expect(commitRoll(shown, { prompt: body, roll: { ...roll, seed: 2 } }, lib.templates, null)).toBeNull();
  const saved = commitRoll(shown, { prompt: body, roll }, [], null);
  expect(saved?.provenance).toBeUndefined();
  expect(saved?.text).toBe('Over the hills, sky 3');
  expect(saved?.next.locks).toEqual(roll.locks);
  const manual = { ...roll, templateId: null };
  expect(commitRoll({ ...shown, roll: manual }, { prompt: body, roll: manual }, lib.templates, null)?.provenance).toBeUndefined();
});

test('freeze instructions and resting spaces while treating embedded option text as literal', () => {
  const option = list.options[0];
  if (!option) throw new Error('Missing fixture option');
  const local = { ...lib, variableLists: [{ ...list, options: [{ ...option, value: '{{var::weather}}' }] }] };
  for (const raw of ['  {{var::weather}}  ', '  {{var::weather}} in {{ai-fill: light}} today  ']) {
    const roll = rollFromPins(raw, null, 2, {});
    const sentence = resolveSentence(raw, local, roll);
    const press = commitRoll({ body: raw, roll, sentence }, { prompt: raw, roll }, local.templates, null);
    expect(press?.text).toBe(raw.trim());
    expect(press?.resolved).toEqual(raw.includes('ai-fill')
      ? { staticSegments: ['{{var::weather}} in ', ' today'], instructions: ['light'] }
      : true);
    expect(press?.length).toBe(raw.trim().replace('{{ai-fill: light}}', '').length);
  }
});

test('two choices alternate even with heavily skewed weights, never choose manual-only values or move locks', () => {
  const skew = {
    ...lib, variableLists: [{
      ...list, options: list.options.slice(0, 3).map((option, i) => ({ ...option, weight: [500, 1, 0][i] ?? 0 })),
    }],
  };
  const raw = body + ' beside {{var::weather}}';
  let roll = rollFromPins(raw, null, 2, { 'weather#0': 'option-2' });
  let previous: string | undefined;
  for (let i = 0; i < 16; i++) {
    const sentence = resolveSentence(raw, skew, roll);
    expect(sentence.picks['weather#0']).toBe('option-2');
    expect(sentence.text).toMatch(/^Over the hills, sky 2 beside sky [01]$/);
    expect(sentence.text).not.toBe(previous);
    const press = commitRoll({ body: raw, roll, sentence }, { prompt: raw, roll }, [], null, () => 2);
    if (!press) throw new Error('Expected the current draft');
    expect(press.next.locks).toEqual(roll.locks);
    previous = sentence.text;
    roll = press.next;
  }
});

test('one choice and a deliberately locked word each allow identical presses', () => {
  const only = { ...lib, variableLists: [{ ...list, options: list.options.slice(0, 1) }] };
  for (const [data, pins] of [[only, {}], [lib, { weather: 'option-0' }]] as const) {
    const roll = rollFromPins(body, null, 10, pins);
    const sentence = resolveSentence(body, data, roll);
    const press = commitRoll({ body, roll, sentence }, { prompt: body, roll }, [], null);
    if (!press) throw new Error('Expected the current draft');
    expect(resolveSentence(body, data, press.next).text).toBe(press.text);
  }
});
