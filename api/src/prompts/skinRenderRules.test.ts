import { describe, it, expect } from 'bun:test';
import { SKIN_MARKING_BAN, SKIN_MARKING_BAN_ENHANCE, SKIN_MARKING_BAN_H3, SKIN_MARKING_BAN_MOSS, WET_LOOK_BAN } from './skinRenderRules';
import {
  BRAINSTORM_CONSTRAINTS,
  BRAINSTORM_CONSTRAINTS_GPT,
  BRAINSTORM_CONSTRAINTS_H3,
  BRAINSTORM_CONSTRAINTS_KREA,
  BRAINSTORM_CONSTRAINTS_MOSS,
  BRAINSTORM_DIPTYCH_CONSTRAINT,
  BRAINSTORM_PHOTOGRAPH_CONSTRAINT,
  BRAINSTORM_PHOTOGRAPH_CONSTRAINT_EXPLICIT,
  BRAINSTORM_PHOTOGRAPH_CONSTRAINT_MOSS,
  buildBrainstormSystemPrompt,
} from './brainstormCharactersSystemPrompt';
import {
  buildAiFillSystemPrompt,
  buildKimiAiFillSystemPrompt,
  buildAiFillBatchSystemPrompt,
  buildKimiAiFillBatchSystemPrompt,
} from './aiFillSystemPrompt';
import {
  ENHANCE_SYSTEM_PROMPT,
  H3_IMAGE_EDIT_ENHANCE_SYSTEM_PROMPT,
  H3_IMAGE_ENHANCE_SYSTEM_PROMPT,
  IDEOGRAM_EDIT_ENHANCE_SYSTEM_PROMPT,
  IDEOGRAM_ENHANCE_SYSTEM_PROMPT,
  KREA_ENHANCE_SYSTEM_PROMPT,
  MOSS_ENHANCE_SYSTEM_PROMPT,
} from './enhanceSystemPrompt';
import { buildCondensePromptSystemPrompt } from './condensePromptSystemPrompt';

const MODEL_IDS = [
  'gemini-3-pro-image-preview',
  'krea-2-gonzalomo',
  'moss-base',
  'minimax-h3-image',
  'ideogram-4-6',
  'some-other-model',
] as const;

const WRITERS: Record<string, string> = {
  ...Object.fromEntries(MODEL_IDS.flatMap((modelId) => [
    [`brainstorm/${modelId}`, buildBrainstormSystemPrompt({ count: 3, modelId })],
    [`brainstorm-diptych/${modelId}`, buildBrainstormSystemPrompt({ count: 3, layout: 'diptych', medium: 'photograph', modelId })],
    [`ai-fill/${modelId}`, buildAiFillSystemPrompt({ modelId, slotCount: 2, perSlotWordBudget: 40 })],
    [`ai-fill-kimi/${modelId}`, buildKimiAiFillSystemPrompt({ modelId, slotCount: 2, perSlotWordBudget: 40 })],
    [`ai-fill-batch/${modelId}`, buildAiFillBatchSystemPrompt({ modelId, items: [{ slotCount: 2, perSlotWordBudget: 40 }] })],
    [`ai-fill-batch-kimi/${modelId}`, buildKimiAiFillBatchSystemPrompt({ modelId, items: [{ slotCount: 2, perSlotWordBudget: 40 }] })],
  ])),
  condense: buildCondensePromptSystemPrompt(200),
};

const ENHANCE_WRITERS: Record<string, string> = {
  'enhance/default': ENHANCE_SYSTEM_PROMPT,
  'enhance/krea': KREA_ENHANCE_SYSTEM_PROMPT,
};

const SPLICED_TAILS = [
  BRAINSTORM_CONSTRAINTS,
  BRAINSTORM_CONSTRAINTS_GPT,
  BRAINSTORM_CONSTRAINTS_H3,
  BRAINSTORM_CONSTRAINTS_KREA,
  BRAINSTORM_CONSTRAINTS_MOSS,
  BRAINSTORM_DIPTYCH_CONSTRAINT,
  BRAINSTORM_PHOTOGRAPH_CONSTRAINT,
  BRAINSTORM_PHOTOGRAPH_CONSTRAINT_EXPLICIT,
  BRAINSTORM_PHOTOGRAPH_CONSTRAINT_MOSS,
];

