import type { TextModelWarmRequest } from '@atelier/shared';
import { z } from 'zod';
import { maxUtf16Length } from '../validation/stringLength';
import type { AssertWire, MatchesWire } from '../validation/wireBinding';

export const TextModelWarmBody = z.object({
  modelId: z.string().trim().min(1).check(maxUtf16Length(128)).optional(),
  intent: z.enum(['ai-fill', 'vision']).optional(),
});

type _TextModelWarmWire = AssertWire<MatchesWire<typeof TextModelWarmBody, TextModelWarmRequest>>;
