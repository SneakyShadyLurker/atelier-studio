import type { Context } from 'hono';
import { createLlmSseStream } from '../lifecycle/llm-sse';
import { sseHeaders } from '../lifecycle/sse';
import { TEXT_ROUTE_TIMEOUT_MARGIN_MS } from '../providers/text/textBudgets';
import type { AppEnv } from '../server-env';
import { NO_STORE_CACHE_CONTROL } from './_http';

// Each rewrite already owns its admission slot. Only the transport needs to
// span the entire sequence, including the time between model calls.
export function mossResult(
  c: Context<AppEnv>,
  timeoutMs: number,
  run: (signal: AbortSignal) => Promise<Response>,
): Response {
  const acceptsStream = c.req.header('Accept')?.split(',').some((range) => {
    const [type, ...params] = range.toLowerCase().split(';');
    return type?.trim() === 'text/event-stream' && !params.some((p) => /^\s*q\s*=\s*0(?:\.0*)?\s*$/.test(p));
  });
  if (!acceptsStream) return c.json({ error: 'MOSS requests require Accept: text/event-stream.' }, 406);
  const disconnect = c.req.raw.signal;

  const stream = createLlmSseStream({ disconnect, timeoutMs: timeoutMs + TEXT_ROUTE_TIMEOUT_MARGIN_MS }, async (ctx) => {
    try {
      const result = await run(ctx.signal);
      if (ctx.clientDisconnected()) return;
      if (ctx.timedOut()) {
        ctx.send('error', { message: 'The MOSS request timed out.' });
        return;
      }
      if (ctx.signal.aborted) return;
      const data: unknown = await result.json();
      if (result.ok) {
        ctx.send('done', data);
        return;
      }
      const message = data && typeof data === 'object' && 'error' in data && typeof data.error === 'string'
        ? data.error : 'The MOSS request failed.';
      ctx.send('error', { message, ...(result.status === 422 ? { code: 'refusal' } : {}) });
    } catch {
      if (!ctx.clientDisconnected()) ctx.send('error', { message: 'The MOSS request failed.' });
    }
  });
  return c.body(stream, 200, { ...sseHeaders(), 'Cache-Control': NO_STORE_CACHE_CONTROL + ', no-transform' });
}
