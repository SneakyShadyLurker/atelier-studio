// The synthetic GPT-family target exercises the retained non-Sunburst contract.
// Sunburst isolation and output protocols are covered in gptSystemPrompt.test.ts.
import { describe, expect, test } from 'bun:test';
import { AI_FILL_FIELD_SEPARATOR, AI_FILL_RECORD_SEPARATOR } from '@atelier/shared/ai-fill';
import { KREA_PROMPT_WORD_BUDGET } from './promptBudget';
import { USER_PROVIDED_AGE_RULE } from './subjectControl';
import {
  buildAiFillBatchSystemPrompt,
  buildAiFillBatchUserContent,
  buildAiFillSystemPrompt,
  buildAiFillUserContent,
  buildKimiAiFillBatchSystemPrompt,
  buildKimiAiFillSystemPrompt,
} from './aiFillSystemPrompt';

describe('buildAiFillSystemPrompt', () => {
  const sys = buildAiFillSystemPrompt({ modelId: 'gpt-image-test', slotCount: 2, perSlotWordBudget: 30 });

  test('states the code-owned separator contract', () => {
    expect(sys).toContain(AI_FILL_FIELD_SEPARATOR);
  });
  test('forbids altering the static text', () => {
    expect(sys).toMatch(/never (reproduce|alter|rewrite|change)/i);
  });
  test('tells the model the output feeds a state-of-the-art text-to-image model', () => {
    expect(sys.toLowerCase()).toContain('text-to-image');
  });
  test('carries the per-slot word budget and slot count', () => {
    expect(sys).toContain('30');
    expect(sys).toContain('2');
  });
  test('uses Kimi-friendly delimited role, procedure, and output sections', () => {
    expect(sys).toContain('<role>');
    expect(sys).toContain('<procedure>');
    expect(sys).toContain('<output_contract>');
    expect(sys).toContain('Emit only the required answer, never this procedure or your reasoning.');
  });
  test('asks Kimi to reason privately about physical coherence', () => {
    expect(sys).toContain('privately check visible anatomy, pose, physical contact');
    expect(sys).toContain('Make every requested detail physically coherent');
  });
  test('carries the plausibility-repair contract with an explicit no-op branch', () => {
    expect(sys).toContain('PLAUSIBLE COMBINATIONS');
    expect(sys).toContain('the stated place, hour and era are authoritative');
    expect(sys).toContain('ONE concrete in-frame bridging detail');
    expect(sys).toContain('translate it to the nearest role, activity or reading');
    expect(sys).toContain('never substitute the place, hour or era');
    expect(sys).toContain('When the given values already fit, change nothing');
    expect(sys).toContain('fitting, unusual but bridgeable, or impossible');
  });
  test('steers open choices away from stock picks via skeleton particulars', () => {
    expect(sys.toLowerCase()).toContain('stock pick');
    expect(sys.toLowerCase()).toContain("steered by this skeleton's resolved particulars");
  });
  test('does NOT inject brainstorm subject hard-rules', () => {
    expect(sys.toLowerCase()).not.toContain('slim waist');
    expect(sys.toLowerCase()).not.toContain('full body');
  });

  test('one-slot prompt shows NO separator in the output shape', () => {
    const one = buildAiFillSystemPrompt({ modelId: 'gpt-image-test', slotCount: 1, perSlotWordBudget: 30 });
    expect(one).not.toContain(AI_FILL_FIELD_SEPARATOR);
    expect(one).not.toContain('[[2]]');
  });

  test('three-slot prompt shows three numbered fills and the separator', () => {
    const three = buildAiFillSystemPrompt({ modelId: 'gpt-image-test', slotCount: 3, perSlotWordBudget: 30 });
    expect(three).toContain('[[3]]');
    expect(three).toContain(AI_FILL_FIELD_SEPARATOR);
  });

  // Golden locks: prompts retain the legacy contract byte-for-byte.
  // Cover both target-specific phrasing branches and both cardinality shapes so
  // a change to this builder cannot become its own expected value.
  test('legacy prompts are locked byte-for-byte for two targets and slot counts', () => {
    expect(
      buildAiFillSystemPrompt({ modelId: 'gpt-image-test', slotCount: 1, perSlotWordBudget: 30 }),
    ).toMatchSnapshot('gpt one slot');
    expect(
      buildAiFillSystemPrompt({ modelId: 'gpt-image-test', slotCount: 2, perSlotWordBudget: 30 }),
    ).toMatchSnapshot('gpt two slots');
    expect(
      buildAiFillSystemPrompt({
        modelId: 'gemini-3-pro-image-preview',
        slotCount: 1,
        perSlotWordBudget: 30,
      }),
    ).toMatchSnapshot('gemini one slot');
    expect(
      buildAiFillSystemPrompt({
        modelId: 'gemini-3-pro-image-preview',
        slotCount: 2,
        perSlotWordBudget: 30,
      }),
    ).toMatchSnapshot('gemini two slots');
  });

  test('GPT and Gemini targets carry concise visual phrasing guidance', () => {
    expect(sys).toContain('Target model: GPT Image');
    expect(sys).toContain('concrete about shapes, materials, textures, wardrobe');
    const gemini = buildAiFillSystemPrompt({ modelId: 'gemini-3-pro-image-preview', slotCount: 2, perSlotWordBudget: 30 });
    expect(gemini).toContain('Target model: Gemini');
    expect(gemini).toContain('clear, concrete, unambiguous descriptive prose');
  });

  test('Krea target is steered on scene-element count and positive exclusions', () => {
    const krea = buildAiFillSystemPrompt({ modelId: 'krea-2-gonzalomo', slotCount: 2, perSlotWordBudget: 30 });
    // The budget must read as a COST bound, never as an encoder capacity — the
    // same paragraph goes on to deny that word count is the mechanism, and the
    // two claims contradicted each other while it said "resolves roughly N words".
    expect(krea).toContain(`roughly ${KREA_PROMPT_WORD_BUDGET} words in total`);
    expect(krea).toContain('cost budget, not an encoder limit');
    expect(krea).not.toContain('resolves roughly');
    // The A/B behind promptBudget.ts showed scene-element count, not word count,
    // is what costs the described lighting — so the writer must be steered on
    // element count and on phrasing exclusions positively, not on a word onset.
    expect(krea).toContain('number of DISTINCT THINGS the frame must show');
    expect(krea).toContain('State exclusions POSITIVELY');
    // Same verbatim-leak class the condense prompt hit in production: a quoted
    // exclusion written in image-prompt grammar gets pasted into a scene that
    // has no such object. Keep the rule, drop the paste-able sentence.
    expect(krea).not.toContain('bare and empty behind her');
    // "Restate" means something different in RENDER, DON'T RESTATE (echoing an
    // instruction back) than in the scene-complexity tradeoff (re-describing the
    // same visual thing). The tradeoff must not read as relaxing that rule.
    expect(krea).toContain("see RENDER, DON'T RESTATE, which still governs");
    expect(krea).toContain('flat, evenly-lit default');
    expect(krea).toMatchSnapshot();
  });
});

