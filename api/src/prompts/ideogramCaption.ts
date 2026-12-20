import { parseModelJsonObject } from './lenientJson';

// Ideogram 4.6 is trained on structured JSON captions in a fixed key order:
// a text-to-image caption (`high_level_description`, `style_description`,
// `compositional_deconstruction`) or an instruction caption for edits from
// reference pictures. These helpers recognise either kind, wherever it came
// from (a writer, a paste, a hand edit), and rewrite it into the trained key
// order with every unknown key dropped. Anything that is not such a caption
// is prose and stays as written.

export type IdeogramCaptionKind = 'text-to-image' | 'edit';

export interface IdeogramCaption {
  readonly kind: IdeogramCaptionKind;
  /** The caption in the trained key order, minified. */
  readonly text: string;
}

type JsonRecord = Record<string, unknown>;

const EDIT_LISTS = [
  'content_change_instructions',
  'content_that_stay_the_same',
  'style_change_instructions',
  'style_that_stay_the_same',
] as const;

function isRecord(value: unknown): value is JsonRecord {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

// Blank text describes nothing, so it never counts as a caption field.
function isText(value: unknown): value is string {
  return typeof value === 'string' && value.trim().length > 0;
}

function isPalette(value: unknown): boolean {
  return typeof value === 'string' || (Array.isArray(value) && value.every((entry) => typeof entry === 'string'));
}

function isBbox(value: unknown): boolean {
  return Array.isArray(value) && value.length === 4 && value.every((entry) => Number.isInteger(entry));
}

// The trained format writes aesthetics as one string of keywords; writers
// often send the same keywords as a list. A list becomes that string.
function keywords(value: unknown): string | undefined {
  if (isText(value)) return value;
  if (!Array.isArray(value) || !value.every((entry) => typeof entry === 'string')) return undefined;
  const words = value.map((entry) => entry.trim()).filter((entry) => entry.length > 0);
  return words.length > 0 ? words.join(', ') : undefined;
}

function styleDescription(value: unknown): JsonRecord | undefined {
  if (!isRecord(value)) return undefined;
  const { lighting, photo, medium, art_style: artStyle, color_palette: palette } = value;
  const aesthetics = keywords(value.aesthetics);
  if (aesthetics === undefined || !isText(lighting) || !isText(medium)) return undefined;
  if (isText(photo) === isText(artStyle)) return undefined;
  return {
    aesthetics,
    lighting,
    ...(isText(photo) ? { photo, medium } : { medium, art_style: artStyle }),
    ...(isPalette(palette) ? { color_palette: palette } : {}),
  };
}

function element(value: unknown): JsonRecord | undefined {
  if (!isRecord(value)) return undefined;
  const { type, bbox, text, desc, color_palette: palette } = value;
  if ((type !== 'obj' && type !== 'text') || !isText(desc)) return undefined;
  return {
    type,
    ...(isBbox(bbox) ? { bbox } : {}),
    ...(type === 'text' && isText(text) ? { text } : {}),
    desc,
    ...(isPalette(palette) ? { color_palette: palette } : {}),
  };
}

function textToImageCaption(value: JsonRecord): JsonRecord | undefined {
  const composition = value.compositional_deconstruction;
  if (!isRecord(composition) || !isText(composition.background) || !Array.isArray(composition.elements)) {
    return undefined;
  }
  const elements = composition.elements.map(element).filter((entry) => entry !== undefined);
  if (elements.length === 0) return undefined;
  const style = styleDescription(value.style_description);
  return {
    ...(isText(value.high_level_description) ? { high_level_description: value.high_level_description } : {}),
    ...(style !== undefined ? { style_description: style } : {}),
    compositional_deconstruction: { background: composition.background, elements },
  };
}

function instructionList(value: unknown): JsonRecord[] {
  if (!Array.isArray(value)) return [];
  return value.flatMap((entry) => (isRecord(entry) && isText(entry.type) && isText(entry.desc)
    ? [{ type: entry.type, desc: entry.desc }]
    : []));
}

function editCaption(value: JsonRecord): JsonRecord | undefined {
  const inner = value.instruction_caption;
  if (!isRecord(inner) || !isText(inner.high_level_instruction)) return undefined;
  const caption: JsonRecord = { high_level_instruction: inner.high_level_instruction };
  for (const list of EDIT_LISTS) caption[list] = instructionList(inner[list]);
  return { instruction_caption: caption };
}

/**
 * Parses the first JSON object in `raw` (code fences and surrounding prose
 * tolerated) and returns it as an Ideogram caption in the trained key order,
 * with its kind; null when `raw` is not such a caption.
 */
export function parseIdeogramCaption(raw: string): IdeogramCaption | null {
  if (!raw.includes('{')) return null;
  const value = parseModelJsonObject(raw);
  if (!isRecord(value)) return null;
  if (Object.hasOwn(value, 'instruction_caption')) {
    const edit = editCaption(value);
    return edit === undefined ? null : { kind: 'edit', text: JSON.stringify(edit) };
  }
  const caption = textToImageCaption(value);
  return caption === undefined ? null : { kind: 'text-to-image', text: JSON.stringify(caption) };
}

/** `raw` as a caption in the trained key order, or null when it is not one. Idempotent. */
export function normalizeIdeogramCaption(raw: string): string | null {
  return parseIdeogramCaption(raw)?.text ?? null;
}

// Accept only a complete standalone caption at the user boundary. The lenient
// model parser can otherwise discard a new instruction after a copied caption.
export function standaloneCaption(raw: string, references: number): IdeogramCaption | null {
  const full = raw.trim().replace(/^```(?:json)?\s*([\s\S]*?)\s*```$/i, '$1');
  if (!full.startsWith('{')) return null;
  let value: unknown;
  try { value = JSON.parse(full); } catch { return null; }
  if (!isRecord(value)) return null;
  const parsed = parseIdeogramCaption(full);
  if (parsed?.kind !== (references ? 'edit' : 'text-to-image')) return null;
  if (references) {
    const inner = value.instruction_caption;
    if (!isRecord(inner) || value.compositional_deconstruction !== undefined) return null;
    for (const list of EDIT_LISTS) {
      const entries = inner[list];
      if (entries !== undefined && (!Array.isArray(entries) || entries.length !== instructionList(entries).length
        || entries.some((entry) => isRecord(entry) && entry.bbox !== undefined))) return null;
    }
    if ([...parsed.text.matchAll(/\bimage\s+(\d+)\b/gi)].some((m) => Number(m[1]) < 1 || Number(m[1]) > references)) return null;
  } else {
    const comp = value.compositional_deconstruction;
    if (!isRecord(comp) || !Array.isArray(comp.elements)) return null;
    if (value.style_description !== undefined && !styleDescription(value.style_description)) return null;
    for (const item of comp.elements) {
      if (!isRecord(item) || !element(item) || (item.type === 'text' && !isText(item.text))) return null;
      if (item.bbox !== undefined) {
        if (!isBbox(item.bbox)) return null;
        const [y, x, bottom, right] = item.bbox as [number, number, number, number];
        if (x < 0 || y < 0 || right > 1000 || bottom > 1000 || x >= right || y >= bottom) return null;
      }
    }
  }
  return parsed;
}

export function isStandaloneCaptionObject(raw: string): boolean {
  const full = raw.trim().replace(/^```(?:json)?\s*([\s\S]*?)\s*```$/i, '$1');
  if (!full.startsWith('{')) return false;
  try {
    const value: unknown = JSON.parse(full);
    return isRecord(value) && ('compositional_deconstruction' in value || 'instruction_caption' in value);
  } catch { return false; }
}

export function looksLikeIdeogramCaption(prompt: string, references = 0): boolean {
  return standaloneCaption(prompt, references) !== null;
}
