import { describe, expect, test } from 'bun:test';
import * as fc from 'fast-check';
import {
  MOSS_LAYOUT_SYSTEM_PROMPT,
  MOSS_PANEL_SLOTS,
  MOSS_PERSON_SLOTS,
  MOSS_TITLE_SLOTS,
  compileMossLayoutPrompt,
  isStructuredPrompt,
  mossLayoutFromAnswer,
  mossLayoutProse,
  mossLayoutWords,
  mossPixels,
  mossPromptWantsLayout,
  normalizeMossLayout,
  parseMossLayout,
  requestsOppositeViews,
} from './mossLayout';

// The built-in MOSS row's 3:4 canvas.
const CANVAS = { width: 1216, height: 1632 };

const layout = (items: readonly Record<string, unknown>[], summary = 'A photograph of friends on a terrace.'): string =>
  JSON.stringify({ summary, items });

const PAIR = layout([
  { slot: 'left', caption: 'A woman in a green coat.' },
  { slot: 'right', caption: 'A man in a grey suit.' },
]);

interface Compiled {
  readonly summary: { readonly caption: string };
  readonly items: readonly { readonly label: string; readonly caption: string; readonly text?: string; readonly bbox: readonly number[] }[];
  readonly bbox_coord_space: string;
  readonly bbox_format: string;
}

function compiled(prompt: string, size = CANVAS): Compiled {
  const text = compileMossLayoutPrompt(prompt, size);
  if (text === null) throw new Error('not a layout');
  return JSON.parse(text) as Compiled;
}