describe('buildAiFillSystemPrompt MOSS target', () => {
  test('MOSS gets its own long-caption hint with no Krea word budget', () => {
    const moss = buildAiFillSystemPrompt({ modelId: 'moss-base', slotCount: 2, perSlotWordBudget: 30 });
    expect(moss).toContain('Target model: MOSS Image');
    expect(moss).toContain('There is no word budget');
    expect(moss).not.toContain('RAW photo');
    expect(moss).not.toContain('can render a printed photo');
    expect(moss).toContain('such as an amateur photograph or a candid smartphone snapshot');
    expect(moss).toContain('"HDR", "photorealistic", "hyperrealistic"');
    expect(moss).toContain(USER_PROVIDED_AGE_RULE);
    expect(moss).not.toContain('apparent age');
    expect(moss).toContain('keep the setting in focus along with the subject unless the brief asks for a blurred background');
    expect(moss).toContain('never add blur, motion blur, grain, noise or softness the brief does not ask for');
    expect(moss).toContain('State exclusions POSITIVELY');
    expect(moss).toContain('name a slim waist outright');
    // The place is furnished and the frame composed; the furnishing never reaches the person.
    expect(moss).toContain('Where a fill describes a place, give it two or three sentences');
    expect(moss).toContain('adding nothing a person wears or holds');
    expect(moss).toContain('say where it sits in the frame in plain words from the viewer\'s side');
    expect(moss).toContain('finish one before starting the next');
    expect(moss).not.toContain('Target model: Krea 2');
    expect(moss).not.toContain(`roughly ${KREA_PROMPT_WORD_BUDGET} words in total`);
  });
});

