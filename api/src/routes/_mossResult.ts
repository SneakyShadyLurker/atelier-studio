import type { Context } from 'hono';
import { SSE_QUOTA_EXHAUSTED_CODE } from '@atelier/shared';
import { createLlmSseStream, type LlmSseContext } from '../lifecycle/llm-sse';
import { withLlmSlot } from '../lifecycle/withLlmSlot';
import { enhancePool } from '../orchestrator/llmAdmission';
import { WriterQuotaError } from '../orchestrator/rewriteBatchPrompt';
import { sseHeaders } from '../lifecycle/sse';
import { TEXT_ROUTE_TIMEOUT_MARGIN_MS } from '../providers/text/textBudgets';
import type { AppEnv } from '../server-env';
import { NO_STORE_CACHE_CONTROL } from './_http';

// Preview and curation acquire per call. Explicit Enhance must reject a
// busy pool before opening SSE so retrying cannot repeat a paid first call.
export function mossResult(
  c: Context<AppEnv>,
  timeoutMs: number,
  run: (signal: AbortSignal, admittedEnhance: boolean) => Promise<Response>,
  enhance = false,
): Response {
  const name = c.req.path.includes('/ideogram/') ? 'Ideogram' : 'MOSS';
  const acceptsStream = c.req.header('Accept')?.split(',').some((range) => {
    const [type, ...params] = range.toLowerCase().split(';');
    return type?.trim() === 'text/event-stream' && !params.some((p) => /^\s*q\s*=\s*0(?:\.0*)?\s*$/.test(p));
  });
  if (!acceptsStream) return c.json({ error: name + ' requests require Accept: text/event-stream.' }, 406);
  const disconnect = c.req.raw.signal;

  const execute = async (ctx: LlmSseContext) => {
    try {
      const result = await run(ctx.signal, enhance);
      if (ctx.clientDisconnected()) return;
      if (ctx.timedOut()) {
        ctx.send('error', { message: 'The ' + name + ' request timed out.' });
        return;
      }
      if (ctx.signal.aborted) return;
      const data: unknown = await result.json();
      if (result.ok) {
        ctx.send('done', data);
        return;
      }
      const message = data && typeof data === 'object' && 'error' in data && typeof data.error === 'string'
        ? data.error : 'The ' + name + ' request failed.';
      ctx.send('error', { message, ...(result.status === 422 ? { code: 'refusal' } : {}) });
    } catch (error) {
      if (ctx.clientDisconnected()) return;
      if (error instanceof WriterQuotaError) {
        ctx.send('error', { message: error.message, code: SSE_QUOTA_EXHAUSTED_CODE, retryAfterSeconds: error.retryAfterSeconds });
      } else ctx.send('error', { message: 'The ' + name + ' request failed.' });
    }
  };
  const options = { disconnect, timeoutMs: timeoutMs + TEXT_ROUTE_TIMEOUT_MARGIN_MS };
  if (enhance) return withLlmSlot(c, enhancePool, c.var.userId, 5, () => ({ ...options, run: execute }));
  const stream = createLlmSseStream(options, execute);
  return c.body(stream, 200, { ...sseHeaders(), 'Cache-Control': NO_STORE_CACHE_CONTROL + ', no-transform' });
}
