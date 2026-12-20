import * as z from 'zod/mini';
import { MossPlanSchema } from './moss';
import { MAX_PROMPT_CHARS } from './promptLimits';

export const IDEOGRAM_MODES = ['auto', 'original', 'layout', 'diptych'] as const;
export const IDEOGRAM_PROFILES = ['auto', 'smartphone', 'candid', 'amateur', 'documentary', 'editorial', 'studio', 'film'] as const;
export const IDEOGRAM_ROLES = ['auto', 'identity', 'clothing', 'pose', 'environment', 'composition', 'style'] as const;

const field = z.string().check(z.regex(/\S/), z.maxLength(1600));
export const IdeogramPlanSchema = z.strictObject({
  scene: MossPlanSchema,
  background: field,
  aesthetics: field,
  lighting: field,
  medium: field,
  treatment: field,
});
export type IdeogramPlan = z.infer<typeof IdeogramPlanSchema>;

const choices = {
  mode: z.enum(IDEOGRAM_MODES),
  profile: z.optional(z.enum(IDEOGRAM_PROFILES)),
  boxes: z.optional(z.boolean()),
  referenceMode: z.optional(z.enum(['edit', 'compose'])),
  roles: z.optional(z.array(z.enum(IDEOGRAM_ROLES)).check(z.maxLength(3))),
  plan: z.optional(IdeogramPlanSchema),
  // An accepted standalone preview or replay of a reference edit.
  caption: z.optional(z.string().check(z.regex(/\S/), z.maxLength(MAX_PROMPT_CHARS))),
};
export const IdeogramOptionsSchema = z.strictObject(choices).check(z.refine((v) =>
  !(v.plan && v.caption) && !(v.mode === 'original' && (v.plan !== undefined || v.caption !== undefined || v.boxes === true))));
export type IdeogramOptions = z.infer<typeof IdeogramOptionsSchema>;
export const IdeogramSceneSchema = z.object({
  ...choices,
  conditioning: z.optional(z.string()),
  fallback: z.optional(z.string()),
  estimatedTokens: z.optional(z.int()),
});
export type IdeogramScene = z.infer<typeof IdeogramSceneSchema>;

export function ideogramSettings({ mode, boxes, profile, roles, referenceMode }: IdeogramOptions): IdeogramOptions {
  return { mode, boxes, profile, roles, referenceMode };
}