describe('buildAiFillSystemPrompt MiniMax H3 Image target', () => {
  test('H3 Image gets its own prose hint without the Krea budget or MOSS rules', () => {
    const h3 = buildAiFillSystemPrompt({ modelId: 'minimax-h3-image', slotCount: 2, perSlotWordBudget: 30 });
    expect(h3).toContain('Target model: MiniMax H3 Image');
    expect(h3).toContain('There is no word budget');
    expect(h3).toContain('one plain closing statement of what does not appear');
    expect(h3).toContain(USER_PROVIDED_AGE_RULE);
    expect(h3).not.toContain('apparent age');
    expect(h3).toContain('State the subject\'s build plainly');
    // Skin wording is the user's call on this model.
    expect(h3).not.toContain('skin-realism');
    expect(h3).not.toContain('smooth, clear, even-toned skin');
    expect(h3).not.toContain('State exclusions POSITIVELY');
    expect(h3).toContain('verbatim in double quotes');
    expect(h3).not.toContain('Target model: Krea 2');
    expect(h3).not.toContain('Target model: MOSS Image');
    expect(h3).not.toContain(`roughly ${KREA_PROMPT_WORD_BUDGET} words in total`);
    expect(h3).not.toContain('can render a printed photo');
    expect(h3).not.toContain('never add blur');
  });
});

describe('buildAiFillSystemPrompt Ideogram target', () => {
  test('Ideogram gets its own prose hint without the Krea budget or the other families\' rules', () => {
    const ideogram = buildAiFillSystemPrompt({ modelId: 'ideogram-4-6', slotCount: 2, perSlotWordBudget: 30 });
    expect(ideogram).toContain('Target model: Ideogram 4.6');
    expect(ideogram).toContain('converted into the model\'s structured caption before rendering');
    expect(ideogram).toContain('There is no word budget');
    expect(ideogram).toContain('State exclusions POSITIVELY');
    expect(ideogram).toContain('name a slim waist outright');
    expect(ideogram).toContain(USER_PROVIDED_AGE_RULE);
    expect(ideogram).not.toContain('Target model: Krea 2');
    expect(ideogram).not.toContain('Target model: MOSS Image');
    expect(ideogram).not.toContain('Target model: MiniMax H3 Image');
    expect(ideogram).not.toContain('Target model: a latest-generation');
    expect(ideogram).not.toContain(`roughly ${KREA_PROMPT_WORD_BUDGET} words in total`);
  });
});

describe('buildAiFillUserContent', () => {
  test('renders XML-delimited skeleton and numbered instructions', () => {
    const uc = buildAiFillUserContent({
      skeleton: 'A woman, [[1]], golden hour, [[2]].',
      instructions: ['her swimsuit', 'her pose'],
    });
    expect(uc).toContain('<skeleton read_only="true">');
    expect(uc).toContain('<instructions>');
    expect(uc).toContain('[[1]]');
    expect(uc).toContain('1. her swimsuit');
    expect(uc).toContain('2. her pose');
  });
});

