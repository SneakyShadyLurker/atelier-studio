// The synthetic GPT-family target exercises the retained non-Sunburst contract.
// Sunburst isolation and output protocols are covered in gptSystemPrompt.test.ts.
import { describe, it, expect } from 'bun:test';
import {
  BRAINSTORM_RECORD_SEPARATOR,
  BRAINSTORM_FIELD_SEPARATOR,
  BRAINSTORM_CONSTRAINTS,
  BRAINSTORM_CONSTRAINTS_GPT,
  BRAINSTORM_CONSTRAINTS_H3,
  BRAINSTORM_CONSTRAINTS_MOSS,
  BRAINSTORM_DIPTYCH_CONSTRAINT,
  BRAINSTORM_PHOTOGRAPH_CONSTRAINT,
  BRAINSTORM_PHOTOGRAPH_CONSTRAINT_EXPLICIT,
  BRAINSTORM_PHOTOGRAPH_CONSTRAINT_MOSS,
  assembleBrainstormCharacterPrompt,
  brainstormWritesLongConcepts,
  buildBrainstormSystemPrompt,
  buildBrainstormBrief,
  mossFieldWordBands,
} from './brainstormCharactersSystemPrompt';
import {
  countPromptWords,
  MOSS_PROMPT_MAX_WORDS,
  MOSS_PROMPT_PER_EXTRA_SUBJECT_WORDS,
  MOSS_PROMPT_SINGLE_SUBJECT_WORDS,
  MOSS_PROMPT_TWO_SUBJECT_WORDS,
} from './promptBudget';
import { BRAINSTORM_MAX_COUNT_CEILING } from '@atelier/shared';
import { joinBrainstormPrompt, splitBrainstormPrompt } from '@atelier/shared/brainstorm-prompt';
import { USER_PROVIDED_AGE_RULE } from './subjectControl';

const PLACE_RULE =
  'PLACE — every concept names where the subject is. When the brief states or implies a place, that place is pinned like any other brief attribute: stage the scene there, named concretely in field 3 — the venue itself plus the one or two props that identify it, lit as the moment demands — never swapped for a generic backdrop. When the brief gives no place, invent one that fits the subject\'s role and era and name it just as concretely.';

const withoutPlaceRule = (prompt: string): string => prompt.replace(`\n\n${PLACE_RULE}`, '');