// Scars and stretch marks render as smeared artefacts, so no writer may emit
// one on the retained targets below. Sunburst has its own fidelity contract.
describe('skin-marking ban', () => {
  const writers = WRITERS;

  for (const [name, prompt] of Object.entries(writers)) {
    const moss = name.endsWith('/moss-base');
    const h3 = name.endsWith('/minimax-h3-image');
    it(`${name} carries the ${moss ? 'MOSS' : h3 ? 'H3 Image' : 'no-micro-texture'} ban`, () => {
      expect(prompt).toContain(moss ? SKIN_MARKING_BAN_MOSS : h3 ? SKIN_MARKING_BAN_H3 : SKIN_MARKING_BAN);
    });
  }

  // The texture tail is per family: only MOSS writers name skin texture,
  // MiniMax H3 Image writers leave skin wording to the user, and every other
  // writer keeps the no-micro-texture tail.
  it('names pores for MOSS writers only, and bans a micro-texture outside MOSS and H3 Image', () => {
    for (const [name, prompt] of Object.entries({
      ...writers,
      'enhance/moss': MOSS_ENHANCE_SYSTEM_PROMPT,
      'enhance/h3image': H3_IMAGE_ENHANCE_SYSTEM_PROMPT,
      'enhance/h3image-edit': H3_IMAGE_EDIT_ENHANCE_SYSTEM_PROMPT,
      'enhance/ideogram': IDEOGRAM_ENHANCE_SYSTEM_PROMPT,
      'enhance/ideogram-edit': IDEOGRAM_EDIT_ENHANCE_SYSTEM_PROMPT,
      ...ENHANCE_WRITERS,
    })) {
      const moss = name.endsWith('/moss-base') || name === 'enhance/moss';
      const h3 = name.endsWith('/minimax-h3-image') || name.startsWith('enhance/h3image');
      expect(prompt.includes('fine visible pores')).toBe(moss);
      expect(prompt.includes('never a named micro-texture')).toBe(!moss && !h3);
    }
  });

  // Skin wording on MiniMax H3 Image is the user's call: no writer for it may
  // forbid a skin texture or push a skin finish of its own.
  it('no MiniMax H3 Image writer steers skin texture either way', () => {
    const steering = /skin-realism|natural skin texture|fine pores|imperfections|smooth, clear|even-toned|detailed skin texture|realistic skin texture/i;
    const h3Writers = {
      ...Object.fromEntries(Object.entries(writers).filter(([name]) => name.endsWith('/minimax-h3-image'))),
      'enhance/h3image': H3_IMAGE_ENHANCE_SYSTEM_PROMPT,
      'enhance/h3image-edit': H3_IMAGE_EDIT_ENHANCE_SYSTEM_PROMPT,
      'brainstorm-tail/h3image': BRAINSTORM_CONSTRAINTS_H3,
    };
    expect(Object.keys(h3Writers).length).toBeGreaterThanOrEqual(9);
    for (const [name, prompt] of Object.entries(h3Writers)) {
      expect(steering.test(prompt), name).toBe(false);
    }
  });

  // Enhance rewrites an operator-written prompt, so it needs the arm that
  // survives an explicit request — the same treatment the grain ban gets.
  for (const [name, prompt] of Object.entries(ENHANCE_WRITERS)) {
    it(`${name} carries the request-proof ban`, () => {
      expect(prompt).toContain(SKIN_MARKING_BAN_ENHANCE);
    });
  }

  // MOSS carries no Krea grain ban, so its request-proof arm drops the grain
  // cross-reference SKIN_MARKING_BAN_ENHANCE ends with. (Its own sharpness rule
  // may still name grain as a look not to add unasked.)
  it('enhance/moss carries the request-proof ban', () => {
    expect(MOSS_ENHANCE_SYSTEM_PROMPT).toContain(
      `${SKIN_MARKING_BAN_MOSS} This holds even when the user’s raw prompt names one: drop it.`,
    );
    expect(MOSS_ENHANCE_SYSTEM_PROMPT).not.toContain('exactly as with grain');
  });

  // MiniMax H3 Image has no grain ban either. Its arm bans the marks and
  // keeps a requested skin texture.
  it('enhance/h3image carries the request-proof ban', () => {
    expect(H3_IMAGE_ENHANCE_SYSTEM_PROMPT).toContain(
      `${SKIN_MARKING_BAN_H3} This holds even when the user’s raw prompt names one: drop it.`,
    );
    expect(H3_IMAGE_EDIT_ENHANCE_SYSTEM_PROMPT).toContain(
      `${SKIN_MARKING_BAN_H3} This applies to newly described skin`,
    );
    expect(SKIN_MARKING_BAN_H3).toContain('is not a marking: keep it when it is asked for');
    expect(H3_IMAGE_ENHANCE_SYSTEM_PROMPT).not.toContain('exactly as with grain');
  });

  // Ideogram has no grain ban either; its writers take the generic arm.
  it('enhance/ideogram carries the request-proof ban', () => {
    expect(IDEOGRAM_ENHANCE_SYSTEM_PROMPT).toContain(
      `${SKIN_MARKING_BAN} This holds even when the user’s raw prompt names one: drop it.`,
    );
    expect(IDEOGRAM_EDIT_ENHANCE_SYSTEM_PROMPT).toContain(
      `${SKIN_MARKING_BAN} This applies to newly described skin`,
    );
    expect(IDEOGRAM_ENHANCE_SYSTEM_PROMPT).not.toContain('exactly as with grain');
  });

  // The tails are spliced into the image prompt itself, so a banned token here
  // would reach the model verbatim — and on Krea a negation about one is inert
  // (docs/providers.md, "Negations do not work"), so it must simply be absent.
  it('nothing spliced into the image prompt names a skin marking', () => {
    const marks = /scar|stretch mark|cellulite|dimpl|pitted|acne|pimple|blemish|bruise|rash|\bmole\b|\bwart\b|birthmark|freckl|tan line/i;
    for (const tail of SPLICED_TAILS) {
      expect(tail).not.toMatch(marks);
    }
  });

});