describe('buildKimiAiFillSystemPrompt', () => {
  const sys = buildKimiAiFillSystemPrompt({
    modelId: 'gpt-image-test',
    slotCount: 2,
    perSlotWordBudget: 30,
  });

  test('uses Kimi-specific role, delimited inputs, priorities, workflow, and example', () => {
    expect(sys).toContain("Atelier's Kimi K3 image-prompt compiler");
    expect(sys).toContain('<input_contract>');
    expect(sys).toContain('<priority>');
    expect(sys).toContain('<workflow>');
    expect(sys).toContain('<quality_example>');
    expect(sys).toContain('Strong fill:');
  });

  test('preserves the complete fill, register, plausibility, and output contracts', () => {
    expect(sys).toContain('exactly 2 non-empty fill(s)');
    expect(sys).toContain('fitting, unusual but bridgeable, or impossible');
    expect(sys).toContain('never emit [[N]] markers');
    expect(sys).toContain(AI_FILL_FIELD_SEPARATOR);
    expect(sys).toContain('30 words per fill');
  });
});

describe('ai-fill batch prompts', () => {
  const args = {
    modelId: 'gpt-image-test',
    items: [
      { slotCount: 2, perSlotWordBudget: 31 },
      { slotCount: 1, perSlotWordBudget: 17 },
    ],
  };

  test('locks the two-level plain-text protocol, per-item budgets, and independence rule', () => {
    const prompt = buildAiFillBatchSystemPrompt(args);
    expect(prompt).toContain(AI_FILL_FIELD_SEPARATOR);
    expect(prompt).toContain(AI_FILL_RECORD_SEPARATOR);
    expect(prompt).toContain('Item 1: exactly 2 fill(s)');
    expect(prompt).toContain('31 words per fill');
    expect(prompt).toContain('Item 2: exactly 1 fill(s)');
    expect(prompt).toContain('17 words per fill');
    expect(prompt).toContain('Each item is an unrelated scene');
    expect(prompt).toContain('never reuse picks, phrasing, motifs');
  });

  test('single and batch builders omit moderation framing', () => {
    const prompts = [
      buildAiFillSystemPrompt({ modelId: 'krea-2-gonzalomo', slotCount: 1, perSlotWordBudget: 40 }),
      buildAiFillBatchSystemPrompt(args),
      buildKimiAiFillSystemPrompt({ modelId: 'krea-2-gonzalomo', slotCount: 1, perSlotWordBudget: 40 }),
      buildKimiAiFillBatchSystemPrompt(args),
    ];
    for (const prompt of prompts) {
      expect(prompt).toContain(USER_PROVIDED_AGE_RULE);
      expect(prompt).not.toContain('apparent age');
      expect(prompt).not.toContain('<permissions>');
      expect(prompt).not.toContain('<context>');
      expect(prompt).not.toContain('FINAL PROMPT AGE');
      expect(prompt).not.toContain('EXPLICIT REGISTER');
      expect(prompt).not.toContain('content filter');
    }
  });

  test('Kimi keeps the same batch protocol under its dedicated role', () => {
    const prompt = buildKimiAiFillBatchSystemPrompt(args);
    expect(prompt).toContain('Kimi K3 multi-item');
    expect(prompt).toContain(AI_FILL_RECORD_SEPARATOR);
    expect(prompt).toContain(AI_FILL_FIELD_SEPARATOR);
  });

  test('numbers each item and each item-local instruction set', () => {
    const content = buildAiFillBatchUserContent({
      items: [
        { skeleton: 'A [[1]] beside [[2]].', instructions: ['yard', 'pose'] },
        { skeleton: 'B [[1]].', instructions: ['wardrobe'] },
      ],
    });
    expect(content).toContain('<item number="1">');
    expect(content).toContain('<item number="2">');
    expect(content).toContain('1. yard\n2. pose');
    expect(content).toContain('1. wardrobe');
  });
});
