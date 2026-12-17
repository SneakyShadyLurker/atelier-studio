import { z } from 'zod';
import {
  TEXT_DISPLAY_NAME_MAX_CHARS,
  TEXT_LATENCY_PROFILES,
  TEXT_MODEL_ID_MAX_CHARS,
  TEXT_MODEL_LIMITS,
  TEXT_PROMPT_VARIANTS,
  TEXT_PROTOCOLS,
  TEXT_PROVIDER_LIMITS,
  TEXT_REASONING_EFFORT_VALUES,
  TEXT_SCREEN_POLICIES,
  TEXT_STRUCTURED_OUTPUT_MODES,
  TEXT_TASKS,
  TEXT_TOKEN_FIELDS,
  validateTextProviderBaseUrl,
  type TextDefaultPutRequest,
  type TextModelCreateEntry,
  type TextModelPatchRequest,
  type TextProviderConnectionTestRequest,
  type TextProviderCreateRequest,
  type TextProviderPatchRequest,
  type TextWriterPutRequest,
} from '@atelier/shared';
import type { AssertWire, MatchesWire } from '../validation/wireBinding';
import { modelIdSchema } from './_schema';

// Admin text provider, model and routing bodies (spec § 10.2). Cross-field
// model rules (effort default in levels, image cap needs vision) live in the
// store, which owns them for every writer.

const rowId = z.string().min(1).max(64);

const displayName = z.string().min(1).max(TEXT_DISPLAY_NAME_MAX_CHARS);

/** Shared URL rule (spec § 9.2); answers its plain message and yields the normalized form. */
const baseUrl = z.string().max(2048).transform((value, ctx) => {
  const result = validateTextProviderBaseUrl(value);
  if (!result.ok) {
    ctx.addIssue({ code: 'custom', message: result.message });
    return z.NEVER;
  }
  return result.normalized;
});

const apiKey = z.string().min(1).max(4096);
const upstreamModelId = z.string().min(1).max(TEXT_MODEL_ID_MAX_CHARS);
const effort = z.enum(TEXT_REASONING_EFFORT_VALUES);

export const TextProviderParam = z.object({ id: rowId });
export const TextModelParam = z.object({ id: rowId, mid: rowId });

const maxConcurrency = z
  .number()
  .int()
  .min(TEXT_PROVIDER_LIMITS.maxConcurrency.min)
  .max(TEXT_PROVIDER_LIMITS.maxConcurrency.max)
  .nullable()
  .exactOptional();

const idleUnloadSeconds = z
  .number()
  .int()
  .min(TEXT_PROVIDER_LIMITS.idleUnloadSeconds.min)
  .max(TEXT_PROVIDER_LIMITS.idleUnloadSeconds.max)
  .nullable()
  .exactOptional();

export const TextProviderCreateBody = z.object({
  name: displayName,
  protocol: z.enum(TEXT_PROTOCOLS),
  baseUrl,
  preset: z.string().min(1).max(64).nullable().exactOptional(),
  apiKey: apiKey.exactOptional(),
  tokenField: z.enum(TEXT_TOKEN_FIELDS).exactOptional(),
  listModels: z.boolean().exactOptional(),
  maxConcurrency,
  idleUnloadSeconds,
});
type _ProviderCreateWire = AssertWire<MatchesWire<typeof TextProviderCreateBody, TextProviderCreateRequest>>;

/** `apiKey` replaces the stored key; null removes it. */
export const TextProviderPatchBody = z.object({
  name: displayName.exactOptional(),
  protocol: z.enum(TEXT_PROTOCOLS).exactOptional(),
  baseUrl: baseUrl.exactOptional(),
  preset: z.string().min(1).max(64).nullable().exactOptional(),
  apiKey: apiKey.nullable().exactOptional(),
  tokenField: z.enum(TEXT_TOKEN_FIELDS).exactOptional(),
  listModels: z.boolean().exactOptional(),
  maxConcurrency,
  idleUnloadSeconds,
  enabled: z.boolean().exactOptional(),
});
type _ProviderPatchWire = AssertWire<MatchesWire<typeof TextProviderPatchBody, TextProviderPatchRequest>>;

/** Unsaved draft; `probeModelId` is required when `listModels` is false (checked by the probe). */
export const TextProviderDraftTestBody = z.object({
  protocol: z.enum(TEXT_PROTOCOLS),
  baseUrl,
  apiKey: apiKey.exactOptional(),
  /** The field the provider will send output limits in; defaults to max_completion_tokens. */
  tokenField: z.enum(TEXT_TOKEN_FIELDS).exactOptional(),
  listModels: z.boolean().exactOptional(),
  probeModelId: upstreamModelId.exactOptional(),
});
type _DraftTestWire = AssertWire<MatchesWire<typeof TextProviderDraftTestBody, TextProviderConnectionTestRequest>>;

