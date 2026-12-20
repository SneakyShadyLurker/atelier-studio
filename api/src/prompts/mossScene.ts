import { MossPlanSchema, type MossPlan } from '@atelier/shared';
import { z } from 'zod';
import { parseModelJsonObject } from './lenientJson';
import { compileMossLayoutPrompt, isStructuredPrompt, maskMossQuotes, mossLayoutProse, mossPixels } from './mossLayout';

interface Size { width: number; height: number }
type Region = MossPlan['items'][number];
type Box = Region['bbox'];
type Side = 'left' | 'centre' | 'right';

function viewCaption(panel: number, side: Side): string {
  const view = panel === 0 ? 'Left panel, front view facing the camera.' : 'Right panel, rear view, facing away from the camera.';
  return `${view} On the viewer's ${side} within this panel.`;
}

function boxSide(box: Box, panel: number): Side {
  const offset = (box[0] + box[2]) / 2 - panel * 500;
  return offset < 220 ? 'left' : offset > 280 ? 'right' : 'centre';
}

const generatedViewCaptions = new Set(
  (['left', 'centre', 'right'] as const).flatMap((side) => [viewCaption(0, side), viewCaption(1, side)]),
);

function currentViewCaption(item: Region): string {
  if (!generatedViewCaptions.has(item.caption)) return item.caption;
  const panel = item.bbox[0] + item.bbox[2] < 1000 ? 0 : 1;
  return viewCaption(panel, boxSide(item.bbox, panel));
}

// The API counts UTF-16 code units. The encoder sees the entire serialized
// scene, including repeated identities, numbers and punctuation. This is a
// planning estimate, never a reason to truncate the operator's wording.
export function mossTokenEstimate(input: string): number {
  let total = 0;
  for (const [part] of input.matchAll(/[A-Za-z]+|[0-9]{1,3}|[^\s]/gu)) {
    total += /^[A-Za-z]/.test(part) ? Math.ceil(part.length / 4) : part.length > 1 && !/^\d/.test(part) ? 2 : 1;
  }
  return total;
}

export function compileMossPlan(plan: MossPlan, size: Size, trigger = ''): string {
  const identities = new Map(plan.subjects.map((subject) => [subject.id, subject.description]));
  // In a two-view scene, serialize people in reading order. Keeping identity
  // order across panels can make the encoder ignore the mirrored boxes.
  const views = plan.canvas === 'multi_panel'
    && plan.items.filter((item) => item.subjectId).length > identities.size;
  const items = views ? plan.items.toSorted((a, b) => a.bbox[0] - b.bbox[0]) : plan.items;
  return JSON.stringify({
    summary: { canvas: plan.canvas, caption: trigger + plan.summary },
    items: items.map((item) => {
      const { label, caption, bbox: [x0, y0, x1, y1], text, subjectId } = item;
      return {
        label,
        caption: subjectId ? `${identities.get(subjectId)} ${views ? currentViewCaption(item) : caption}` : caption,
        ...(text === undefined ? {} : { text }),
        bbox: mossPixels([y0, x0, y1, x1], size),
      };
    }),
    bbox_coord_space: 'abs_centralized', bbox_format: 'yxyx',
  });
}

// Preserve existing slot layouts, completed native layouts and arbitrary JSON.
// Triggers are exact (including spaces and newlines) and belong inside native JSON.
export function mossConditioning(prompt: string, size: Size, direct: boolean, trigger = ''): string {
  if (!direct) return mossLayoutProse(prompt) ?? prompt;
  if (!isStructuredPrompt(prompt)) return trigger + prompt;
  const compiled = compileMossLayoutPrompt(prompt, size) ?? prompt;
  if (!trigger) return compiled;
  const raw: unknown = JSON.parse(compiled);
  if (typeof raw === 'object' && raw && 'summary' in raw && typeof raw.summary === 'object' && raw.summary
    && 'caption' in raw.summary && typeof raw.summary.caption === 'string') {
    raw.summary.caption = trigger + raw.summary.caption;
    return JSON.stringify(raw);
  }
  return compiled;
}

