import { z } from 'zod';
import { BYOK_KEY_MAX_LENGTH, BYOK_KEY_MIN_LENGTH, type PutKeyRequest } from '@atelier/shared';
import type { AssertWire, MatchesWire } from '../validation/wireBinding';
import { maxUtf16Length } from '../validation/stringLength';

export const PutKeyBody = z.object({
  key: z
    .string()
    .trim()
    .min(BYOK_KEY_MIN_LENGTH)
    .check(maxUtf16Length(BYOK_KEY_MAX_LENGTH))
    .regex(/^[A-Za-z0-9_\-.]+$/, 'invalid key shape'),
});

export type PutKeyBody = z.infer<typeof PutKeyBody>;
type _PutKeyWire = AssertWire<MatchesWire<typeof PutKeyBody, PutKeyRequest>>;
