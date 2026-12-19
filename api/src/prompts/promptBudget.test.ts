import { describe, expect, test } from 'bun:test';
import { MAX_PROMPT_CHARS } from '@atelier/shared';
import {
  countPromptWords,
  KREA_MIN_PER_SLOT_WORDS,
  KREA_PROMPT_CONDENSE_TRIGGER_WORDS,
  KREA_PROMPT_PER_EXTRA_SUBJECT_WORDS,
  KREA_PROMPT_WORD_BUDGET,
  MOSS_PROMPT_MAX_WORDS,
  MOSS_PROMPT_PER_EXTRA_SUBJECT_WORDS,
  MOSS_PROMPT_SCENE_FROM_WORDS,
  MOSS_PROMPT_SINGLE_SUBJECT_WORDS,
  MOSS_PROMPT_TWO_SUBJECT_WORDS,
  promptCharBudgetForModel,
  promptMinPerSlotWordsForModel,
  promptNeedsCondensationForModel,
  promptNeedsExpansionForModel,
  promptWordBudgetForModel,
} from './promptBudget';

describe('prompt budgets', () => {
  test('applies the measured Krea ceiling only to Krea targets', () => {
    expect(KREA_PROMPT_WORD_BUDGET).toBe(200);
    expect(KREA_PROMPT_CONDENSE_TRIGGER_WORDS).toBe(270);
    expect(KREA_PROMPT_PER_EXTRA_SUBJECT_WORDS).toBe(120);
    expect(promptWordBudgetForModel('krea-2-gonzalomo')).toBe(200);
    expect(promptCharBudgetForModel('krea-2-gonzalomo')).toBe(1200);

    for (const modelId of ['gemini-3-pro-image-preview', 'gpt-image-2.6-sunburst', 'moss-base', 'ideogram-4-6', 'other-model']) {
      expect(promptWordBudgetForModel(modelId)).toBeNull();
      expect(promptCharBudgetForModel(modelId)).toBe(MAX_PROMPT_CHARS);
    }
  });

  test('gives MOSS writers long bands that bound nothing and fit the character cap', () => {
    expect(MOSS_PROMPT_SCENE_FROM_WORDS).toBe(300);
    expect(MOSS_PROMPT_SINGLE_SUBJECT_WORDS).toBe(450);
    expect(MOSS_PROMPT_TWO_SUBJECT_WORDS).toBe(560);
    expect(MOSS_PROMPT_PER_EXTRA_SUBJECT_WORDS).toBe(120);
    // Three people reach 680 words and four 800: both under the ceiling.
    expect(MOSS_PROMPT_TWO_SUBJECT_WORDS + 2 * MOSS_PROMPT_PER_EXTRA_SUBJECT_WORDS).toBeLessThanOrEqual(MOSS_PROMPT_MAX_WORDS);
    // At ~6.5 characters a word the ceiling stays inside the cap the app enforces.
    expect(MOSS_PROMPT_MAX_WORDS).toBe(850);
    expect(MOSS_PROMPT_MAX_WORDS * 6.5).toBeLessThan(MAX_PROMPT_CHARS);
    // A band is a length to aim for: no MOSS prompt is condensed for its word count.
    const long = Array.from({ length: MOSS_PROMPT_MAX_WORDS }, () => 'word').join(' ');
    expect(promptNeedsCondensationForModel('moss-base', long)).toBe(false);
    expect(promptWordBudgetForModel('moss-base')).toBeNull();
  });

  test('keeps Krea fills usable when static prose already overruns the budget', () => {
    // The "Famous" row carries ~1568 chars of literal static prose across four
    // slots, so the per-slot share goes negative and lands on the floor.
    const staticLength = 1568;
    const slots = 4;
    const share = Math.floor((promptCharBudgetForModel('krea-2-gonzalomo') - staticLength) / slots / 6);
    expect(share).toBeLessThan(0);
    expect(Math.max(promptMinPerSlotWordsForModel('krea-2-gonzalomo'), share)).toBe(KREA_MIN_PER_SLOT_WORDS);
    // Non-Krea targets keep the original floor.
    expect(promptMinPerSlotWordsForModel('gpt-image-2.6-sunburst')).toBe(8);
  });

  test('marks short MOSS and H3 Image prompts for expansion and no other family', () => {
    const short = 'an adult woman reading by a window';
    const sixty = Array.from({ length: 60 }, () => 'word').join(' ');
    for (const modelId of ['moss-base', 'minimax-h3-image']) {
      expect(promptNeedsExpansionForModel(modelId, short)).toBe(true);
      expect(promptNeedsExpansionForModel(modelId, sixty)).toBe(false);
    }
    for (const modelId of ['krea-2-gonzalomo', 'gpt-image-2.6-sunburst', 'gemini-3-pro-image-preview', 'other-model']) {
      expect(promptNeedsExpansionForModel(modelId, short)).toBe(false);
    }
    // Only H3 Image reads pictures: a named picture keeps its short prompt.
    expect(promptNeedsExpansionForModel('minimax-h3-image', 'recolour <Picture 1>', 1)).toBe(false);
    expect(promptNeedsExpansionForModel('moss-base', 'recolour <Picture 1>', 1)).toBe(true);
    // A MOSS layout is one JSON object and renders as written, however short.
    const layout = '{"summary":"Two friends.","items":[{"slot":"left","caption":"One."},{"slot":"right","caption":"Two."}]}';
    expect(promptNeedsExpansionForModel('moss-base', layout)).toBe(false);
    expect(promptNeedsExpansionForModel('minimax-h3-image', layout)).toBe(true);
  });

  test('marks an Ideogram prompt for caption conversion exactly when it is not a caption, at any length', () => {
    const caption = JSON.stringify({
      compositional_deconstruction: { background: 'A wall.', elements: [{ type: 'obj', desc: 'A cup.' }] },
    });
    const edit = JSON.stringify({ instruction_caption: { high_level_instruction: 'Make the cup in image 1 blue' } });
    const long = Array.from({ length: 400 }, () => 'word').join(' ');
    for (const prose of ['a cup', long]) {
      expect(promptNeedsExpansionForModel('ideogram-4-6', prose)).toBe(true);
      expect(promptNeedsExpansionForModel('ideogram-4-6', prose, 2)).toBe(true);
    }
    for (const written of [caption, edit]) {
      expect(promptNeedsExpansionForModel('ideogram-4-6', written)).toBe(false);
      expect(promptNeedsExpansionForModel('ideogram-4-6', written, 1)).toBe(false);
    }
    expect(promptNeedsCondensationForModel('ideogram-4-6', long)).toBe(false);
  });

  test('counts whitespace-delimited words while ignoring empty tokens', () => {
    expect(countPromptWords('  one\n two\tthree   ')).toBe(3);
    expect(countPromptWords(' \n\t ')).toBe(0);
  });
});
