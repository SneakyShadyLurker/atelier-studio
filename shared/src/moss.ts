import * as z from 'zod/mini';

export const MOSS_MODES = ['auto', 'original', 'enhance', 'preserve', 'layout', 'diptych'] as const;
export type MossMode = typeof MOSS_MODES[number];
const id = z.string().check(z.regex(/^[A-Za-z0-9_-]{1,32}$/));
const description = z.string().check(z.regex(/\S/), z.maxLength(6000));
const edge = z.int().check(z.gte(0), z.lte(1000));
const item = z.strictObject({
  label: z.enum(['character', 'object', 'text']),
  caption: description,
  subjectId: z.optional(id),
  text: z.optional(description),
  // Editable global canvas coordinates. Dispatch converts to centred pixel yxyx.
  bbox: z.tuple([edge, edge, edge, edge]),
});

export const MossPlanSchema = z.strictObject({
  version: z.literal(1),
  canvas: z.enum(['single', 'multi_panel', 'collage']),
  summary: description,
  subjects: z.array(z.strictObject({ id, description })).check(z.maxLength(24)),
  items: z.array(item).check(z.minLength(1), z.maxLength(48)),
}).check(z.refine((plan) => {
  const people = new Map(plan.subjects.map((s) => [s.id, s.description]));
  if (people.size !== plan.subjects.length) return false;
  const used = new Set<string>();
  let length = plan.summary.length;
  for (const region of plan.items) {
    const [x0, y0, x1, y1] = region.bbox;
    if (x1 <= x0 || y1 <= y0) return false;
    if ((region.label === 'text') !== (region.text !== undefined)) return false;
    if ((region.label === 'character') !== (region.subjectId !== undefined)) return false;
    length += region.caption.length + (region.text?.length ?? 0);
    if (region.subjectId !== undefined) {
      const identity = people.get(region.subjectId);
      if (!identity) return false;
      used.add(region.subjectId);
      length += identity.length;
    }
  }
  return used.size === people.size && length <= 18000;
}, 'Check box dimensions, subject assignments, lettering and total description length'));
export type MossPlan = z.infer<typeof MossPlanSchema>;
export const MossOptionsSchema = z.strictObject({
  mode: z.enum(MOSS_MODES),
  plan: z.optional(MossPlanSchema),
}).check(z.refine(({ mode, plan }) => !plan || (mode !== 'original' && mode !== 'enhance')));
export type MossOptions = z.infer<typeof MossOptionsSchema>;
export const MossPreviewSchema = z.object({
  prose: z.string(),
  plan: z.optional(MossPlanSchema),
  conditioning: z.string(),
  fallback: z.optional(z.string()),
});
export type MossPreview = z.infer<typeof MossPreviewSchema>;
