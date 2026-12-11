import { describe, expect, test } from 'bun:test';
import { looksLikeIdeogramCaption, normalizeIdeogramCaption, parseIdeogramCaption } from './ideogramCaption';

const PHOTO_CAPTION = {
  high_level_description: 'A candid phone photo of a woman reading by a window.',
  style_description: {
    aesthetics: 'quiet, candid, off-centre',
    lighting: 'soft daylight from a window on the left',
    photo: 'phone snapshot at eye level, deep depth of field',
    medium: 'photograph',
    color_palette: ['#d9cbb5', '#3a3a3a'],
  },
  compositional_deconstruction: {
    background: 'A small living room with white walls and a wooden floor.',
    elements: [
      { type: 'obj', bbox: [10, 20, 300, 400], desc: 'A grey armchair on the left.', color_palette: ['#888888'] },
      { type: 'text', text: 'OPEN LATE', desc: 'Red neon lettering on the window, top right.' },
    ],
  },
};

const EDIT_CAPTION = {
  instruction_caption: {
    high_level_instruction: 'The woman from image 1 with her coat changed to red',
    content_change_instructions: [{ type: 'object_reference:object_modify', desc: 'Change the grey coat into a red one.' }],
    content_that_stay_the_same: [{ type: 'character_reference:character_same', desc: 'The woman from image 1.' }],
    style_change_instructions: [{ type: 'color_palette', desc: 'From grey wool to red wool.' }],
    style_that_stay_the_same: [{ type: 'style_reference', desc: 'The overcast daylight of image 1.' }],
  },
};

function normalized(value: unknown): unknown {
  const text = normalizeIdeogramCaption(JSON.stringify(value));
  if (text === null) throw new Error('not a caption');
  return JSON.parse(text) as unknown;
}