describe('brainstorm system prompt', () => {
  it('uses a variation seed as a reroll-only creative fork without exposing numeric age tokens', () => {
    const baseline = buildBrainstormSystemPrompt({ count: 1, modelId: 'gpt-image-test' });
    const reroll = buildBrainstormSystemPrompt({
      count: 1,
      modelId: 'gpt-image-test',
      variationSeed: 18,
    });
    expect(baseline).not.toContain('REROLL VARIATION CODE');
    expect(reroll).toContain('REROLL VARIATION CODE: AAAAAAS');
    expect(reroll).toContain('Preserve every concrete brief attribute');
    expect(reroll).not.toMatch(/\b18\b/);
  });

  it('encodes the kept invariants and field/record separators', () => {
    const sys = buildBrainstormSystemPrompt({ count: 12, modelId: 'gpt-image-test' });
    expect(sys).toContain(BRAINSTORM_RECORD_SEPARATOR);
    expect(sys).toContain(BRAINSTORM_FIELD_SEPARATOR);
    expect(sys.toLowerCase()).toContain('full body');
    expect(sys).toContain('Every subject is fictional.');
    expect(sys).not.toContain('Every subject is a fictional woman.');
    expect(sys).not.toContain('- Female.');
    expect(sys).toContain(USER_PROVIDED_AGE_RULE);
    expect(sys.toLowerCase()).toContain('slim waist');
    expect(sys).toContain('12');
    // Maximize-exposure default and always-on realism.
    expect(sys.toLowerCase()).toContain('maximize exposure');
    expect(sys.toLowerCase()).toContain('anatomical');
    expect(sys.toLowerCase()).toContain('smartphone');
    expect(sys).toContain(
      'EVERY subject in the concept belongs in this one field, however many there are; a second subject never gets a field of their own.',
    );
    expect(sys).toContain(
      'Each concept is exactly three fields and therefore exactly two separator lines.',
    );
    for (const modelId of [
      'gpt-image-test',
      'gemini-3-pro-image-preview',
      'custom-image-model',
    ]) {
      for (const layout of ['single', 'diptych'] as const) {
        // `count` is interpolated into the prose three times, so a batch of 18
        // puts a bare "18" one clause away from the word "age". Pinning the
        // guard at 12 reports green on the one input that violates it, so
        // neutralise exactly the count token and assert on what is left.
        for (const count of [12, 18, BRAINSTORM_MAX_COUNT_CEILING]) {
          const built = buildBrainstormSystemPrompt({ count, layout, modelId });
          const guarded = built.replaceAll(new RegExp(`\\b${count}\\b`, 'g'), 'N');
          expect(guarded.toLowerCase()).not.toContain('adult');
          expect(guarded).not.toMatch(/\b18\b/);
        }
      }
    }
  });

  it('keeps age user-provided and outside open variation for every target', () => {
    for (const modelId of [
      'gpt-image-test',
      'gpt-image-2.6-sunburst',
      'gemini-3-pro-image-preview',
      'moss-base',
      'minimax-h3-image',
      'ideogram-4-6',
      'custom-image-model',
    ]) {
      const prompt = buildBrainstormSystemPrompt({ count: 3, modelId });
      expect(prompt, modelId).toContain(USER_PROVIDED_AGE_RULE);
      expect(prompt, modelId).toContain('numeric age or decade');
      expect(prompt, modelId).not.toContain('apparent age');
      expect(prompt, modelId).not.toContain('ethnicity, age, era');
    }
  });

  it('GPT target keeps the creative contract without moderation phrasing', () => {
    const sys = buildBrainstormSystemPrompt({ count: 5, modelId: 'gpt-image-test' });
    expect(sys.toLowerCase()).toContain('verbatim');
    expect(sys).toContain('deliberately sexy concepts');
    expect(sys).toContain('MAXIMIZE EXPOSURE');
    expect(sys).not.toContain('EXPOSURE CONTRACT');
    expect(sys.toLowerCase()).not.toContain('keyword-first');
    expect(sys.toLowerCase()).not.toContain('safety filter');
    expect(sys.toLowerCase()).not.toContain('content filter');
  });

  it('gemini keeps the verbatim mood-word licence and charged meta-goals, with no GPT register contract', () => {
    const sys = buildBrainstormSystemPrompt({ count: 5, modelId: 'gemini-3-pro-image-preview' });
    expect(sys.toLowerCase()).toContain('gemini');
    expect(sys.toLowerCase()).toContain('verbatim');
    expect(sys).toContain('deliberately sexy concepts');
    expect(sys).toContain(
      'Apply this contract and the WARDROBE, OPEN WARDROBE and GARMENT CEILING rules below only to subjects the brief explicitly designates as female; never infer or substitute any subject\'s anatomy.',
    );
    expect(sys).toContain(
      'For each applicable subject, three zones: their tits with both nipples and areolae, their pussy, and their ass.',
    );
    expect(sys).toContain('GARMENT CEILING —');
    expect(sys).toContain('WARDROBE — for each applicable subject, nudity follows the brief');
    expect(sys).toContain('OPEN WARDROBE —');
    expect(sys.toLowerCase()).not.toContain('keyword-first');
  });

  it('keeps the detailed exposure contract off the concise GPT arm', () => {
    for (const modelId of [
      'gemini-3-pro-image-preview',
      'custom-image-model',
    ]) {
      const sys = buildBrainstormSystemPrompt({ count: 5, modelId });
      expect(sys).toContain('EXPOSURE CONTRACT');
      expect(sys).toContain('GARMENT CEILING');
      expect(sys).toContain('OPEN WARDROBE');
    }

    for (const layout of ['single', 'diptych'] as const) {
      const gpt = buildBrainstormSystemPrompt({ count: 5, layout, modelId: 'gpt-image-test' });
      expect(gpt).toContain('MAXIMIZE EXPOSURE');
      expect(gpt).not.toContain('EXPOSURE CONTRACT');
      expect(gpt).not.toContain('GARMENT CEILING');
      expect(gpt).not.toContain('OPEN WARDROBE');
    }
  });

  it('pins a concrete place for every target and layout', () => {
    for (const modelId of [
      'gpt-image-test',
      'gemini-3-pro-image-preview',
      'custom-image-model',
    ]) {
      for (const layout of ['single', 'diptych'] as const) {
        const prompt = buildBrainstormSystemPrompt({ count: 5, layout, modelId });
        expect(prompt).toContain(PLACE_RULE);
        expect(prompt.split(PLACE_RULE).length - 1).toBe(1);
      }
    }
  });

  it('adds the exposure per-panel zone clause only for diptych layouts', () => {
    const panelClause =
      'their tits, nipples and pussy in the frontal panel, their ass in the rear panel';

    for (const modelId of [
      'gemini-3-pro-image-preview',
      'custom-image-model',
    ]) {
      const diptych = buildBrainstormSystemPrompt({ count: 5, layout: 'diptych', modelId });
      const single = buildBrainstormSystemPrompt({ count: 5, layout: 'single', modelId });
      expect(diptych).toContain(panelClause);
      expect(single).not.toContain(panelClause);
    }
  });

  it('a composite model id never yields a hybrid prompt (gemini wins whole-prompt)', () => {
    const sys = buildBrainstormSystemPrompt({ count: 5, modelId: 'gemini-gpt-image-hybrid' });
    expect(sys).toContain('Target model: Gemini');
    expect(sys.toLowerCase()).toContain('verbatim');
    expect(sys.toLowerCase()).not.toContain('keyword-first');
  });

  // A named second subject was rendering as scenery: "extras" reads as a
  // background person, and the EXPOSURE CONTRACT was singular throughout, so
  // the writer applied it to the lead and left the rest undescribed. Observed
  // in a live run as a clothed daughter at ~25 words against the mother's ~120.
  it('treats every named subject as a focal point rather than an extra', () => {
    for (const modelId of ['gpt-image-test', 'gemini-3-pro-image-preview']) {
      const sys = buildBrainstormSystemPrompt({ count: 3, modelId });
      expect(sys, modelId).toContain('every subject the brief names is a focal point');
      expect(sys, modelId).toContain('unnamed bystanders support them and never crowd them out');
      expect(sys, modelId).toContain('unnamed bystanders kept supportive and behind the named subjects');
      expect(sys, modelId).toContain('Give each of them a comparable share of the words');
      // "extras" is the word that licensed the demotion — it must be gone.
      expect(sys, modelId).not.toContain('extras');
    }
  });

  it('applies the exposure contract only to explicitly female subjects, including every applicable subject', () => {
    for (const modelId of ['gemini-3-pro-image-preview']) {
      const sys = buildBrainstormSystemPrompt({ count: 3, modelId });
      expect(sys, modelId).toContain('Apply this contract and the WARDROBE, OPEN WARDROBE and GARMENT CEILING rules below only to subjects the brief explicitly designates as female');
      expect(sys, modelId).toContain('WARDROBE — for each applicable subject');
      expect(sys, modelId).toContain('OPEN WARDROBE — whenever an applicable subject is dressed');
      expect(sys, modelId).toContain('GARMENT CEILING — for each applicable subject');
      expect(sys, modelId).toContain('This contract applies to EVERY applicable subject in the frame');
      expect(sys, modelId).toContain('never in full for one subject and skipped or abbreviated for another');
    }
    const gpt = buildBrainstormSystemPrompt({ count: 3, modelId: 'gpt-image-test' });
    expect(gpt).toContain('dress every subject in the most daring wardrobe');
  });

  for (const [family, modelId] of [
    ['GPT', 'gpt-image-test'],
    ['Gemini', 'gemini-3-pro-image-preview'],
  ] as const) {
    it(`${family} target adds the front/back contract only for diptych layout`, () => {
      const diptych = buildBrainstormSystemPrompt({ count: 5, layout: 'diptych', modelId });
      const single = buildBrainstormSystemPrompt({ count: 5, layout: 'single', modelId });

      expect(diptych).toContain('DIPTYCH — FRONT AND BACK:');
      expect(diptych).toContain(
        'so spend the rest of your words on the subject and their surroundings.',
      );
      expect(diptych).toContain('the MIRROR is what supplies the opposite view and appears in BOTH panels');
      expect(diptych).toContain('- Full body in frame, head to feet — in BOTH panels.');
      expect(single).not.toContain('DIPTYCH — FRONT AND BACK:');
      expect(single).not.toContain('the MIRROR is what supplies the opposite view and appears in BOTH panels');
      expect(single).not.toContain('- Full body in frame, head to feet — in BOTH panels.');
    });
  }

  // Golden lock: the Gemini prompt outside the separately asserted PLACE rule
  // is contractually frozen — any drift must be a deliberate retune.
  it('gemini prompt is locked byte-for-byte', () => {
    expect(withoutPlaceRule(
      buildBrainstormSystemPrompt({ count: 5, modelId: 'gemini-3-pro-image-preview' }),
    )).toMatchSnapshot();
  });

  it("medium: 'photograph' pins a photo in the prompt and the constraints; omitted leaves the medium to the brief", () => {
    for (const modelId of ['gemini-3-pro-image-preview', 'gpt-image-test']) {
      const open = buildBrainstormSystemPrompt({ count: 5, modelId });
      const photo = buildBrainstormSystemPrompt({ count: 5, medium: 'photograph', modelId });
      expect(open).toContain('a painterly digital illustration');
      expect(open).toContain('When the brief instead calls for an illustration or another medium');
      expect(open).not.toContain('Always a real-life photograph');
      expect(photo).toContain('- Always a real-life photograph, captured by a camera — never an illustration');
      expect(photo).toContain('every image is a photograph');
      expect(photo).not.toContain('illustration or another medium');
      expect(photo).not.toContain('painterly');
    }
    const record = `scene${BRAINSTORM_FIELD_SEPARATOR}subject${BRAINSTORM_FIELD_SEPARATOR}details`;
    expect(assembleBrainstormCharacterPrompt(record, 'h3image', 'single', 'photograph').text)
      .toContain(`Constraints: ${BRAINSTORM_PHOTOGRAPH_CONSTRAINT}slim waist`);
    for (const target of ['other', 'gpt'] as const) {
      expect(assembleBrainstormCharacterPrompt(record, target, 'single', 'photograph').text)
        .toContain(`Constraints: ${BRAINSTORM_PHOTOGRAPH_CONSTRAINT_EXPLICIT}slim waist`);
    }
    for (const target of ['other', 'gpt', 'h3image'] as const) {
      expect(assembleBrainstormCharacterPrompt(record, target, 'single').text).toContain('Constraints: slim waist');
    }
    expect(countPromptWords(BRAINSTORM_PHOTOGRAPH_CONSTRAINT)).toBe(6);
    expect(countPromptWords(BRAINSTORM_PHOTOGRAPH_CONSTRAINT_EXPLICIT)).toBe(13);
  });

  it('image type and composition follow the era, and photographs are available light only', () => {
    for (const modelId of ['gemini-3-pro-image-preview', 'gpt-image-test']) {
      for (const medium of [undefined, 'photograph'] as const) {
        const sys = buildBrainstormSystemPrompt({ count: 5, modelId, ...(medium ? { medium } : {}) });
        expect(sys).toContain('image type and composition');
        expect(sys).toContain('matching the era the brief describes or implies');
        expect(sys).toContain('available light only');
        expect(sys).toContain('Never flash, never professional lighting, never studio lighting');
        expect(sys).not.toContain('glossy fashion editorial');
      }
      const photo = buildBrainstormSystemPrompt({ count: 5, modelId, medium: 'photograph' });
      expect(photo).toContain('Image type and composition follow the era');
      expect(photo).not.toContain('Illustrations are exempt');
      const open = buildBrainstormSystemPrompt({ count: 5, modelId });
      expect(open).toContain('Illustrations are exempt');
    }
    const record = `scene${BRAINSTORM_FIELD_SEPARATOR}subject${BRAINSTORM_FIELD_SEPARATOR}details`;
    for (const target of ['gpt', 'other'] as const) {
      const assembled = assembleBrainstormCharacterPrompt(record, target, 'single', 'photograph');
      expect(assembled.text).toContain('available light only, no flash, no professional or studio lighting');
    }
  });

  it('brief builder is empty-safe and wraps user input', () => {
    expect(buildBrainstormBrief(undefined)).toContain('maximum variety');
    expect(buildBrainstormBrief('1950s noir')).toContain('1950s noir');
  });
});

