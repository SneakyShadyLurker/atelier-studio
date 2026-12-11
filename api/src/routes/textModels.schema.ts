import { z } from 'zod';
import { TEXT_REASONING_EFFORT_VALUES, TEXT_USER_TASKS, type TextModelTaskPutRequest } from '@atelier/shared';
import type { AssertWire, MatchesWire } from '../validation/wireBinding';

// Only user-pickable tasks: the admin-only caption writer answers 400.
export const TextModelTaskParam = z.object({
  task: z.enum(TEXT_USER_TASKS),
});

// `modelId` is a text model row id; null clears the pick and its effort. An
// omitted effort keeps the stored one while the new model offers it, otherwise
// none (the model's default applies); null clears it.
export const TextModelTaskPutBody = z.object({
  modelId: z.string().min(1).max(64).nullable(),
  effort: z.enum(TEXT_REASONING_EFFORT_VALUES).nullable().optional(),
});
type _TaskPutWire = AssertWire<MatchesWire<typeof TextModelTaskPutBody, TextModelTaskPutRequest>>;
