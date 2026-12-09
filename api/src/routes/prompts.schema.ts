import type {
  ApplyDimensionsRequest,
  CreateDimensionRequest,
  CreateTemplateRequest,
  DiagnoseSelectionRequest,
  DraftTemplateRequest,
  DraftVariableListRequest,
  PatchDimensionRequest,
  PatchOptionRequest,
  PatchTemplateRequest,
  ReplaceOptionRequest,
  ReplaceTagRequest,
  RescueDimensionsRequest,
} from '@atelier/shared';
import type { AssertWire, MatchesWire } from '../validation/wireBinding';
import { z } from 'zod';
import { maxUtf16Length } from '../validation/stringLength';
import {
  DIMENSION_DESCRIPTION_MAX_CHARS,
  LIST_DESCRIPTION_MAX_CHARS,
  LIST_OPTION_DEFAULT_WEIGHT,
  LIST_OPTION_WEIGHT_MAX,
  LIST_OPTION_WEIGHT_MIN,
  PROMPT_LIBRARY_NAME_MAX_CHARS,
  TEMPLATE_DESCRIPTION_MAX_CHARS,
  TEMPLATE_NOTES_MAX_CHARS,
} from '@atelier/shared/prompt-limits';
import { PROMPT_ARRAY_TRANSPORT_MAX, TEMPLATE_BODY_HARD_MAX } from '../prompts/limits';
import { modelIdSchema, NameOnlyBody, NameSchema, uuidParam } from './_schema';
import { LIST_OPTION_VALUE_MAX_CHARS } from '@atelier/shared/list-draft';

export const IdParam = uuidParam('id');

const optionValueSchema = z.string().trim().min(1).check(maxUtf16Length(LIST_OPTION_VALUE_MAX_CHARS));
const optionWeightSchema = z.number().int().min(LIST_OPTION_WEIGHT_MIN).max(LIST_OPTION_WEIGHT_MAX);
const uniqueTagIdsSchema = z.array(z.uuid()).max(50)
  .refine((a) => new Set(a).size === a.length, { error: 'tagIds must be unique' });
const dimensionDescriptionSchema = z.string().trim().min(1).check(maxUtf16Length(DIMENSION_DESCRIPTION_MAX_CHARS));

function assertNoDirectTagOverlap(
  tagIds: readonly string[] | undefined,
  excludeTagIds: readonly string[] | undefined,
  ctx: z.RefinementCtx,
): void {
  if (!tagIds || !excludeTagIds || excludeTagIds.length === 0) return;
  const excluded = new Set(excludeTagIds);
  if (tagIds.some((tagId) => excluded.has(tagId))) {
    ctx.addIssue({ code: 'custom', message: 'the same tag cannot be both require and exclude' });
  }
}

export const TemplateCreate = z.object({
  name: NameSchema,
  body: z.string().min(1).check(maxUtf16Length(TEMPLATE_BODY_HARD_MAX)),
  notes: z.string().check(maxUtf16Length(TEMPLATE_NOTES_MAX_CHARS)).optional(),
}).strict();

export const TemplatePatch = z.object({
  name: NameSchema.optional(),
  body: z.string().min(1).check(maxUtf16Length(TEMPLATE_BODY_HARD_MAX)).optional(),
  notes: z.string().check(maxUtf16Length(TEMPLATE_NOTES_MAX_CHARS)).nullable().optional(),
}).strict().refine(
  (b) => b.name !== undefined || b.body !== undefined || b.notes !== undefined,
  { error: 'at least one of name, body, notes required' },
);

export const ListCreate = NameOnlyBody;
export const ListPatch = NameOnlyBody;

// The list draft's body (spec R2.2): `options` are the editor's rows as they
// stand, the base its changes address by position.
export const DraftListBody = z.object({
  modelId: modelIdSchema.optional(),
  mode: z.enum(['create', 'extend', 'rework']),
  name: NameSchema.optional(),
  options: z.array(z.object({
    value: optionValueSchema,
    weight: optionWeightSchema,
  }).strict()).max(PROMPT_ARRAY_TRANSPORT_MAX),
  description: z.string().trim().min(1).check(maxUtf16Length(LIST_DESCRIPTION_MAX_CHARS)).optional(),
}).strict()
  .refine((b) => b.mode !== 'create' || b.name === undefined, { error: 'A new list gets its name from the draft', path: ['name'] })
  .refine((b) => b.mode === 'create' || b.name !== undefined, { error: 'Name the list to draft', path: ['name'] })
  .refine((b) => b.mode !== 'create' || b.options.length === 0, { error: 'A new list starts without options', path: ['options'] })
  .refine((b) => b.mode !== 'rework' || b.options.length > 0, { error: 'Only a list with options can be reworked', path: ['options'] })
  .refine(
    (b) => b.description !== undefined || (b.mode === 'extend' && b.options.length > 0),
    { error: 'Describe the list or the changes to make', path: ['description'] },
  );

const ReplaceOption = z.object({
  id: z.uuid().optional(),
  value: optionValueSchema,
  tagIds: uniqueTagIdsSchema,
  excludeTagIds: uniqueTagIdsSchema.optional(),
  sortOrder: z.number().int().min(0),
  weight: optionWeightSchema.default(LIST_OPTION_DEFAULT_WEIGHT),
}).superRefine((option, ctx) => {
  assertNoDirectTagOverlap(option.tagIds, option.excludeTagIds, ctx);
});

export const OptionsReplace = z.object({
  options: z.array(ReplaceOption).max(PROMPT_ARRAY_TRANSPORT_MAX).refine(
    (options) => {
      const ids = options.flatMap((option) => option.id === undefined ? [] : [option.id]);
      return new Set(ids).size === ids.length;
    },
    { error: 'option ids must be unique' },
  ),
}).strict();