describe('normalizeIdeogramCaption: text-to-image captions', () => {
  test('emits the trained key order, minified', () => {
    const shuffled = {
      compositional_deconstruction: {
        elements: [{ desc: 'A grey armchair on the left.', type: 'obj' }],
        background: 'A small living room.',
      },
      style_description: { medium: 'photograph', photo: 'phone snapshot', lighting: 'window light', aesthetics: 'candid' },
      high_level_description: 'A phone photo of an armchair.',
    };
    const text = normalizeIdeogramCaption(JSON.stringify(shuffled, null, 2));
    expect(text).toBe(
      '{"high_level_description":"A phone photo of an armchair.",'
      + '"style_description":{"aesthetics":"candid","lighting":"window light","photo":"phone snapshot","medium":"photograph"},'
      + '"compositional_deconstruction":{"background":"A small living room.","elements":[{"type":"obj","desc":"A grey armchair on the left."}]}}',
    );
  });

  test('keeps a non-photo style in aesthetics, lighting, medium, art_style order and the palette last', () => {
    const caption = normalized({
      ...PHOTO_CAPTION,
      style_description: { color_palette: ['#112233'], art_style: 'ink wash', medium: 'painting', lighting: 'flat', aesthetics: 'calm' },
    }) as { style_description: Record<string, unknown> };
    expect(Object.keys(caption.style_description)).toEqual(['aesthetics', 'lighting', 'medium', 'art_style', 'color_palette']);
  });

  test('joins aesthetics written as a keyword list into the trained string', () => {
    const caption = normalized({
      ...PHOTO_CAPTION,
      style_description: { ...PHOTO_CAPTION.style_description, aesthetics: ['candid', ' quiet ', '', 'off-centre'] },
    }) as { style_description: Record<string, unknown> };
    expect(caption.style_description.aesthetics).toBe('candid, quiet, off-centre');
    expect(Object.keys(caption.style_description)).toEqual(['aesthetics', 'lighting', 'photo', 'medium', 'color_palette']);
  });

  test('drops a style whose aesthetics list is empty or holds anything but text', () => {
    for (const aesthetics of [[], ['', ' '], ['candid', 3], [{ mood: 'calm' }]]) {
      const caption = normalized({
        ...PHOTO_CAPTION,
        style_description: { ...PHOTO_CAPTION.style_description, aesthetics },
      }) as Record<string, unknown>;
      expect(caption).not.toHaveProperty('style_description');
    }
  });

  test('drops a style that lacks a field or names both photo and art_style', () => {
    for (const style of [
      { aesthetics: 'calm', lighting: 'flat', medium: 'painting' },
      { aesthetics: 'calm', lighting: 'flat', medium: 'photograph', photo: 'snapshot', art_style: 'ink' },
      { aesthetics: 'calm', medium: 'photograph', photo: 'snapshot' },
    ]) {
      const caption = normalized({ ...PHOTO_CAPTION, style_description: style }) as Record<string, unknown>;
      expect(caption).not.toHaveProperty('style_description');
      expect(Object.keys(caption)).toEqual(['high_level_description', 'compositional_deconstruction']);
    }
  });

  test('orders element keys, keeps an integer bbox, gives text only to text elements and drops the rest', () => {
    const caption = normalized({
      ...PHOTO_CAPTION,
      aspect_ratio: '3:4',
      target_canvas: { width: 1024 },
      compositional_deconstruction: {
        background: 'A wall.',
        mood: 'unknown key',
        elements: [
          { desc: 'A cup.', type: 'obj', text: 'stray', bbox: [1, 2, 3, 4], extra: true },
          { desc: 'A lamp.', type: 'obj', bbox: [1.5, 2, 3, 4] },
          { desc: 'A sign.', type: 'text', text: 'SALE', color_palette: ['#ff0000'] },
          { type: 'obj' },
          { type: 'person', desc: 'A person.' },
          'loose string',
        ],
      },
    }) as Record<string, unknown>;
    expect(caption).not.toHaveProperty('aspect_ratio');
    expect(caption).not.toHaveProperty('target_canvas');
    expect(caption.compositional_deconstruction).toEqual({
      background: 'A wall.',
      elements: [
        { type: 'obj', bbox: [1, 2, 3, 4], desc: 'A cup.' },
        { type: 'obj', desc: 'A lamp.' },
        { type: 'text', text: 'SALE', desc: 'A sign.', color_palette: ['#ff0000'] },
      ],
    });
    const [first, , third] = (caption.compositional_deconstruction as { elements: Record<string, unknown>[] }).elements;
    expect(Object.keys(first ?? {})).toEqual(['type', 'bbox', 'desc']);
    expect(Object.keys(third ?? {})).toEqual(['type', 'text', 'desc', 'color_palette']);
  });

  test('tolerates code fences, surrounding prose and keeps non-ASCII text as is', () => {
    const caption = { ...PHOTO_CAPTION, high_level_description: 'Ein Café-Schild „Offen“ über der Tür.' };
    const raw = `Here is the caption:\n\`\`\`json\n${JSON.stringify(caption, null, 2)}\n\`\`\`\nEnjoy.`;
    const text = normalizeIdeogramCaption(raw);
    expect(text).toContain('„Offen“');
    expect(text).not.toContain('\\u');
    expect(parseIdeogramCaption(raw)?.kind).toBe('text-to-image');
  });
});

describe('normalizeIdeogramCaption: instruction captions', () => {
  test('emits the five keys in order, entries reduced to type then desc', () => {
    const caption = normalized({
      aspect_ratio: '1:1',
      instruction_caption: {
        style_that_stay_the_same: [{ desc: 'The daylight.', type: 'style_reference', bbox: [1, 2, 3, 4] }],
        high_level_instruction: 'Make the coat red',
        content_change_instructions: [{ desc: 'Change the coat.', type: 'object_reference:object_modify' }, { type: 'general_edits' }],
      },
    });
    expect(caption).toEqual({
      instruction_caption: {
        high_level_instruction: 'Make the coat red',
        content_change_instructions: [{ type: 'object_reference:object_modify', desc: 'Change the coat.' }],
        content_that_stay_the_same: [],
        style_change_instructions: [],
        style_that_stay_the_same: [{ type: 'style_reference', desc: 'The daylight.' }],
      },
    });
    const inner = (caption as { instruction_caption: Record<string, unknown> }).instruction_caption;
    expect(Object.keys(inner)).toEqual([
      'high_level_instruction',
      'content_change_instructions',
      'content_that_stay_the_same',
      'style_change_instructions',
      'style_that_stay_the_same',
    ]);
    expect(parseIdeogramCaption(JSON.stringify(EDIT_CAPTION))?.kind).toBe('edit');
  });

  test('an instruction caption without a high-level instruction is not a caption', () => {
    const { high_level_instruction: _dropped, ...rest } = EDIT_CAPTION.instruction_caption;
    expect(normalizeIdeogramCaption(JSON.stringify({ instruction_caption: rest }))).toBeNull();
  });
});

