import { z } from 'zod';
import { MODEL_STEPS_MAX, MODEL_STEPS_MIN, type ModelStepsPutRequest, type MossFastModePutRequest } from '@atelier/shared';
import type { AssertWire, MatchesWire } from '../validation/wireBinding';
import { ModelIdParam } from './_schema';

export const ModelStepsModelParam = ModelIdParam;

// null resets to the model default; so does a value equal to it.
export const ModelStepsPutBody = z.object({
  steps: z.number().int().min(MODEL_STEPS_MIN).max(MODEL_STEPS_MAX).nullable(),
}).strict();
type _ModelStepsPutWire = AssertWire<MatchesWire<typeof ModelStepsPutBody, ModelStepsPutRequest>>;

export const MossFastModePutBody = z.object({ enabled: z.boolean() }).strict();
type _MossFastModePutWire = AssertWire<MatchesWire<typeof MossFastModePutBody, MossFastModePutRequest>>;
