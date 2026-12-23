import { expect, test } from 'bun:test';
import { batches } from '../../../e2e/studio/fixture';
import { promptLead } from './promptLead';

const example = batches.map(batch => batch.prompt).join('. ');
const long = example.repeat(24);
test('short sentences stay whole, longer ones prefer a complete thought', () => {
  for (const length of [0, 60, 80, 81, 120, 190, 191, 600, 2000, 6000]) {
    const prompt = long.slice(0, length);
    const { lead, rest, caption } = promptLead(prompt);
    expect(lead + rest).toBe(prompt);
    expect(caption).toBe(false);
    expect(lead).toBe(length <= 80 ? prompt : String(batches[0]?.prompt) + '.');
  }
});

test('a caption is a display projection, other objects and malformed captions stay literal', () => {
  const scene = { background: 'Sky', elements: [{ type: 'obj', desc: 'Moon' }] };
  const full = { high_level_description: '  The moon rises. ', compositional_deconstruction: scene };
  expect(promptLead(JSON.stringify(full))).toEqual({ lead: full.high_level_description, rest: '', caption: true });
  for (const raw of ['{', '{{var::lighting}}', '["title"]', '{"high_level_description":"metadata"}',
    JSON.stringify({ ...full, high_level_description: ' ' }), JSON.stringify({ ...full, high_level_description: 1 }),
    JSON.stringify({ ...full, compositional_deconstruction: null }), JSON.stringify({ text: long })]) {
    const result = promptLead(raw);
    expect(result.caption).toBe(false);
    expect(result.lead + result.rest).toBe(raw);
  }
  const caption = promptLead(JSON.stringify({ ...full, high_level_description: long }));
  expect(caption.rest.length).toBeGreaterThan(0);
  expect(caption.lead + caption.rest).toBe(long);
});

test('prefer clause breaks outside quotes and never split a token', () => {
  const clause = 'A quiet coastal observatory at dusk,';
  expect(promptLead(clause + ' warm mist '.repeat(60)).lead).toBe(clause);
  for (const token of ['{{random::warm windows::cold mist}}', '“warm windows, cold mist”', '(warm windows, cold mist)']) {
    const prompt = 'a '.repeat(36) + token + long;
    const { lead, rest } = promptLead(prompt);
    expect(rest.trimStart().startsWith(token)).toBe(true);
    expect(lead + rest).toBe(prompt);
  }
});

test('word, unbroken text and non-Latin fallbacks preserve every code point', () => {
  for (const prompt of ['光と影。'.repeat(80), '🌒'.repeat(600), '  '.repeat(200), 'بقرب البحر '.repeat(60), 'light '.repeat(1000)]) {
    const { lead, rest } = promptLead(prompt);
    expect(lead + rest).toBe(prompt);
    expect(lead.isWellFormed()).toBe(true);
    expect(rest.isWellFormed()).toBe(true);
  }
  expect(promptLead('光と影。'.repeat(80)).lead.length).toBeLessThan(35);
});

test('inch marks and unmatched punctuation leave later boundaries available', () => {
  for (const opening of [`A 5'10" woman standing by a window,`, 'A coastal [observatory at dusk,', 'An open "window on the coast,']) {
    const prompt = opening + ' warm mist '.repeat(60);
    const { lead, rest } = promptLead(prompt);
    expect(lead).toBe(opening);
    expect(lead + rest).toBe(prompt);
  }
});

test('ASCII punctuation inside numbers and times stays in the opening phrase', () => {
  for (const token of ['2,000', '10:45']) {
    const prompt = 'An aerial photograph of ' + token + ' paper lanterns drifting over a dark lake while people watch from the shore';
    const { lead, rest } = promptLead(prompt);
    expect(lead).toContain(token);
    expect(lead + rest).toBe(prompt);
  }
  expect(promptLead('海辺の小さな天文台から見る満月、' + '星空'.repeat(60)).lead).toBe('海辺の小さな天文台から見る満月、');
});

test('a closing mark just beyond the lead budget stays with its sentence', () => {
  const opening = '夕暮れの海辺に立つ古い天文台と遠くの町の明かりを背にした女性の姿';
  for (const mark of ['。', '！', '？', '、', '，']) {
    const prompt = opening + mark + '暖かな窓の光が静かな海面に映っている';
    const { lead, rest } = promptLead(prompt);
    expect(lead).toBe(opening + mark);
    expect(lead + rest).toBe(prompt);
  }
});