describe('normalizeIdeogramCaption: idempotence and rejection', () => {
  test('normalising a normalised caption returns it unchanged', () => {
    for (const caption of [PHOTO_CAPTION, EDIT_CAPTION]) {
      const once = normalizeIdeogramCaption(JSON.stringify(caption, null, 2));
      expect(once).not.toBeNull();
      expect(normalizeIdeogramCaption(once ?? '')).toBe(once);
    }
  });

  test('prose and other JSON are not captions', () => {
    for (const raw of [
      'A woman reading by a window, soft daylight.',
      'A sign reading {OPEN} above a door',
      '',
      '{"prompt":"a cat"}',
      '{"compositional_deconstruction":{"background":"A wall.","elements":[]}}',
      '{"compositional_deconstruction":{"background":"A wall.","elements":[{"type":"obj"}]}}',
      '{"compositional_deconstruction":{"elements":[{"type":"obj","desc":"A cup."}]}}',
      '{"compositional_deconstruction":{"background":"A wall.","elements":"A cup."}}',
      '{"instruction_caption":"make it red"}',
      '[1, 2, 3]',
      '{"compositional_deconstruction": {"background": "A wall."',
    ]) {
      expect(normalizeIdeogramCaption(raw)).toBeNull();
      expect(looksLikeIdeogramCaption(raw)).toBe(false);
    }
    expect(looksLikeIdeogramCaption(JSON.stringify(PHOTO_CAPTION))).toBe(true);
  });

  test('a caption whose required text is blank is not a caption', () => {
    for (const raw of [
      '{"compositional_deconstruction":{"background":"","elements":[{"type":"obj","desc":"A cup."}]}}',
      '{"compositional_deconstruction":{"background":"  \\n","elements":[{"type":"obj","desc":"A cup."}]}}',
      '{"compositional_deconstruction":{"background":"A wall.","elements":[{"type":"obj","desc":""},{"type":"text","desc":"   "}]}}',
      '{"instruction_caption":{"high_level_instruction":""}}',
      '{"instruction_caption":{"high_level_instruction":" ","content_change_instructions":[{"type":"general_edits","desc":"Make it red."}]}}',
    ]) {
      expect(normalizeIdeogramCaption(raw)).toBeNull();
    }
  });

  test('blank optional text and blank entries are dropped from an otherwise valid caption', () => {
    expect(normalized({
      high_level_description: ' ',
      style_description: { aesthetics: '', lighting: 'flat', photo: 'snapshot', medium: 'photograph' },
      compositional_deconstruction: {
        background: 'A wall.',
        elements: [{ type: 'obj', desc: ' ' }, { type: 'obj', desc: 'A cup.' }],
      },
    })).toEqual({ compositional_deconstruction: { background: 'A wall.', elements: [{ type: 'obj', desc: 'A cup.' }] } });
    expect(normalized({
      instruction_caption: {
        high_level_instruction: 'Make the coat red',
        content_change_instructions: [{ type: '', desc: 'Change the coat.' }, { type: 'general_edits', desc: '  ' }],
        style_change_instructions: [{ type: 'color_palette', desc: 'Grey to red.' }],
      },
    })).toEqual({
      instruction_caption: {
        high_level_instruction: 'Make the coat red',
        content_change_instructions: [],
        content_that_stay_the_same: [],
        style_change_instructions: [{ type: 'color_palette', desc: 'Grey to red.' }],
        style_that_stay_the_same: [],
      },
    });
  });
});