const region = z.strictObject({
  label: z.enum(['character', 'object', 'text']),
  ids: z.array(z.number().int().positive()).min(1).max(100),
  panel: z.number().int().min(1).max(3).optional(),
  depth: z.enum(['near', 'middle', 'far']).optional(),
  position: z.enum(['left', 'centre', 'right', 'top', 'bottom']).optional(),
  framing: z.enum(['full', 'seated', 'waist', 'close']).optional(),
});
const sketch = z.strictObject({
  arrangement: z.enum(['single', 'front-back', 'columns', 'rows', 'collage']),
  panels: z.number().int().min(1).max(3),
  contact: z.boolean(),
  regions: z.array(region).min(1).max(48),
});
type Sketch = z.infer<typeof sketch>;
type Element = Sketch['regions'][number] & { description: string; text?: string; alignment?: Side };

function phrases(source: string): string[] {
  // Avoid splitting quoted lettering or decimal measurements. Distinguish
  // two people in a shared clause where the source supplies explicit sides.
  const fragments: string[] = [];
  let start = 0;
  // Match complete quoted spans before considering sentence boundaries.
  for (const match of source.matchAll(/"[^"]*"|“[^”]*”|(?<=[.!?;]["”]?)\s+|\n+/gu)) {
    if (/^["“]/u.test(match[0])) continue;
    fragments.push(source.slice(start, match.index));
    start = match.index + match[0].length;
  }
  fragments.push(source.slice(start));
  return fragments
    .flatMap((s) => {
      const split = !/["“]/u.test(s) && /on the left.*on the right/i.test(s)
        ? s.search(/\s+(?=and (?:a |the )?(?:woman|man|on the right)|[A-Z]\w+,? on the right\b)/u) : -1;
      return split < 0 ? [s] : [s.slice(0, split), s.slice(split)];
    })
    .map((s) => s.trim()).filter(Boolean);
}

export function mossPlannerInput(source: string): string {
  return JSON.stringify(phrases(source).map((s, i) => [i + 1, s]));
}

// Sum a joined list. Separate mentions may overlap, so the largest group
// is a lower bound when another phrase describes people too.
export function foregroundCount(parts: string[]): { count: number; exact: boolean } | undefined {
  const people = /\b(a|an|one|two|three|four|five|six|[1-9])\s+(?:adult\s+)?(?:people|subjects?|woman|women|man|men|friends?|characters?|models?|persons?|musicians?|actors?|players?|dancers?|sisters?|brothers?)\b/gi;
  const words: Record<string, number> = { a: 1, an: 1, one: 1, two: 2, three: 3, four: 4, five: 5, six: 6 };
  let largest = 0;
  let mentions = 0;
  for (const part of parts) {
    const prose = maskMossQuotes(part);
    if (/\b(?:in (?:the )?(?:background|distance)|behind (?:them|her|him))\b/i.test(prose)) continue;
    let count = 0;
    let end = 0;
    for (const match of prose.matchAll(people)) {
      if (end && !/^(?:,|(?:,\s*)?(?:and|plus))$/i.test(prose.slice(end, match.index).trim())) return undefined;
      const quantity = match[1]?.toLowerCase() ?? '';
      count += words[quantity] ?? Number(quantity);
      end = match.index + match[0].length;
    }
    if (count > 0) mentions++;
    largest = Math.max(largest, count);
  }
  return largest < 2 ? undefined : { count: largest, exact: mentions === 1 };
}

// Each subject needs a unique source ID. A single phrase cannot supply two.
export function isSinglePhraseGroup(source: string): boolean {
  const parts = phrases(source);
  return parts.length === 1 && foregroundCount(parts) !== undefined;
}

interface Placement { side: Side; start: number; end: number }

function sourcePosition(source: string): Placement | undefined {
  // Use the first placement clause. A local detail like "on the left
  // lapel" or "on the right side of the desk" does not locate a subject.
  const s = maskMossQuotes(source);
  const cues = /\b(?:(?:left|right)most|(?:(?<=\b(?:stands?|sits?|lies?) )|on the |at )(?:left|right)|in the (?:middle|cent(?:er|re)))\b(?: of (?:the )?(?:frame|image|picture)\b)?/gi;
  for (const { 0: cue, index } of s.matchAll(cues)) {
    const tail = s.slice(index + cue.length);
    const leadsSubject = index === 0 && /^\s+(?:\p{Lu}|(?:a|an|the)\b)/u.test(tail);
    const endsPlacement = /^(?:$|[.,;:]|\s+(?:is|are|stands?|sits?|lies?|wears?|wearing|holds?|holding|in|with|and|faces?|facing)\b)/i.test(tail);
    if (/^(on|at|in)\b/i.test(cue) && !leadsSubject && !endsPlacement) continue;
    const side = /left/i.test(cue) ? 'left' : /right/i.test(cue) ? 'right' : 'centre';
    const start = /^and $/i.test(s.slice(0, index)) ? 0 : index;
    const lead = start === 0 ? /^[:,]?\s+(?:is )?/i.exec(tail)?.[0] : '';
    return { side, start, end: index + cue.length + (lead?.length ?? 0) };
  }
  return undefined;
}

function withoutPlacement(source: string, placement: Placement): string {
  const before = source.slice(0, placement.start).trimEnd();
  const after = source.slice(placement.end).trimStart();
  return before && after && !/^[.,;:]/.test(after) ? before + ' ' + after : before + after;
}

export function fallbackScene(source: string, reverse: boolean): MossPlan | null {
  const parts = phrases(source);
  // The fallback can place people, but cannot infer object types from a
  // position alone. Names require an explicit group in the source.
  const personCue = /\b(?:woman|man|character|person|model|subject|dancer|adult|musician|actor|player|sister|brother)\b/i;
  const group = /\b(?:people|women|men|friends|characters|models|persons|musicians|actors|players|dancers|sisters|brothers)\b/i.test(maskMossQuotes(source));
  const regions = parts.flatMap((s, i) => {
    const placement = sourcePosition(s);
    if (!placement || /\bpanel\b/i.test(s)) return [];
    const subject = withoutPlacement(s, placement);
    const named = group && /^(?!The\b|An\b|Two\b)\p{Lu}\p{Ll}+\b/u.test(subject);
    if (!personCue.test(maskMossQuotes(s)) && !named) return [];
    return [{ label: 'character', ids: [i + 1], position: placement.side }];
  });
  if (regions.length < 2) {
    if (!reverse) return null;
    const person = parts.findIndex((s) => personCue.test(maskMossQuotes(s))
      && !/(?:left|right) panel/i.test(s));
    if (person === -1) return null;
    regions.splice(0, regions.length, { label: 'character', ids: [person + 1], position: sourcePosition(parts[person] ?? '')?.side ?? 'centre' });
  }
  return sceneFromAnswer(JSON.stringify({
    arrangement: reverse ? 'front-back' : 'single', panels: reverse ? 2 : 1,
    contact: /\b(?:touch|embrace|hug|leans? on)\b/i.test(source), regions,
  }), source, reverse);
}

const compact = (value: string): string => value.replace(/\s+/gu, ' ').trim();

// Consume the source once, matching entire fragments rather than bags of
// words. A changed colour, repeated phrase or missing qualifier fails closed.
export function coversMossSource(source: string, spans: string[]): boolean {
  let rest = compact(source);
  const fragments = spans.map(compact).sort((a, b) => b.length - a.length);
  while (rest) {
    const index = fragments.findIndex((s) => s && rest.startsWith(s));
    if (index < 0) return false;
    rest = rest.slice(fragments[index]?.length).trimStart();
    fragments.splice(index, 1);
  }
  return !fragments.length;
}

function position(el: Element, scene: Sketch, panel: number, index: number, count: number, visible: Element[]): Box {
  const stacked = scene.arrangement === 'rows';
  const w = stacked ? 1000 : 1000 / scene.panels;
  const h = stacked ? 1000 / scene.panels : 1000;
  const x = stacked ? 0 : panel * w;
  const y = stacked ? panel * h : 0;
  const rear = scene.arrangement === 'front-back' && panel === 1;
  const slot = rear ? count - index - 1 : index;
  const fullPanel = el.label === 'object' && scene.panels > 1 && count === 1 && !el.position;
  if (fullPanel) return [x, y, x + w, y + h].map(Math.round) as Box;
  const depth = el.depth === 'far' ? 0.62 : el.depth === 'near' ? 1.1 : 1;
  const band = el.label === 'text' || (el.label === 'object' && (el.position === 'top' || el.position === 'bottom'));
  const horizontal = el.alignment ?? el.position;
  const bandWidth = horizontal === 'left' || horizontal === 'right' ? 0.44 : 0.88;
  const baseWidth = band ? bandWidth : el.framing === 'close' ? 0.96 : el.framing === 'waist' ? 0.8 : 0.62;
  const fraction = Math.min(0.98, Math.min(baseWidth, (scene.contact ? 1.18 : 0.9) / count) * depth);
  const center = count > 1 ? (slot + 0.5) / count
    : horizontal === 'left' ? (rear ? 0.75 : 0.25)
      : horizontal === 'right' ? (rear ? 0.25 : 0.75) : 0.5;
  const cx = Math.max(fraction / 2, Math.min(1 - fraction / 2, center));
  // A vertically placed person occupies the corresponding half of the panel.
  // Keep the thin lettering strips outside the subject when both share an edge.
  const top = el.position === 'bottom' ? (band ? 0.82 : 0.51) : el.position === 'top' ? 0.03
    : el.framing === 'seated' ? 0.26 : el.framing === 'close' ? 0 : 0.04;
  const bottom = band ? top + 0.15 : el.position === 'top' ? 0.49
    : el.framing === 'close' || el.framing === 'waist' ? 1 : 0.96;
  const clearsTitle = el.label === 'character' && visible.some((item) => item.label === 'text' && item.position === 'top');
  const clearsFooter = el.label === 'character' && visible.some((item) => item.label === 'text' && item.position === 'bottom');
  const from = Math.max(top, el.depth === 'far' && !band ? 0.23 : 0, clearsTitle ? 0.2 : 0);
  const to = (el.depth === 'far' && !band) || clearsFooter ? Math.min(0.8, bottom) : bottom;
  return [x + w * (cx - fraction / 2), y + h * from, x + w * (cx + fraction / 2), y + h * to].map(Math.round) as Box;
}

export function sceneFromAnswer(answer: string, source: string, frontBack = false): MossPlan | null {
  const parsed = sketch.safeParse(parseModelJsonObject(answer));
  if (!parsed.success) return null;
  const scene = parsed.data;
  if (frontBack) { scene.arrangement = 'front-back'; scene.panels = 2; }
  const reverse = scene.arrangement === 'front-back';
  if ((reverse && scene.panels !== 2) || (scene.arrangement === 'single') !== (scene.panels === 1)) return null;
  const parts = phrases(source);
  const used = new Set<number>();
  const elements: Element[] = [];
  for (const el of scene.regions) {
    if (el.panel !== undefined && (el.panel > scene.panels || reverse)) return null;
    if (scene.panels > 1 && !reverse && !el.panel) return null;
    const segments: string[] = [];
    for (const id of el.ids.sort((a,b) => a - b)) {
      const segment = parts[id - 1];
      if (!segment || used.has(id)) return null;
      used.add(id);
      segments.push(segment);
    }
    let description = segments.join(' ');
    const placement = sourcePosition(description);
    const side = el.position === 'top' || el.position === 'bottom' ? undefined : el.position;
    if (el.label !== 'text' && side && placement && side !== placement.side) return null;
    const alignment = placement?.side ?? side;
    if (el.position !== 'top' && el.position !== 'bottom' && alignment) el.position = alignment;
    if (reverse && el.label === 'character') {
      if (placement) description = withoutPlacement(description, placement);
      description = description.replace(/,?\s+(?:looking at|facing) the camera/gi, '');
    }
    let text: string | undefined;
    if (el.label === 'text') {
      const quote = /["“]([^"”]+)["”]/u.exec(description);
      if (!quote?.[1]) return null;
      text = quote[1];
      description = (description.slice(0, quote.index) + description.slice(quote.index + quote[0].length)).trim() || 'Lettering';
      const band = /\b(?:at|on|along|across|near) (?:the )?(top|bottom)\b/i.exec(maskMossQuotes(description))?.[1]?.toLowerCase();
      if (el.position !== 'top' && el.position !== 'bottom' && (band === 'top' || band === 'bottom')) el.position = band;
    }
    elements.push({ ...el, description, ...(text ? { text } : {}), ...(alignment ? { alignment } : {}) });
  }
  const global = parts.filter((_, i) => !used.has(i + 1));
  const subjects: MossPlan['subjects'] = [];
  const items: Region[] = [];
  const ids = new Map<Element, string>();
  for (const el of elements) {
    if (el.label !== 'character') continue;
    const id = `s${subjects.length + 1}`;
    ids.set(el, id);
    subjects.push({ id, description: el.description });
  }
  if (reverse || scene.panels === 1) {
    const group = foregroundCount(parts);
    if (group && (subjects.length < group.count || (group.exact && subjects.length > group.count))) return null;
  }
  const order = (el: Element): number => el.alignment === 'left' ? -1 : el.alignment === 'right' ? 1 : 0;
  for (let panel = 0; panel < scene.panels; panel++) {
    const visible = elements.filter((el) => !el.panel || el.panel === panel + 1).sort((a,b) => order(a) - order(b));
    if (!visible.length) return null;
    for (const el of visible) {
      const peers = visible.filter((other) => other.label === el.label && (el.label !== 'text' || el.position === other.position));
      const bbox = position(el, scene, panel, peers.indexOf(el), peers.length, visible);
      const subjectId = ids.get(el);
      const view = reverse ? viewCaption(panel, boxSide(bbox, panel))
        : scene.panels > 1 ? `Panel ${panel + 1}.` : 'In this scene.';
      items.push({
        label: el.label,
        caption: subjectId ? view : el.description,
        ...(subjectId ? { subjectId } : {}),
        ...(el.text === undefined ? {} : { text: el.text }),
        bbox,
      });
    }
  }
  const composition = reverse ? 'Two side-by-side panels meeting at one seam. The same subjects, pose, clothing, setting and light from the front on the left and behind on the right.'
    : scene.panels > 1 ? `${scene.panels} panels in ${scene.arrangement === 'rows' ? 'a vertical stack' : 'a horizontal row'}.` : '';
  const plan = MossPlanSchema.safeParse({
    version: 1, canvas: scene.arrangement === 'collage' ? 'collage' : scene.panels > 1 ? 'multi_panel' : 'single',
    summary: [composition, ...global.map((s) => reverse
      ? s.replace(/\b(looking at|facing) the camera\b/gi, '$1 the camera in the front view') : s)].filter(Boolean).join(' ') || 'One scene.',
    subjects, items,
  });
  return plan.success ? plan.data : null;
}

const photographicProfiles = {
  phone: 'Use natural phone exposure, handheld framing and realistic phone-camera perspective.',
  film: 'When film is intended, describe analog colour response, film stock and subtle grain appropriate to the requested format.',
  snapshot: 'Prefer unposed timing, natural gestures and incidental everyday detail.',
  detail: 'Emphasize material response, believable skin tone and directional light.',
  amateur: 'Prefer informal timing, slightly imperfect framing and ordinary available light.',
};
export function profilePrompt(prompt: string, profile?: keyof typeof photographicProfiles): string {
  return profile ? `${prompt}\nFor photographic briefs only, when consistent with the requested medium, era and style: ${photographicProfiles[profile]}` : prompt;
}