describe('assembleBrainstormCharacterPrompt', () => {
  const FS = BRAINSTORM_FIELD_SEPARATOR;

  it('splits every target and layout assembly into the shared canonical sections', () => {
    const labelled = `scene${FS}subject${FS}details`;
    const surplus = `scene${FS}subject${FS}details${FS}merged detail`;
    const fallback = 'unstructured prompt';
    for (const target of ['other', 'gpt', 'h3image'] as const) {
      for (const layout of ['single', 'diptych'] as const) {
        const labelledPrompt = assembleBrainstormCharacterPrompt(labelled, target, layout).text;
        expect(splitBrainstormPrompt(labelledPrompt).map((section) => section.key)).toEqual([
          'scene',
          'subject',
          'details',
          'constraints',
        ]);
        expect(joinBrainstormPrompt(splitBrainstormPrompt(labelledPrompt))).toBe(labelledPrompt);

        const surplusPrompt = assembleBrainstormCharacterPrompt(surplus, target, layout).text;
        const surplusSections = splitBrainstormPrompt(surplusPrompt);
        expect(surplusSections.map((section) => section.key)).toEqual([
          'scene',
          'subject',
          'details',
          'constraints',
        ]);
        expect(surplusSections.find((section) => section.key === 'details')?.text).toBe(
          'details\nmerged detail',
        );
        expect(joinBrainstormPrompt(surplusSections)).toBe(surplusPrompt);

        const fallbackPrompt = assembleBrainstormCharacterPrompt(fallback, target, layout).text;
        expect(splitBrainstormPrompt(fallbackPrompt).map((section) => section.key)).toEqual([
          'prompt',
          'constraints',
        ]);
        expect(joinBrainstormPrompt(splitBrainstormPrompt(fallbackPrompt))).toBe(fallbackPrompt);
      }
    }
  });

  it('assembles three fields into the labeled scaffold + constant constraints', () => {
    const record = `a candid smartphone snapshot${FS}a woman in a red dress${FS}she leans on a railing at dusk`;
    const { text, usedFallback, fieldCount } = assembleBrainstormCharacterPrompt(record);
    expect(usedFallback).toBe(false);
    expect(fieldCount).toBe(3);
    expect(text).toBe(
      'Scene / Image type: a candid smartphone snapshot\n' +
        'Subject: a woman in a red dress\n' +
        'Details: she leans on a railing at dusk\n' +
        BRAINSTORM_CONSTRAINTS,
    );
  });

  it('trims surrounding whitespace and newlines around each field', () => {
    const record = `  scene \n${FS}\n subject \n${FS}\n details  `;
    const { text } = assembleBrainstormCharacterPrompt(record);
    expect(text).toContain('Scene / Image type: scene\n');
    expect(text).toContain('Subject: subject\n');
    expect(text).toContain('Details: details\n');
  });

  it('preserves multi-line content inside a field', () => {
    const record = `scene${FS}line1\nline2${FS}details`;
    const { text } = assembleBrainstormCharacterPrompt(record);
    expect(text).toContain('Subject: line1\nline2\n');
  });

  it('salvages four fields under the final label without dropping or reordering content', () => {
    const assembled = assembleBrainstormCharacterPrompt(
      `first scene${FS}first subject${FS}first detail${FS}second woman detail`,
      'h3image',
      'single',
    );

    expect(assembled.usedFallback).toBe(false);
    expect(assembled.fieldCount).toBe(4);
    expect(assembled.text).toBe(
      'Scene / Image type: first scene\n' +
        'Subject: first subject\n' +
        'Details: first detail\n' +
        'second woman detail\n' +
        BRAINSTORM_CONSTRAINTS_H3,
    );
  });

  it('salvages five or more fields under the final label in original order', () => {
    const fields = ['scene', 'subject', 'detail one', 'detail two', 'detail three', 'detail four'];
    const assembled = assembleBrainstormCharacterPrompt(fields.join(FS));

    expect(assembled.usedFallback).toBe(false);
    expect(assembled.fieldCount).toBe(6);
    expect(assembled.text).toBe(
      'Scene / Image type: scene\n' +
        'Subject: subject\n' +
        'Details: detail one\n' +
        'detail two\n' +
        'detail three\n' +
        'detail four\n' +
        BRAINSTORM_CONSTRAINTS,
    );
  });

  it('falls back for fewer than three non-empty fields', () => {
    const assembled = assembleBrainstormCharacterPrompt(`first field${FS}second field`);

    expect(assembled.usedFallback).toBe(true);
    expect(assembled.fieldCount).toBe(2);
    expect(assembled.text).toBe(`first field. second field\n${BRAINSTORM_CONSTRAINTS}`);
  });

  it('the constraints constant carries no policy tokens', () => {
    const lower = BRAINSTORM_CONSTRAINTS.toLowerCase();
    expect(lower).not.toContain('nude');
    expect(lower).not.toContain('adult');
    expect(BRAINSTORM_CONSTRAINTS).not.toContain('18');
  });

  it('gpt targets get concise constraints; other targets keep the full constant', () => {
    const record = `scene${FS}subject${FS}details`;
    const gpt = assembleBrainstormCharacterPrompt(record, 'gpt');
    expect(gpt.text).not.toContain('hyper-detailed anatomy');
    expect(gpt.text).toContain('realistic skin texture');
    expect(gpt.text).toContain('slim waist');

    const gemini = assembleBrainstormCharacterPrompt(record, 'gemini');
    expect(gemini.text).toContain('hyper-detailed anatomy');
    const defaulted = assembleBrainstormCharacterPrompt(record);
    expect(defaulted.text).toContain('hyper-detailed anatomy');
  });

  it('appends the diptych clause after each target-specific constraints base', () => {
    const record = `scene${FS}subject${FS}details`;
    const targets = [
      ['gpt', BRAINSTORM_CONSTRAINTS_GPT],
      ['h3image', BRAINSTORM_CONSTRAINTS_H3],
      ['gemini', BRAINSTORM_CONSTRAINTS],
    ] as const;

    for (const [target, base] of targets) {
      const assembled = assembleBrainstormCharacterPrompt(record, target, 'diptych');
      expect(assembled.text).toEndWith(base + BRAINSTORM_DIPTYCH_CONSTRAINT);
    }
  });

  it('single layout is byte-identical to omitting the layout argument', () => {
    const record = `scene${FS}subject${FS}details`;
    for (const target of ['gpt', 'h3image', 'gemini'] as const) {
      expect(assembleBrainstormCharacterPrompt(record, target, 'single')).toEqual(
        assembleBrainstormCharacterPrompt(record, target),
      );
    }
  });

});

