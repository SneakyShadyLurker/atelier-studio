import { Hono } from 'hono';
import { createUserTokenBucket } from '../lifecycle/rateLimit';
import { findModelForUser, publicModelsForUser } from '../providers/registry';
import type { AppEnv } from '../server-env';
import { queueFullResponse } from './_http';

// 10 probes / 30s window (3s/token); idle bucket evicts after 5 minutes.
const probeBucket = createUserTokenBucket({
  capacity: 10,
  refillIntervalMs: 3_000,
  idleEvictMs: 5 * 60_000,
  sweepIntervalMs: 5 * 60_000,
});

// `c.var.healthSnapshot()` is a cached pointer into the lifecycle health
// probe (see `lifecycle/health-probe.ts`) — no upstream probe per request.
// `private, max-age=15` lets multi-tab opens dedupe at the browser layer
// without diverging from the 30s client `refetchInterval` (web/src/api/
// models.ts). Keep < the client interval so the cache-window never extends
// staleness beyond the polling cadence.
export const modelsRoutes = new Hono<AppEnv>().get('/models', async (c) => {
  const models = await publicModelsForUser(c.var.config, {
    userId: c.var.userId,
    keyStore: c.var.keyStore,
    availability: c.var.healthSnapshot(),
  });
  c.header('Cache-Control', 'private, max-age=15');
  return c.json(models);
});

modelsRoutes.post('/models/:modelId/probe', async (c) => {
  const modelId = c.req.param('modelId');
  const entry = findModelForUser(modelId, c.var.config, c.var.userId);
  if (!entry) {
    return c.json({ error: 'not found' }, 404);
  }
  if (entry.model.pool === 'local') {
    const budget = probeBucket.take(c.var.userId);
    if (!budget.ok) {
      const retryAfterSeconds = Math.max(1, Math.ceil(budget.retryAfterMs / 1000));
      return queueFullResponse(c, retryAfterSeconds, {
        reason: 'user',
        retryAfterMs: budget.retryAfterMs,
      });
    }
  }
  await c.var.probeModelNow(modelId);
  const models = await publicModelsForUser(c.var.config, {
    userId: c.var.userId,
    keyStore: c.var.keyStore,
    availability: c.var.healthSnapshot(),
  });
  c.header('Cache-Control', 'no-store');
  return c.json(models);
});
