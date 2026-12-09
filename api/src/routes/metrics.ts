import { Hono } from 'hono';
import { createUserTokenBucket } from '../lifecycle/rateLimit';
import type { AppEnv } from '../server-env';
import { parseBody } from './_http';
import { MetricsBody } from './metrics.schema';

// 5 tokens/s refill (200ms/token), burst 20; idle bucket evicts after 60s.
const metricsBucket = createUserTokenBucket({
  capacity: 20,
  refillIntervalMs: 200,
  idleEvictMs: 60_000,
  sweepIntervalMs: 5 * 60_000,
});

function loggableMetric(body: MetricsBody): Record<string, unknown> {
  if (body.kind === 'vitals') {
    return {
      kind: body.kind,
      name: body.name,
      value: body.value,
      ...(body.delta !== undefined ? { delta: body.delta } : {}),
      ...(body.rating !== undefined ? { rating: body.rating } : {}),
    };
  }
  return {
    kind: body.kind,
    messageChars: body.message.length,
  };
}

export const metricsRoutes = new Hono<{ Variables: AppEnv['Variables'] }>().post('/_metrics', async (c) => {
  if (!metricsBucket.take(c.var.userId).ok) return c.body(null, 429);

  // Through the shared funnel so the 400 shape stays single-sourced. Bad JSON
  // now returns the funnel's `invalid JSON` 400 (was a generic validation
  // failure); harmless here — the caller is navigator.sendBeacon, which
  // discards the response.
  const parsed = await parseBody(c, MetricsBody);
  if (!parsed.ok) return parsed.response;

  const body = parsed.value;
  if (body.kind === 'vitals') {
    c.var.logger.info({ userId: c.var.userId, metric: loggableMetric(body) }, 'web-vitals');
  } else {
    c.var.logger.warn({ userId: c.var.userId, render_error: loggableMetric(body) }, 'frontend-render-error');
  }
  return c.body(null, 204);
});

export default metricsRoutes;