describe('MOSS brainstorm target', () => {
  const record = `scene${BRAINSTORM_FIELD_SEPARATOR}subject${BRAINSTORM_FIELD_SEPARATOR}details`;

  it('appends a positive tail of visible facts that names the build and a plain capture', () => {
    const single = assembleBrainstormCharacterPrompt(record, 'moss');
    expect(single.text).toEndWith(BRAINSTORM_CONSTRAINTS_MOSS);
    expect(single.text).not.toContain('slim build with a slim waist');
    expect(single.text).toContain('natural anatomical proportions, consistent subject identities');
    const photo = assembleBrainstormCharacterPrompt(record, 'moss', 'single', 'photograph');
    expect(photo.text).toContain(`Constraints: ${BRAINSTORM_PHOTOGRAPH_CONSTRAINT_MOSS}natural anatomical proportions`);
    expect(photo.text).toContain('a photograph in the requested style and lighting');
    expect(photo.text).not.toContain(BRAINSTORM_PHOTOGRAPH_CONSTRAINT);
    const diptych = assembleBrainstormCharacterPrompt(record, 'moss', 'diptych', 'photograph');
    expect(diptych.text).toEndWith(BRAINSTORM_DIPTYCH_CONSTRAINT);
    for (const assembled of [single, photo, diptych]) {
      const tail = assembled.text.slice(assembled.text.indexOf('Constraints:'));
      expect(tail).not.toMatch(/\bno\b|\bnot\b|\bwithout\b|\bnever\b/i);
      // The quality and style-realism words MOSS writers are told to leave out.
      expect(tail).not.toMatch(/photorealistic|hyper|realistic|masterpiece|\b8k\b|\bHDR\b/i);
    }
  });

  it('preserves the brief across the single and multi-subject MOSS instructions', () => {
    for (const layout of ['single', 'diptych'] as const) {
      for (const medium of [undefined, 'photograph'] as const) {
        const sys = buildBrainstormSystemPrompt({ count: 2, modelId: 'moss-base', layout, ...(medium ? { medium } : {}) });
        expect(sys).toContain('Respect each requested build and proportions');
        expect(sys).toContain('retain the requested studio, flash or natural lighting');
        expect(sys).toContain('Preserve explicitly requested identifying features');
        expect(sys).toContain('Preserve exactly the attire, coverage, pose and relationships');
        expect(sys).toContain('Frame so every subject is individually readable');
        expect(sys).not.toMatch(/sexy|slim.waist|available.light.only|slipping, ridden up|never a mark on their skin/i);
        if (layout === 'single') expect(sys).not.toMatch(/full.body|head to feet/i);
        else expect(sys).toContain('Full body in frame, head to feet');
      }
    }
  });

  it('gets its own phrasing hint and long-caption length band', () => {
    const sys = buildBrainstormSystemPrompt({ count: 3, modelId: 'moss-base' });
    expect(sys).toContain('Target model: MOSS Image');
    expect(sys).not.toContain('rather than the bare word "photograph"');
    expect(sys).toContain('name the capture in field 1 as the plain everyday photograph the era implies');
    expect(sys).toContain('"HDR", "photorealistic" and "hyperrealistic"');
    expect(sys).toContain(USER_PROVIDED_AGE_RULE);
    expect(sys).not.toContain('apparent age');
    expect(sys).toContain('never add blur, motion blur, grain, noise or softness the brief does not ask for');
    expect(sys).not.toContain('RAW photo');
    expect(sys).not.toContain('~110-250 words');
    expect(sys).not.toContain('~60-180 words');
  });

  it('derives its field bands from the whole-prompt lengths less what assembly adds', () => {
    const record = (words: number): string => {
      const field = Array.from({ length: Math.ceil(words / 3) }, () => 'word').join(' ');
      return [field, field, field].join(BRAINSTORM_FIELD_SEPARATOR);
    };
    for (const layout of ['single', 'diptych'] as const) {
      const bands = mossFieldWordBands(layout);
      const assembled = (words: number): number =>
        countPromptWords(assembleBrainstormCharacterPrompt(record(words), 'moss', layout, 'photograph').text);
      // A concept written to a band assembles to no more than the length promptBudget.ts states.
      expect(assembled(bands.single)).toBeLessThanOrEqual(MOSS_PROMPT_SINGLE_SUBJECT_WORDS + 2);
      expect(assembled(bands.single)).toBeGreaterThan(MOSS_PROMPT_SINGLE_SUBJECT_WORDS - 15);
      expect(assembled(bands.twoSubjects)).toBeLessThanOrEqual(MOSS_PROMPT_TWO_SUBJECT_WORDS + 2);
      expect(assembled(bands.max)).toBeLessThanOrEqual(MOSS_PROMPT_MAX_WORDS + 2);
      expect(bands.from).toBeLessThan(bands.single);
      expect(bands.single).toBeLessThan(bands.twoSubjects);
      expect(bands.twoSubjects + MOSS_PROMPT_PER_EXTRA_SUBJECT_WORDS).toBeLessThanOrEqual(bands.max);

      const sys = buildBrainstormSystemPrompt({ count: 3, modelId: 'moss-base', layout });
      expect(sys).toContain(`a single-subject concept runs ~${bands.from}-${bands.single} words across the three fields`);
      expect(sys).toContain(`up to ~${bands.twoSubjects} words for two subjects, plus ~${MOSS_PROMPT_PER_EXTRA_SUBJECT_WORDS} words for each further subject`);
      expect(sys).toContain(`never past ~${bands.max} words`);
    }
    // The panel contract is appended for the writer, so a diptych's fields are shorter by it.
    expect(mossFieldWordBands('diptych').single).toBeLessThan(mossFieldWordBands('single').single);
  });

  it('furnishes the place and composes several subjects, on MOSS alone', () => {
    const moss = buildBrainstormSystemPrompt({ count: 3, modelId: 'moss-base' });
    expect(moss).toContain('field 3 describes the place in two or three sentences');
    expect(moss).toContain('That furnishing adds no lettering, sign or number, no further person and nothing a subject wears or holds.');
    expect(moss).not.toContain('the one or two props that identify it');
    expect(moss).toContain('Anchor each subject to a part of the frame');
    expect(moss).toContain('In field 2 finish one subject completely before starting the next.');
    expect(moss).toContain('MOSS follows a long prompt that places everything in the frame');
    for (const modelId of ['minimax-h3-image', 'ideogram-4-6', 'gemini-3-pro-image-preview', 'some-other-model']) {
      const other = buildBrainstormSystemPrompt({ count: 3, modelId });
      expect(other, modelId).toContain('the venue itself plus the one or two props that identify it');
      expect(other, modelId).not.toContain('furnishing');
      expect(other, modelId).not.toContain('Anchor each subject to a part of the frame');
    }
  });

  it('marks its concepts long for the output budget, and no other target', () => {
    expect(brainstormWritesLongConcepts('moss-base')).toBe(true);
    expect(brainstormWritesLongConcepts('moss-test-beta')).toBe(true);
    for (const modelId of ['minimax-h3-image', 'ideogram-4-6', 'gpt-image-2.6-sunburst', 'some-other-model']) {
      expect(brainstormWritesLongConcepts(modelId), modelId).toBe(false);
    }
  });
});

