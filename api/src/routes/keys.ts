import { BYOK_NOT_CONFIGURED_ERROR, RECOVERY_REQUIRED_ERROR } from '@atelier/shared';
import type { ApiErrorCode, ByokKeyStatus } from '@atelier/shared';
import { Hono } from 'hono';
import { probeGoogleKey } from '../providers/google';
import type { AppEnv } from '../server-env';
import { parseBody } from './_http';
import { PutKeyBody } from './keys.schema';
import { ensureUser } from '../db/users';
import { RECOVERY_REQUIRED_MESSAGE, RecoveryRequiredError } from '../keystore';
import { createUserConcurrencyGate } from '../lifecycle/rateLimit';

const PROBE_TIMEOUT_MS = 10_000;
const keyProbeGate = createUserConcurrencyGate({ maxGlobal: 4, maxPerUser: 1 });

export function resetKeyProbeRuntimeForTests(): void {
  keyProbeGate.resetForTests();
}

export const keysRoutes = new Hono<AppEnv>()
  .get('/keys/google', (c) => {
    if (!c.var.keyStore) {
      return c.json({ error: BYOK_NOT_CONFIGURED_ERROR }, 503);
    }

    const row = c.var.db
      .query<{ fingerprint: string; updated_at: number }, [string, string]>(
        `SELECT fingerprint, updated_at
           FROM user_provider_keys
          WHERE user_id = ? AND provider = ?`,
      )
      .get(c.var.userId, 'google');

    const status: ByokKeyStatus = row
      ? { present: true, fingerprint: row.fingerprint, updatedAt: row.updated_at }
      : { present: false };
    return c.json(status);
  })
  .put('/keys/google', async (c) => {
    if (!c.var.keyStore) {
      return c.json({ error: BYOK_NOT_CONFIGURED_ERROR }, 503);
    }

    const parsed = await parseBody(c, PutKeyBody);
    if (!parsed.ok) return parsed.response;

    if (!keyProbeGate.acquire(c.var.userId)) {
      return c.json({ error: 'key validation already in progress' as const }, 429);
    }
    const probe = await (async () => {
      try {
        return await probeGoogleKey(parsed.value.key, PROBE_TIMEOUT_MS);
      } finally {
        keyProbeGate.release(c.var.userId);
      }
    })();
    if (!probe.ok) {
      // Both failure kinds reach the user as one of two fixed messages; the
      // status and error class here are what tells a bad key from an outage.
      c.var.logger.warn(
        {
          event: 'byok_key_probe_failed',
          provider: 'google',
          failureKind: probe.reason,
          upstreamStatus: probe.status,
          ...(probe.errorType === undefined ? {} : { errorType: probe.errorType }),
        },
        'google key probe failed',
      );
    }
    if (!probe.ok && probe.reason === 'unavailable') {
      return c.json(
        { error: 'google unreachable' as const, code: 'GOOGLE_UNAVAILABLE' satisfies ApiErrorCode },
        503,
      );
    }
    if (!probe.ok) {
      return c.json(
        { error: 'google rejected the key' as const, code: 'GOOGLE_AUTH_FAILED' satisfies ApiErrorCode },
        400,
      );
    }

    let put: { fingerprint: string; updatedAt: number };
    try {
      const createdAt = Date.now();
      put = await c.var.keyStore.put(c.var.userId, 'google', parsed.value.key, {
        beforeWrite: () => {
          ensureUser(c.var.db, c.var.userId, createdAt);
        },
      });
    } catch (error) {
      if (error instanceof RecoveryRequiredError) {
        c.var.logger.warn(
          { event: 'byok_put_under_rotation', userId: c.var.userId, provider: 'google' },
          'BYOK put requires explicit recovery',
        );
        return c.json(
          { error: RECOVERY_REQUIRED_ERROR, message: RECOVERY_REQUIRED_MESSAGE },
          409,
        );
      }
      throw error;
    }
    const status: ByokKeyStatus = {
      present: true,
      fingerprint: put.fingerprint,
      updatedAt: put.updatedAt,
    };
    return c.json(status);
  })
  .delete('/keys/google', async (c) => {
    if (!c.var.keyStore) {
      return c.json({ error: BYOK_NOT_CONFIGURED_ERROR }, 503);
    }

    await c.var.keyStore.delete(c.var.userId, 'google');
    return new Response(null, { status: 204 });
  });