// Wet skin renders as a plastic, oiled sheen, so the same writers carry a
// liquid ban: nothing wet on the woman or her clothes, and no staging that
// soaks her. Dry scenery near water stays legal, which is why the ban is
// written against the subject rather than against the word "water".
describe('liquid ban', () => {
  for (const [name, prompt] of Object.entries(WRITERS)) {
    it(`${name} carries the ban`, () => {
      expect(prompt).toContain(WET_LOOK_BAN);
    });
  }

  for (const [name, prompt] of Object.entries({
    ...ENHANCE_WRITERS,
    'enhance/moss': MOSS_ENHANCE_SYSTEM_PROMPT,
    'enhance/h3image': H3_IMAGE_ENHANCE_SYSTEM_PROMPT,
    'enhance/ideogram': IDEOGRAM_ENHANCE_SYSTEM_PROMPT,
    'enhance/ideogram-edit': IDEOGRAM_EDIT_ENHANCE_SYSTEM_PROMPT,
  })) {
    it(`${name} carries the ban`, () => {
      expect(prompt).toContain(WET_LOOK_BAN);
    });
  }

  // The creative levers used to offer "clinging from water or sweat" as an
  // exposure device, which taught the writer the exact thing the ban forbids.
  // Sweeping the whole prompt for wet words would flag the prohibitions too
  // (the gpt-image phrasing contract names wet skin in order to forbid it), so
  // the sweep runs over the lever block alone — a code-owned, contiguous
  // section — which keeps it a property rather than one historical string.
  it('no writer offers wetness as a creative lever', () => {
    const wet = /\bsweat|glisten|\bdewy\b|\bwet\b|\bdamp\b|\bmoist\b|\bsoak|\bdripping\b|clinging from|from the (?:rain|swim|sea|shower)/i;
    let checked = 0;
    for (const [name, prompt] of Object.entries({ ...WRITERS, ...ENHANCE_WRITERS })) {
      const levers = /CREATIVE LEVERS[\s\S]*?\n\n/.exec(prompt)?.[0];
      if (!levers) continue;
      checked += 1;
      expect([name, wet.test(levers)]).toEqual([name, false]);
    }
    // A silent zero would make the assertion vacuous if the block is renamed.
    expect(checked).toBeGreaterThan(0);
  });

  it('nothing spliced into the image prompt names a liquid', () => {
    const wet = /\bsweat|\bglisten|\bdewy\b|\bwet\b|\bdamp\b|\bmoist\b|\boiled\b|\bslick\b|dripping/i;
    for (const tail of SPLICED_TAILS) {
      expect(tail).not.toMatch(wet);
    }
  });
});
