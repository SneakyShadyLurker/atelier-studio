import { expect, test } from 'bun:test';
import type { TagDimension, VariableList } from '@atelier/shared';
import { buildSweepRolls } from './buildSweepRolls';
import { commitRoll } from './commitRoll';
import { resolveSentence, type Sentence } from './sentence';
import { chooseWord, evaluateWord, stepChoice } from './wordChoice';
import { rollFromPins } from './wordLocks';

const dimensions: TagDimension[] = [{
  id: 'mood', name: 'Mood', tags: ['bright', 'dark'].map((label, sortOrder) => ({
    id: label, dimensionId: 'mood', label, sortOrder,
  })),
}];
function list(name: string, values: string[], tags: string[] = []): VariableList {
  return {
    id: name, name, createdAt: 0, updatedAt: 0, sortOrder: 0,
    options: values.map((value, i) => ({
      id: value, listId: name, value, sortOrder: i, weight: i === 3 ? 0 : 1, tagIds: tags.slice(i, i + 1),
    })),
  };
}
const lights = list('light', ['dawn', 'night', 'snow', 'manual'], ['bright', 'dark', 'bright']);
const subject = list('subject', ['sun', 'moon'], ['bright', 'dark']);
const lib = { dimensions, variableLists: [lights, subject, list('place', ['by a lake', 'on a hill', 'in town'])] };
const body = '{{var::light}} {{var::subject}} {{var::place}}';
function first(sentence: Sentence) {
  const part = sentence.parts[0];
  if (part?.kind !== 'word') throw new Error('Expected the opening word');
  return part;
}

test('step only through coherent values, wrap and include explicit manual choices', () => {
  const roll = rollFromPins(body, null, 2, { subject: 'sun' });
  const sentence = resolveSentence(body, lib, roll);
  const light = first(sentence);
  const options = evaluateWord(light, sentence, lib);
  expect(options[1]?.blockedBy?.optionId).toBe('sun');
  expect(stepChoice(options, 'dawn', 1)?.id).toBe('snow');
  expect(stepChoice(options, 'dawn', -1)?.id).toBe('manual');
  expect(stepChoice(options, 'manual', 1)?.id).toBe('dawn');
  expect(chooseWord(roll, sentence, light, 'night', lib)).toBe(roll);
});

test('hold other words through a step and an unlock, then release them at Generate', () => {
  for (let seed = 1; seed <= 30; seed++) {
    const roll = rollFromPins(body, null, seed, {});
    const original = resolveSentence(body, lib, roll);
    const chosen = chooseWord(roll, original, first(original), 'manual', lib);
    const locked = resolveSentence(body, lib, chosen);
    expect(locked.text).toBe('manual' + original.text.slice(first(original).text.length));
    expect(first(locked).locked).toBe(true);
    expect(chosen.locks).toHaveLength(1);
    const unlocked = chooseWord(chosen, locked, first(locked), null, lib);
    const sentence = resolveSentence(body, lib, unlocked);
    expect(sentence.text).toBe(locked.text);
    expect(first(sentence).locked).toBe(false);
    const press = commitRoll({ body, sentence, roll: unlocked }, { prompt: body, roll: unlocked }, [], null);
    if (!press) throw new Error('Expected a press');
    expect(press.next.held).toBeUndefined();
    expect(first(resolveSentence(body, lib, press.next)).text).not.toBe('manual');
  }
});

test('a hand pick can displace an unlocked conflicting word', () => {
  const roll = rollFromPins(body, null, 3, {});
  const sentence = resolveSentence(body, lib, roll);
  const next = sentence.text.includes('sun') ? 'night' : 'dawn';
  const chosen = chooseWord(roll, sentence, first(sentence), next, lib);
  expect(resolveSentence(body, lib, chosen).text).toStartWith(next === 'night' ? 'night moon' : 'dawn sun');
});

test('one of each uses displayed values, explicit blanks and only genuine template records', () => {
  const raw = body + ' in {{ai-fill: season}}';
  const lists = [lights, subject, list('place', ['{{var::light}}'])];
  const pins = { 'light#0': 'dawn', 'subject#0': 'sun', 'place#0': '{{var::light}}' };
  for (const templateId of [null, 'template']) {
    const result = buildSweepRolls({ body: raw, templateId }, lists, dimensions, pins, 'light#0', 2);
    expect(result.labels).toEqual(['dawn', 'snow']);
    expect(result.rolls).toHaveLength(2);
    for (const [i, roll] of result.rolls.entries()) {
      const prefix = String(result.labels[i]) + ' sun {{var::light}} in ';
      expect(roll.text).toBe(prefix + '{{ai-fill: season}}');
      expect(roll.resolved).toEqual({ instructions: ['season'], staticSegments: [prefix, ''] });
      expect(roll.provenance?.templateId).toBe(templateId ?? undefined);
    }
  }
});
