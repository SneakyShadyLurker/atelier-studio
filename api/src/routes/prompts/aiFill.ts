import { Hono } from 'hono';
import type { AiFillBackendFrame, AiFillBatchSseEvent } from '@atelier/shared';
import {
  resolveAiFillModel, runFillGroup, runSingleFill, SAFE_ERROR_MESSAGE, singleFillTimeout,
} from '../../orchestrator/singleAiFill';
import type { AppEnv } from '../../server-env';
import { withLlmSlot } from '../../lifecycle/withLlmSlot';
import { enhancePool } from '../../orchestrator/llmAdmission';
import { textModelFailureBody } from '../../providers/textRouting';
import { textLaneBackgroundSlots } from '../../providers/text/lane';
import { aiFillBatchRouteTimeoutMs } from '../../providers/text/textBudgets';
import { parseBody } from '../_http';
import { AiFillBatchRequestSchema, AiFillRequestSchema } from './aiFill.schema';
import { partitionAiFillBatch } from './aiFillGroups';
import { textFailureToSseError } from '../../lifecycle/llm-error';
import type { TextModelRecord } from '../../db/textProviders';

type BatchItemResult = Extract<AiFillBatchSseEvent, { event: 'result' }>['data']['items'][number];

/** The advisory `backend` frame naming the serving row. */
function backendFrame(model: TextModelRecord): AiFillBackendFrame {
  return { modelId: model.id, label: model.displayName };
}

export const aiFillRoutes = new Hono<AppEnv>().post('/prompts/ai-fill', async (c) => {
  const parsed = await parseBody(c, AiFillRequestSchema);
  if (!parsed.ok) return parsed.response;
  const resolved = resolveAiFillModel(c.var, parsed.value.modelId);
  if (!resolved.ok) return c.json(textModelFailureBody(resolved.reason), 409);
  return withLlmSlot(c, enhancePool, c.var.userId, 2, () => ({
    timeoutMs: singleFillTimeout(c.var.config, resolved),
    disconnect: c.req.raw.signal,
    run: async ({ send, signal, timedOut, clientDisconnected }) => {
      try {
        send('backend', backendFrame(resolved.model));
        const result = await runSingleFill(c.var, { ...parsed.value, simulate: parsed.value.simulate === true }, resolved, signal);
        send(result.event, result.data);
      } catch (error) {
        // The stream reader can cancel before the request signal aborts.
        if (clientDisconnected() || (signal.aborted && !timedOut())) return;
        c.var.logger[timedOut() ? 'warn' : 'error'](
          { err: error, event: timedOut() ? 'ai_fill_timeout' : 'ai_fill_crash', userId: c.var.userId },
          'ai-fill failed',
        );
        send('error', textFailureToSseError(null, SAFE_ERROR_MESSAGE));
      }
    },
  }));
}).post('/prompts/ai-fill/batch', async (c) => {
  const parsed = await parseBody(c, AiFillBatchRequestSchema);
  if (!parsed.ok) return parsed.response;
  const { items, modelId } = parsed.value;
  const config = c.var.config;
  const logger = c.var.logger;
  const userId = c.var.userId;

  // The whole batch shares one image-model target, so one model serves it.
  const resolved = resolveAiFillModel(c.var, modelId);
  if (!resolved.ok) return c.json(textModelFailureBody(resolved.reason), 409);
  const textModel = resolved.model;
  const backgroundSlots = textLaneBackgroundSlots(resolved.provider.maxConcurrency);
  const timeoutMs = aiFillBatchRouteTimeoutMs(textModel.latencyProfile, config.RESILIENT_MAX_BACKOFF_MS);

  return withLlmSlot(c, enhancePool, userId, 2, () => ({
    timeoutMs,
    disconnect: c.req.raw.signal,
    run: async ({ send, signal, timedOut, clientDisconnected }) => {
      try {
        const aborted = () => signal.aborted || clientDisconnected();
        if (aborted()) return;
        send('backend', backendFrame(textModel));
        const groups = partitionAiFillBatch(items.map((item, index) => ({ item, index })), backgroundSlots);
        const settled = await Promise.allSettled(groups.map((group) =>
          runFillGroup(c.var, group, modelId, resolved, signal, { groups: groups.length }),
        ));
        if (aborted()) return;
        const results = settled.flatMap((group) => {
          if (group.status === 'rejected') throw group.reason;
          return group.value;
        });
        // The server owns recovery. Never let a client fallback restart an
        // exhausted attempt budget or discard previously resolved slots.
        const [first] = results;
        const firstError = first?.event === 'error' ? JSON.stringify(first.data) : undefined;
        if (first?.event === 'error' && results.every((result) =>
          result.event === 'error' && (result.data === first.data || JSON.stringify(result.data) === firstError))) {
          send('error', first.data);
          return;
        }
        const outcomes: BatchItemResult[] = results.map((result) => {
          if (result.event === 'result') return { ok: true, ...result.data };
          const { message, code, moderation, retryAfterSeconds } = result.data;
          if (moderation || code === 'quota-exhausted' || code === 'over-length') {
            return { ok: false, terminal: 'provider-error', error: {
              message,
              ...(code ? { code } : {}),
              ...(moderation ? { moderation } : {}),
              ...(retryAfterSeconds === undefined ? {} : { retryAfterSeconds }),
            } };
          }
          const refused = code === 'refusal' || code === 'content-filter';
          return { ok: false, terminal: refused ? 'refusal' : 'provider-error' };
        });
        send('result', { items: outcomes });
      } catch (error) {
        if (clientDisconnected()) return;
        logger[timedOut() ? 'warn' : 'error'](
          { err: error, event: timedOut() ? 'ai_fill_batch_timeout' : 'ai_fill_batch_crash', userId },
          'ai-fill batch failed',
        );
        send('error', textFailureToSseError(null, SAFE_ERROR_MESSAGE));
      }
    },
  }));
});