describe('slot-form layouts', () => {
  test('accept exactly the closed slot sets, each slot once', () => {
    expect(parseMossLayout(PAIR)?.entries.map((entry) => entry.slot)).toEqual(['left', 'right']);
    const three = layout(MOSS_PERSON_SLOTS[3].map((slot) => ({ slot, caption: `Person ${slot}.` })));
    expect(parseMossLayout(three)?.entries).toHaveLength(3);
    const panels = layout(MOSS_PANEL_SLOTS.map((slot) => ({ slot, caption: `The ${slot}.` })));
    expect(parseMossLayout(panels)?.entries.map((entry) => entry.slot)).toEqual(['left panel', 'right panel']);

    for (const slots of [
      ['left', 'left'],
      ['left', 'centre'],
      ['left', 'middle'],
      ['left panel', 'right'],
      ['left', 'centre', 'right', 'left panel'],
      ['left panel'],
    ]) {
      expect(parseMossLayout(layout(slots.map((slot) => ({ slot, caption: 'Someone.' }))))).toBeNull();
    }
  });

  test('order the entries left to right whatever order they were written in', () => {
    const reversed = layout([
      { slot: 'right', caption: 'Right.' },
      { slot: 'left', caption: 'Left.' },
      { slot: 'centre', caption: 'Centre.' },
    ]);
    expect(parseMossLayout(reversed)?.entries.map((entry) => entry.caption)).toEqual(['Left.', 'Centre.', 'Right.']);
  });

  test('one centred person is a layout only beside a title', () => {
    const alone = [{ slot: 'centre', caption: 'A detective.' }];
    expect(parseMossLayout(layout(alone))).toBeNull();
    const titled = parseMossLayout(layout([...alone, { slot: 'top', text: 'HARBOUR', caption: 'Bold serif.' }]));
    expect(titled?.title).toEqual({ slot: 'top', text: 'HARBOUR', caption: 'Bold serif.' });
  });

  test('a title names a band, comes at most once and never sits beside panels', () => {
    const person = { slot: 'centre', caption: 'A detective.' };
    for (const slot of MOSS_TITLE_SLOTS) {
      expect(parseMossLayout(layout([person, { slot, text: 'HARBOUR', caption: 'Bold.' }]))?.title?.slot).toBe(slot);
    }
    expect(parseMossLayout(layout([person, { slot: 'centre', text: 'HARBOUR', caption: 'Bold.' }]))).toBeNull();
    expect(parseMossLayout(layout([person, { text: 'HARBOUR', caption: 'Bold.' }]))).toBeNull();
    expect(parseMossLayout(layout([
      person,
      { slot: 'top', text: 'HARBOUR', caption: 'Bold.' },
      { slot: 'bottom', text: 'STREET', caption: 'Bold.' },
    ]))).toBeNull();
    expect(parseMossLayout(layout([
      ...MOSS_PANEL_SLOTS.map((slot) => ({ slot, caption: 'A view.' })),
      { slot: 'top', text: 'HARBOUR', caption: 'Bold.' },
    ]))).toBeNull();
  });

  test('people without a slot stay in the summary beside a boxed title, and are no layout without one', () => {
    const crowd = [{ caption: 'Four dancers fill the stage.' }, { caption: 'A drummer sits behind them.' }];
    expect(parseMossLayout(layout(crowd))).toBeNull();
    const titled = parseMossLayout(layout([...crowd, { slot: 'bottom', text: 'ENCORE', caption: 'Script lettering.' }], 'A concert poster.'));
    expect(titled).toEqual({
      summary: 'A concert poster. Four dancers fill the stage. A drummer sits behind them.',
      entries: [],
      title: { slot: 'bottom', text: 'ENCORE', caption: 'Script lettering.' },
    });
    // Some named and some not is a broken answer.
    expect(parseMossLayout(layout([{ slot: 'left', caption: 'One.' }, { caption: 'Two.' }]))).toBeNull();
  });

  test('a written box, a blank field or a malformed object is no layout', () => {
    expect(parseMossLayout(layout([{ slot: 'left', caption: 'One.', bbox: [0, 0, 10, 10] }, { slot: 'right', caption: 'Two.' }]))).toBeNull();
    expect(parseMossLayout(JSON.stringify({ ...JSON.parse(PAIR) as object, bbox: [0, 0, 1, 1] }))).toBeNull();
    expect(parseMossLayout(layout([{ slot: 'left', caption: ' ' }, { slot: 'right', caption: 'Two.' }]))).toBeNull();
    expect(parseMossLayout(layout([{ slot: 'left', caption: 'One.' }, { slot: 'right', caption: 'Two.' }], ' '))).toBeNull();
    expect(parseMossLayout('{"items":[]}')).toBeNull();
    expect(parseMossLayout('two friends on a terrace')).toBeNull();
    expect(parseMossLayout('{"summary":"cut off","items":[{"slot":"left"')).toBeNull();
  });

  test('normalizing reads an answer in code fences, drops stray keys and is idempotent', () => {
    const answer = `Here it is:\n\`\`\`json\n${JSON.stringify({
      summary: '  A photograph of friends.  ',
      note: 'stray',
      items: [{ slot: 'right', caption: 'Right.', mood: 'stray' }, { slot: 'left', caption: 'Left.' }],
    })}\n\`\`\``;
    const stored = normalizeMossLayout(answer);
    expect(stored).toBe('{"summary":"A photograph of friends.","items":[{"slot":"left","caption":"Left."},{"slot":"right","caption":"Right."}]}');
    expect(normalizeMossLayout(stored ?? '')).toBe(stored);
  });

  test('normalizing any valid layout is idempotent and keeps every caption', async () => {
    const text = fc.string({ minLength: 1, maxLength: 40 }).filter((value) => value.trim().length > 0);
    const people = fc.constantFrom<readonly string[]>(MOSS_PERSON_SLOTS[2], MOSS_PERSON_SLOTS[3], MOSS_PANEL_SLOTS)
      .chain((slots) => fc.tuple(fc.shuffledSubarray([...slots], { minLength: slots.length }), fc.array(text, { minLength: slots.length, maxLength: slots.length })));
    await fc.assert(fc.property(text, people, (summary, [slots, captions]) => {
      const raw = layout(slots.map((slot, index) => ({ slot, caption: captions[index] })), summary);
      const stored = normalizeMossLayout(raw);
      expect(stored).not.toBeNull();
      expect(normalizeMossLayout(stored ?? '')).toBe(stored);
      const parsed = parseMossLayout(stored ?? '');
      expect(parsed?.summary).toBe(summary.trim());
      expect(new Set(parsed?.entries.map((entry) => entry.caption))).toEqual(new Set(captions.map((caption) => caption.trim())));
    }));
  });
});

