import { IdeogramOptionsSchema, MossOptionsSchema, type GenerateRequest } from '@atelier/shared';
import type { AssertWire, MatchesWire } from '../validation/wireBinding';
import { z } from 'zod';
import { maxUtf16Length } from '../validation/stringLength';
import { AiFillItemSchema } from '../validation/aiFillItem';
import { refImageIdsSchema } from './_schema';
import { MAX_PROMPT_CHARS, MAX_TILE_COUNT, RATIO_VALUES, VIDEO_DURATION_FRAMES } from '@atelier/shared';

// Pure shape validation. Model existence and ratio support are checked in
// the route handler against the live Config-derived registry — the schema
// stays config-free so it isn't tempted to reach for module-scope state.
export const GenerateRequestSchema = z.object({
  collectionId: z.string().min(1).optional(),
  ideogram: z.optional(IdeogramOptionsSchema),
  moss: z.optional(MossOptionsSchema),
  prompt: z.string().trim().check(maxUtf16Length(MAX_PROMPT_CHARS)),
  aiFill: AiFillItemSchema.optional(),
  retryAiFillBatchId: z.uuid().optional(),
  modelId: z.string().min(1),
  ratio: z.enum(RATIO_VALUES),
  count: z.number().int().min(1).max(MAX_TILE_COUNT),
  seed: z.number().int().nonnegative().optional(),
  refImageIds: refImageIdsSchema.min(1).optional(),
  i2vSourceUploadId: z.uuid().optional(),
  extendsTileId: z.string().min(1).optional(),
  motionPrompt: z.string().check(maxUtf16Length(MAX_PROMPT_CHARS)).optional(),
  // Shape-only: membership in the SELECTED model's supportedDurations is
  // re-checked in the route, same split as ratio.
  durationFrames: z.literal(VIDEO_DURATION_FRAMES).optional(),
  provenance: z.object({
    templateId: z.string().min(1),
    rollSeed: z.number().int().nonnegative(),
    pins: z.record(z.string(), z.string()),
  }).optional(),
  // Identity of one logical roll per user, not a payload fingerprint.
  idempotencyKey: z.string().min(1).max(64).optional(),
}).refine((value) => {
  const sources = Number(value.aiFill !== undefined) + Number(value.retryAiFillBatchId !== undefined);
  return value.prompt === '' ? sources === 1 && value.idempotencyKey !== undefined : sources === 0;
}, { path: ['prompt'], error: 'Supply a prompt or a single queued fill with an idempotency key' });

type _GenerateRequestWire = AssertWire<MatchesWire<typeof GenerateRequestSchema, GenerateRequest>>;