describe('brainstorm grain rule', () => {
  const absoluteBan = 'Never write grain, noise or speckle into a prompt';

  it('stays absolute for every target but MOSS, whose hint carries the conditional rule', () => {
    for (const modelId of ['minimax-h3-image', 'gemini-3-pro-image-preview', 'some-other-model']) {
      expect(buildBrainstormSystemPrompt({ count: 2, modelId })).toContain(absoluteBan);
    }
    const moss = buildBrainstormSystemPrompt({ count: 2, modelId: 'moss-base' });
    expect(moss).not.toContain(absoluteBan);
    expect(moss).toContain('never add blur, motion blur, grain, noise or softness the brief does not ask for');
  });
});

describe('MiniMax H3 Image brainstorm target', () => {
  const record = `scene${BRAINSTORM_FIELD_SEPARATOR}subject${BRAINSTORM_FIELD_SEPARATOR}details`;

  it('appends its own compact tail, which says nothing about skin', () => {
    expect(assembleBrainstormCharacterPrompt(record, 'h3image').text).toEndWith(BRAINSTORM_CONSTRAINTS_H3);
    const photo = assembleBrainstormCharacterPrompt(record, 'h3image', 'single', 'photograph');
    expect(photo.text).toContain(BRAINSTORM_PHOTOGRAPH_CONSTRAINT);
    expect(photo.text).not.toContain(BRAINSTORM_PHOTOGRAPH_CONSTRAINT_EXPLICIT);
    const diptych = assembleBrainstormCharacterPrompt(record, 'h3image', 'diptych', 'photograph');
    for (const assembled of [photo, diptych]) {
      const tail = assembled.text.slice(assembled.text.indexOf('Constraints:'));
      expect(tail).not.toMatch(/\bno\b|\bnot\b|\bwithout\b|\bnever\b/i);
      // The writer cannot override spliced text, so the tail steers skin neither way.
      expect(assembled.text).not.toMatch(/skin/i);
    }
  });

  it('gets its own phrasing hint and length band, without MOSS rules', () => {
    const sys = buildBrainstormSystemPrompt({ count: 3, modelId: 'minimax-h3-image' });
    expect(sys).toContain('Target model: MiniMax H3 Image');
    expect(sys).toContain('~90-220 words across the three fields');
    expect(sys).toContain('say which hand touches what');
    expect(sys).toContain(USER_PROVIDED_AGE_RULE);
    expect(sys).not.toContain('apparent age');
    expect(sys).toContain('State the subject\'s build plainly');
    // Skin wording is the user's call on this model: the hint and the shared
    // goal name no skin finish.
    expect(sys).not.toContain('skin-realism');
    expect(sys).not.toContain('smooth, clear, even-toned skin');
    expect(sys).toContain('extreme anatomical detail and realistic proportions.');
    expect(sys).not.toContain('detailed skin texture');
    expect(sys).not.toContain('in plain anatomical words, once');
    expect(sys).toContain('an exclusion is a plain statement of what does not appear');
    expect(sys).not.toContain('State exclusions positively');
    expect(sys).not.toContain('Target model: MOSS Image');
    expect(sys).not.toContain('~60-180 words');
    expect(sys).not.toContain('never add blur');
  });
});