describe('compiled layout prompts', () => {
  test('carry the layout node\'s own form: key order, compact JSON, centred pixel boxes', () => {
    expect(compileMossLayoutPrompt(PAIR, CANVAS)).toBe(
      '{"summary":{"caption":"A photograph of friends on a terrace."},"items":['
      + '{"label":"character","caption":"A woman in a green coat.","bbox":[-751,-536,751,-36]},'
      + '{"label":"character","caption":"A man in a grey suit.","bbox":[-751,36,751,536]}],'
      + '"bbox_coord_space":"abs_centralized","bbox_format":"yxyx"}',
    );
  });

  test('pixel boxes floor the near edges, ceil the far ones and follow the canvas', () => {
    expect(mossPixels([40, 60, 960, 470], CANVAS)).toEqual([-751, -536, 751, -36]);
    expect(mossPixels([0, 0, 1000, 1000], { width: 1888, height: 1056 })).toEqual([-528, -944, 528, 944]);
    const wide = compiled(PAIR, { width: 1888, height: 1056 });
    expect(wide.items.map((item) => item.bbox)).toEqual([[-486, -831, 486, -56], [-486, 56, 486, 831]]);
  });

  test('every box lies inside the canvas and neighbours never overlap', () => {
    const sets: (readonly string[])[] = [MOSS_PERSON_SLOTS[2], MOSS_PERSON_SLOTS[3], MOSS_PANEL_SLOTS];
    const sizes = [CANVAS, { width: 1408, height: 1408 }, { width: 1888, height: 1056 }, { width: 1056, height: 1888 }];
    for (const slots of sets) {
      for (const size of sizes) {
        const boxes = compiled(layout(slots.map((slot) => ({ slot, caption: 'Someone.' }))), size).items.map((item) => item.bbox);
        let edge = -size.width / 2;
        for (const [yMin, xMin, yMax, xMax] of boxes as [number, number, number, number][]) {
          expect(xMin).toBeGreaterThan(edge);
          expect(xMax).toBeGreaterThan(xMin);
          expect(yMin).toBeGreaterThanOrEqual(-size.height / 2);
          expect(yMax).toBeLessThanOrEqual(size.height / 2);
          edge = xMax;
        }
        expect(edge).toBeLessThanOrEqual(size.width / 2);
      }
    }
  });

  test('a title is a text item in its band, and the people leave the band clear', () => {
    const poster = layout([
      { slot: 'centre', caption: 'A detective under a streetlamp.' },
      { slot: 'top', text: 'The Long Way Back\nto Harbour Street', caption: 'Condensed sans-serif, heavy, off-white.' },
    ], 'A noir movie poster.');
    const top = compiled(poster);
    expect(top.items).toEqual([
      { label: 'character', caption: 'A detective under a streetlamp.', bbox: [-523, -304, 751, 304] },
      { label: 'text', caption: 'Condensed sans-serif, heavy, off-white.', text: 'The Long Way Back\nto Harbour Street', bbox: [-768, -536, -554, 536] },
    ]);
    const bottom = compiled(poster.replace('"top"', '"bottom"'));
    const [person, title] = bottom.items;
    expect(person?.bbox[2]).toBeLessThan(title?.bbox[0] ?? Number.NEGATIVE_INFINITY);
    // A title alone is boxed with everyone else in the summary.
    const alone = compiled(layout([{ caption: 'A crowd of dancers.' }, { slot: 'top', text: 'ENCORE', caption: 'Script.' }], 'A concert poster.'));
    expect(alone.summary.caption).toBe('A concert poster. A crowd of dancers.');
    expect(alone.items.map((item) => item.label)).toEqual(['text']);
  });

  test('prose, the model\'s own layout JSON and a layout inside other text pass through uncompiled', () => {
    expect(compileMossLayoutPrompt('two friends on a terrace', CANVAS)).toBeNull();
    expect(compileMossLayoutPrompt(compileMossLayoutPrompt(PAIR, CANVAS) ?? '', CANVAS)).toBeNull();
    expect(compileMossLayoutPrompt(`A layout: ${PAIR}`, CANVAS)).toBeNull();
    expect(compileMossLayoutPrompt(`  ${PAIR}\n`, CANVAS)).not.toBeNull();
  });
});