/** Saved provider test; `probeModelId` is needed only when listing is off or unsupported. */
export const TextProviderSavedTestBody = z.object({
  probeModelId: upstreamModelId.exactOptional(),
});

const hints = z.object({
  vision: z.boolean().exactOptional(),
  structuredOutput: z.enum(TEXT_STRUCTURED_OUTPUT_MODES).exactOptional(),
  reasoningLevels: z.array(effort).max(TEXT_REASONING_EFFORT_VALUES.length).exactOptional(),
  contextLength: z.number().int().positive().exactOptional(),
  maxOutputTokens: z.number().int().positive().exactOptional(),
});

export const TextModelsCreateBody = z.object({
  models: z.array(z.object({
    modelId: upstreamModelId,
    displayName: displayName.exactOptional(),
    /** List hints, used as the starting capability values. */
    hints: hints.exactOptional(),
  })).min(1).max(200),
});
type _ModelCreateEntryWire = AssertWire<MatchesWire<typeof TextModelsCreateBody.shape.models.element, TextModelCreateEntry>>;

export const TextModelPatchBody = z.object({
  displayName: displayName.exactOptional(),
  enabled: z.boolean().exactOptional(),
  screenRequests: z.boolean().exactOptional(),
  screenPolicy: z.enum(TEXT_SCREEN_POLICIES).exactOptional(),
  sortOrder: z.number().int().min(TEXT_MODEL_LIMITS.sortOrder.min).max(TEXT_MODEL_LIMITS.sortOrder.max).exactOptional(),
  vision: z.boolean().exactOptional(),
  maxImages: z.number().int().min(TEXT_MODEL_LIMITS.maxImages.min).max(TEXT_MODEL_LIMITS.maxImages.max).nullable().exactOptional(),
  structuredOutput: z.enum(TEXT_STRUCTURED_OUTPUT_MODES).exactOptional(),
  reasoningLevels: z.array(effort).max(TEXT_REASONING_EFFORT_VALUES.length).exactOptional(),
  reasoningDefault: effort.nullable().exactOptional(),
  temperature: z.number().min(TEXT_MODEL_LIMITS.temperature.min).max(TEXT_MODEL_LIMITS.temperature.max).nullable().exactOptional(),
  topP: z.number().min(TEXT_MODEL_LIMITS.topP.min).max(TEXT_MODEL_LIMITS.topP.max).nullable().exactOptional(),
  presencePenalty: z.number().min(TEXT_MODEL_LIMITS.presencePenalty.min).max(TEXT_MODEL_LIMITS.presencePenalty.max).nullable().exactOptional(),
  thinkingTemperature: z.number().min(TEXT_MODEL_LIMITS.temperature.min).max(TEXT_MODEL_LIMITS.temperature.max).nullable().exactOptional(),
  thinkingTopP: z.number().min(TEXT_MODEL_LIMITS.topP.min).max(TEXT_MODEL_LIMITS.topP.max).nullable().exactOptional(),
  thinkingPresencePenalty: z.number().min(TEXT_MODEL_LIMITS.presencePenalty.min).max(TEXT_MODEL_LIMITS.presencePenalty.max).nullable().exactOptional(),
  fixedOutputTokens: z.number().int().min(TEXT_MODEL_LIMITS.fixedOutputTokens.min).max(TEXT_MODEL_LIMITS.fixedOutputTokens.max).nullable().exactOptional(),
  latencyProfile: z.enum(TEXT_LATENCY_PROFILES).exactOptional(),
  promptVariant: z.enum(TEXT_PROMPT_VARIANTS).exactOptional(),
});
type _ModelPatchWire = AssertWire<MatchesWire<typeof TextModelPatchBody, TextModelPatchRequest>>;

export const TextRoutingScopeParam = z.object({
  scope: z.enum(['default', ...TEXT_TASKS]),
});

export const TextRoutingWriterParam = z.object({
  imageModelId: modelIdSchema,
});

/**
 * null clears the assignment and its effort. An omitted effort keeps the
 * stored one while the new model offers it, otherwise none; null clears it.
 */
export const TextRoutingDefaultBody = z.object({
  modelId: rowId.nullable(),
  effort: z.enum(TEXT_REASONING_EFFORT_VALUES).nullable().optional(),
});
type _DefaultPutWire = AssertWire<MatchesWire<typeof TextRoutingDefaultBody, TextDefaultPutRequest>>;

/** null clears the writer; `mode` defaults to 'prefer'; `effort` as the default body. */
export const TextRoutingWriterBody = z.object({
  modelId: rowId.nullable(),
  mode: z.enum(['lock', 'prefer']).default('prefer'),
  effort: z.enum(TEXT_REASONING_EFFORT_VALUES).nullable().optional(),
});
type _WriterPutWire = AssertWire<MatchesWire<typeof TextRoutingWriterBody, TextWriterPutRequest>>;
