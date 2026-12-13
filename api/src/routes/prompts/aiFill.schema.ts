import type { AiFillBatchRequest, AiFillRequest } from '@atelier/shared';
import type { AssertWire, MatchesWire } from '../../validation/wireBinding';
import { z } from 'zod';
import { AiFillItemSchema } from '../../validation/aiFillItem';
import { AI_FILL_BATCH_MAX, AI_FILL_MAX_INPUT_CHARS, staticSegmentsLength } from '@atelier/shared/ai-fill';

export const AiFillRequestSchema = AiFillItemSchema.and(
  z.object({
    modelId: z.string().min(1),
    // Simulate-only preview flag — same path as Generate. Optional; absent =
    // Generate path.
    simulate: z.boolean().optional(),
  }),
);

export const AiFillBatchRequestSchema = z
  .object({
    items: z.array(AiFillItemSchema).min(1).max(AI_FILL_BATCH_MAX),
    modelId: z.string().min(1),
  })
  .refine(
    (value) => value.items.reduce(
      (batchTotal, item) => batchTotal
        + staticSegmentsLength(item.staticSegments)
        + item.instructions.reduce((total, instruction) => total + instruction.length, 0),
      0,
    ) < AI_FILL_MAX_INPUT_CHARS,
    {
      error: 'total ai-fill batch input (static + instructions across all items) is too large',
      path: ['items'],
    },
  );

export type AiFillRequestParsed = z.infer<typeof AiFillRequestSchema>;
export type AiFillBatchRequestParsed = z.infer<typeof AiFillBatchRequestSchema>;

type _AiFillRequestWire = AssertWire<MatchesWire<typeof AiFillRequestSchema, AiFillRequest>>;
type _AiFillBatchRequestWire = AssertWire<MatchesWire<typeof AiFillBatchRequestSchema, AiFillBatchRequest>>;