describe('a layout as prose', () => {
  test('reads as paragraphs left to right with the title wording quoted', () => {
    expect(mossLayoutProse(PAIR)).toBe('A photograph of friends on a terrace.\n\nA woman in a green coat.\n\nA man in a grey suit.');
    const poster = layout([
      { slot: 'centre', caption: 'A detective.' },
      { slot: 'top', text: 'HARBOUR\nSTREET', caption: 'A bold serif across the top.' },
    ], 'A noir poster.');
    expect(mossLayoutProse(poster)).toBe('A noir poster.\n\nA detective.\n\nA bold serif across the top. The lettering reads "HARBOUR\nSTREET".');
  });

  test('is null for prose and for any other structured prompt', () => {
    expect(mossLayoutProse('two friends on a terrace')).toBeNull();
    expect(mossLayoutProse(compileMossLayoutPrompt(PAIR, CANVAS) ?? '')).toBeNull();
  });
});

describe('the words of a stored layout', () => {
  test('are counted field by field, with a stacked title read as its words', () => {
    // Compact JSON joins fields, so whitespace tokens undercount: 19 words here.
    expect(mossLayoutWords(PAIR)).toBe(19);
    expect(PAIR.split(/\s+/)).toHaveLength(17);
    const poster = layout([
      { slot: 'centre', caption: 'A detective.' },
      { slot: 'top', text: 'HARBOUR\nSTREET', caption: 'A bold serif.' },
    ], 'A noir poster.');
    expect(mossLayoutWords(poster)).toBe(3 + 2 + 3 + 2);
    expect(mossLayoutWords('two friends')).toBeNull();
  });
});

describe('the layout gate', () => {
  test('opposite views request a layout without explicit panel words', () => {
    for (const prompt of [
      'A violinist front/back.', 'Front-and-back portraits.', 'Front and rear photographs.',
      'A front view followed by a rear view.', 'From the front and from directly behind.',
    ]) {
      expect(requestsOppositeViews(prompt)).toBe(true);
      expect(mossPromptWantsLayout(prompt)).toBe(true);
    }
    for (const prompt of [
      'A triptych of front and rear views.', 'Three stacked panels showing front/back and profile.',
      'Ada in front of a wall. Bea behind a car.', 'A sign reads "front/back".',
    ]) expect(requestsOppositeViews(prompt)).toBe(false);
  });

  test('asks the writer for panels, titled designed images and two or three people', () => {
    for (const prompt of [
      'A diptych of two photographs side by side, the same woman from the front and from behind.',
      'A two-panel image: the left panel shows a street, the right panel a beach.',
      'A movie poster for a noir thriller with the title "Harbour Street" across the top.',
      'A magazine cover, a woman in profile, the headline “SPRING” in red.',
      'Two women standing side by side outside a bakery.',
      'A candid photograph of three old friends on a rooftop.',
      'Both sisters sit on the bench.',
      'A photograph of a couple at a market stall.',
      // A stacked title: the line break sits inside the quotes.
      'A movie poster for a noir thriller. The title "The Long Way\nBack" sits across the top.',
      'A magazine cover, a woman in profile, the headline “SPRING\r\nISSUE” in red.',
    ]) expect(mossPromptWantsLayout(prompt)).toBe(true);
  });

  test('a quote never runs across a blank line', () => {
    expect(mossPromptWantsLayout('A poster of a lone figure, 6" tall on the shelf.\n\nFog fills the 12" frame.')).toBe(false);
  });

  test('leaves single subjects, in-scene lettering and structured prompts alone', () => {
    for (const prompt of [
      'A woman reading at a kitchen table, both hands around a mug, a window on the left and a door on the right.',
      'A woman with a couple of books under her arm.',
      'A street at night with a neon sign that reads "OPEN" above a door.',
      'A movie poster with no lettering at all, a lone figure in fog.',
      'Blankets cover the bed where two cats sleep.',
      PAIR,
      compileMossLayoutPrompt(PAIR, CANVAS) ?? '',
    ]) expect(mossPromptWantsLayout(prompt)).toBe(false);
  });

  test('a structured prompt is one JSON object from end to end', () => {
    expect(isStructuredPrompt(` ${PAIR} `)).toBe(true);
    expect(isStructuredPrompt('{"anything":1}')).toBe(true);
    expect(isStructuredPrompt(`Layout: ${PAIR}`)).toBe(false);
    expect(isStructuredPrompt('{not json}')).toBe(false);
    expect(isStructuredPrompt('a {curly} phrase')).toBe(false);
  });
});

