import { z } from 'zod';
import { maxUtf16Length } from './stringLength';
import { MAX_PROMPT_CHARS } from '@atelier/shared';
import {
  AI_FILL_MAX_INPUT_CHARS,
  AI_FILL_MAX_INSTRUCTION_CHARS,
  AI_FILL_MAX_SLOTS,
  staticSegmentsLength,
} from '@atelier/shared/ai-fill';

export const AiFillItemSchema = z
  .object({
    staticSegments: z.array(z.string()).min(2).max(AI_FILL_MAX_SLOTS + 1),
    // An instruction is a throwaway compile directive — it never reaches the
    // image model (only the spliced final prompt does, capped below). So it is
    // bounded NOT by the image-prompt cap but by the text backend's input budget - see
    // AI_FILL_MAX_INSTRUCTION_CHARS. The total-input refine below is the real
    // ceiling; this per-item bound is the anti-abuse guard on a single field.
    instructions: z.array(z.string().trim().min(1).check(maxUtf16Length(AI_FILL_MAX_INSTRUCTION_CHARS))).min(1).max(AI_FILL_MAX_SLOTS),
  })
  .refine((v) => v.instructions.length === v.staticSegments.length - 1, {
    error: 'instructions.length must equal staticSegments.length - 1',
    path: ['instructions'],
  })
  .refine((v) => staticSegmentsLength(v.staticSegments) < MAX_PROMPT_CHARS, {
    error: 'prompt already exceeds the maximum length before filling',
    path: ['staticSegments'],
  })
  .refine(
    (v) =>
      staticSegmentsLength(v.staticSegments)
        + v.instructions.reduce((n, s) => n + s.length, 0)
        < AI_FILL_MAX_INPUT_CHARS,
    { error: 'total ai-fill input (static + instructions) is too large', path: ['instructions'] },
  );