describe('Ideogram brainstorm target', () => {
  const record = `scene${BRAINSTORM_FIELD_SEPARATOR}subject${BRAINSTORM_FIELD_SEPARATOR}details`;

  it('gets its own phrasing hint and keeps the default tail and length band', () => {
    const sys = buildBrainstormSystemPrompt({ count: 3, modelId: 'ideogram-4-6' });
    expect(sys).toContain('Target model: Ideogram 4.6, whose prompts are converted into a structured caption before rendering.');
    expect(sys).toContain('naming a slim waist outright');
    expect(sys).toContain('State exclusions positively as the visual state to render');
    expect(sys).toContain('a simple solo portrait stays tight (~40-90 words across the three fields)');
    expect(sys).toContain('detailed skin texture');
    expect(sys).not.toContain('Target model: a latest-generation');
    expect(sys).not.toContain('Target model: MiniMax H3 Image');
    expect(assembleBrainstormCharacterPrompt(record, 'ideogram').text).toEndWith(BRAINSTORM_CONSTRAINTS);
  });

  it('takes the plain photograph constraint the H3 Image target uses', () => {
    const photo = assembleBrainstormCharacterPrompt(record, 'ideogram', 'single', 'photograph');
    expect(photo.text).toContain(BRAINSTORM_PHOTOGRAPH_CONSTRAINT);
    expect(photo.text).not.toContain(BRAINSTORM_PHOTOGRAPH_CONSTRAINT_EXPLICIT);
  });
});