describe('a layout writer\'s answer', () => {
  const POSTER = 'A movie poster for a noir thriller. A detective stands under a streetlamp. The title "The Long Way\nBack" sits across the top in a bold serif.';
  const answer = (text: string): string => layout([
    { slot: 'centre', caption: 'A detective stands under a streetlamp.' },
    { slot: 'top', text, caption: 'A bold serif across the top.' },
  ], 'A movie poster for a noir thriller.');

  test('is stored in the slot form', () => {
    expect(mossLayoutFromAnswer(`\`\`\`json\n${PAIR}\n\`\`\``, 'Two friends on a terrace.')).toBe(PAIR);
  });

  test('keeps a title only when the prompt carries its wording, line breaks aside', () => {
    expect(mossLayoutFromAnswer(answer('The Long Way\nBack'), POSTER)).not.toBeNull();
    expect(mossLayoutFromAnswer(answer('The Long Way Back'), POSTER)).not.toBeNull();
    expect(mossLayoutFromAnswer(answer('The Long\nWay Back'), POSTER.replace('Way\nBack', 'Way\\nBack'))).not.toBeNull();
    expect(mossLayoutFromAnswer(answer('The Long Way Home'), POSTER)).toBeNull();
    expect(mossLayoutFromAnswer(answer('the long way back'), POSTER)).toBeNull();
  });

  test('never turns lettering inside a scene into a title band', () => {
    const scene = 'Two women stand outside a bakery whose sign reads "Marta\'s Bread".';
    const titled = layout([
      { slot: 'left', caption: 'A woman.' },
      { slot: 'right', caption: 'Another woman.' },
      { slot: 'top', text: 'Marta\'s Bread', caption: 'Cream serif letters.' },
    ]);
    expect(mossLayoutFromAnswer(titled, scene)).toBeNull();
    expect(mossLayoutFromAnswer(PAIR, scene)).toBe(PAIR);
  });

  test('with no items, or malformed, is no layout', () => {
    expect(mossLayoutFromAnswer('{"items":[]}', 'Four friends on a wall.')).toBeNull();
    expect(mossLayoutFromAnswer('I cannot lay this out.', 'Four friends on a wall.')).toBeNull();
  });
});

test('the writer assigns source phrases and leaves geometry to the compiler', () => {
  expect(MOSS_LAYOUT_SYSTEM_PROMPT).toContain('Use only integer source ids');
  expect(MOSS_LAYOUT_SYSTEM_PROMPT).toContain('Never write coordinates');
  expect(MOSS_LAYOUT_SYSTEM_PROMPT).toContain('each person exactly once');
  expect(MOSS_LAYOUT_SYSTEM_PROMPT).toContain('{"items":[]}');
});