export const OptionPatch = z.object({
  value: optionValueSchema.optional(),
  tagIds: uniqueTagIdsSchema.optional(),
  excludeTagIds: uniqueTagIdsSchema.optional(),
  sortOrder: z.number().int().min(0).optional(),
  weight: optionWeightSchema.optional(),
}).strict().superRefine((option, ctx) => {
  assertNoDirectTagOverlap(option.tagIds, option.excludeTagIds, ctx);
  if (
    option.value === undefined
    && option.tagIds === undefined
    && option.excludeTagIds === undefined
    && option.sortOrder === undefined
    && option.weight === undefined
  ) {
    ctx.addIssue({ code: 'custom', message: 'at least one field must be supplied' });
  }
});

export const OptionIdParam = z.object({
  listId: z.uuid(),
  optionId: z.uuid(),
});

export const DimensionCreate = z.object({
  name: NameSchema,
  description: dimensionDescriptionSchema.optional(),
}).strict();

export const DimensionPatch = z.object({
  name: NameSchema.optional(),
  description: dimensionDescriptionSchema.nullable().optional(),
}).strict().refine(
  (body) => body.name !== undefined || body.description !== undefined,
  { error: 'at least one of name, description required' },
);

const ReplaceTag = z.object({
  id: z.uuid().optional(),
  label: z.string().trim().min(1).check(maxUtf16Length(PROMPT_LIBRARY_NAME_MAX_CHARS)),
  parentId: z.uuid().nullable().optional(),
  sortOrder: z.number().int().min(0),
});

export const TagsReplace = z.object({
  tags: z.array(ReplaceTag).max(PROMPT_ARRAY_TRANSPORT_MAX),
}).strict();

export const OrderBody = z.object({
  orderedIds: z.array(z.uuid()).min(1).max(PROMPT_ARRAY_TRANSPORT_MAX),
}).strict();

export const ApplyDimensions = z.object({
  proposalId: z.uuid(),
  acceptedBundleKeys: z.array(z.string().min(1).check(maxUtf16Length(200))).max(PROMPT_ARRAY_TRANSPORT_MAX),
  acceptUnsatisfiableTemplates: z.array(z.string().min(1).check(maxUtf16Length(PROMPT_LIBRARY_NAME_MAX_CHARS))).max(PROMPT_ARRAY_TRANSPORT_MAX).optional(),
  // Accepted and ignored: a tab built before the per-template contract may
  // still send it, and this strict schema would otherwise answer it 400.
  overrideCoherence: z.boolean().optional(),
}).strict();

export const RescueDimensions = z.object({
  modelId: modelIdSchema.optional(),
  proposalId: z.uuid(),
  templateName: z.string().min(1).check(maxUtf16Length(200)),
}).strict();

export const DiagnoseSelection = z.object({
  proposalId: z.uuid(),
  acceptedBundleKeys: z.array(z.string().min(1).check(maxUtf16Length(200))).max(PROMPT_ARRAY_TRANSPORT_MAX),
}).strict();

export const DraftTemplateRequestSchema = z.object({
  modelId: modelIdSchema.optional(),
  name: NameSchema,
  existingBody: z.string().check(maxUtf16Length(TEMPLATE_BODY_HARD_MAX)),
  description: z.string().trim().min(1).check(maxUtf16Length(TEMPLATE_DESCRIPTION_MAX_CHARS)).optional(),
}).strict().refine(
  // A filled body is reworked from the user's change instructions; without them
  // (a stale tab on the old continue-the-body flow) the answer would be a guess.
  (body) => body.existingBody.trim() === '' || body.description !== undefined,
  { error: 'Say what to change in the template', path: ['description'] },
);

// Only modelId provides image context. Server unconditionally recomputes
// the prior diagnosis from its own DB on every call — never trusts the
// client. (This closes prompt injection via user-controlled
// template/list/dimension names in the previous priorDiagnosis path.)
export const InferRequestBody = z.looseObject({ modelId: modelIdSchema.optional() });

type _TemplateCreateWire = AssertWire<MatchesWire<typeof TemplateCreate, CreateTemplateRequest>>;
type _TemplatePatchWire = AssertWire<MatchesWire<typeof TemplatePatch, PatchTemplateRequest>>;
type _ReplaceOptionWire = AssertWire<MatchesWire<typeof ReplaceOption, ReplaceOptionRequest>>;
type _OptionPatchWire = AssertWire<MatchesWire<typeof OptionPatch, PatchOptionRequest>>;
type _DimensionCreateWire = AssertWire<MatchesWire<typeof DimensionCreate, CreateDimensionRequest>>;
type _DimensionPatchWire = AssertWire<MatchesWire<typeof DimensionPatch, PatchDimensionRequest>>;
type _ReplaceTagWire = AssertWire<MatchesWire<typeof ReplaceTag, ReplaceTagRequest>>;
type _DraftVariableListRequestWire = AssertWire<MatchesWire<typeof DraftListBody, DraftVariableListRequest>>;
type _DraftTemplateRequestWire = AssertWire<MatchesWire<typeof DraftTemplateRequestSchema, DraftTemplateRequest>>;
type _RescueDimensionsRequestWire = AssertWire<MatchesWire<typeof RescueDimensions, RescueDimensionsRequest>>;
type _DiagnoseSelectionRequestWire = AssertWire<MatchesWire<typeof DiagnoseSelection, DiagnoseSelectionRequest>>;
type _ApplyDimensionsRequestWire = AssertWire<MatchesWire<typeof ApplyDimensions, ApplyDimensionsRequest & { readonly overrideCoherence?: boolean }>>;
