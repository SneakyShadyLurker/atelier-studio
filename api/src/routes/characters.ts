import { Hono } from 'hono';
import type { AppEnv } from '../server-env';
import { draftPool } from '../orchestrator/llmAdmission';
import { TextAttempts } from '../providers/text/retry';
import { withLlmSlot } from '../lifecycle/withLlmSlot';
import { imageModelRouting, textModelFailureBody, textProviderForResolved } from '../providers/textRouting';
import { parseBody } from './_http';
import { BrainstormCharactersRequestSchema } from './characters.schema';
import { textFailureToSseError } from '../lifecycle/llm-error';
import { resolveFailoverTextModel, type ResolvedTextModelOk, type ResolveTextModelInput } from '../routing/textModelResolver';
import { brainstormRouteTimeoutMs, brainstormStreamDrainMs } from '../providers/text/textBudgets';
import { brainstormWritesLongConcepts } from '../prompts/brainstormCharactersSystemPrompt';

const SAFE_ERROR_MESSAGE = "Couldn't brainstorm characters. Please try again.";

export const charactersRoutes = new Hono<AppEnv>().post('/prompts/characters/brainstorm', async (c) => {
  const parsed = await parseBody(c, BrainstormCharactersRequestSchema);
  if (!parsed.ok) return parsed.response;

  const logger = c.var.logger;
  const userId = c.var.userId;
  const text = c.var.text;
  const { textModelId } = parsed.value;
  // The request pin must name an enabled model.
  if (textModelId !== undefined && !text.snapshot.current().models.has(textModelId)) {
    return c.json({ error: 'This text model is not available', issues: [{ path: ['textModelId'], message: 'unknown or turned off' }] }, 400);
  }
  const route: ResolveTextModelInput = {
    userId,
    task: 'brainstorm',
    ...imageModelRouting(c.var.config, parsed.value.modelId, userId),
    ...(textModelId === undefined ? {} : { requestPin: textModelId }),
  };
  const resolved = text.resolve(route);
  if (!resolved.ok) return c.json(textModelFailureBody(resolved.reason), 409);
  const partner = resolveFailoverTextModel((input) => text.resolve(input), route, resolved.model);
  const count = Math.min(parsed.value.count, c.var.config.BRAINSTORM_MAX_COUNT);
  const input = {
    count,
    modelId: parsed.value.modelId,
    ...(parsed.value.brief === undefined ? {} : { brief: parsed.value.brief }),
    ...(parsed.value.layout === undefined ? {} : { layout: parsed.value.layout }),
    ...(parsed.value.medium === undefined ? {} : { medium: parsed.value.medium }),
    ...(parsed.value.variationSeed === undefined ? {} : { variationSeed: parsed.value.variationSeed }),
  };

  // The longer stream drain of the two models that may serve (CLOUD_TIMEOUT_MS,
  // longer for slow models and for an image model whose concepts run long) is
  // the budget once one has opened; the open envelope of both sequential
  // attempts is added on top so a failover that finally opens is not cut off
  // mid-stream by the route deadline.
  const longConcepts = brainstormWritesLongConcepts(parsed.value.modelId);
  const drainMs = (model: ResolvedTextModelOk): number =>
    brainstormStreamDrainMs(model.model.latencyProfile, c.var.config.CLOUD_TIMEOUT_MS, longConcepts);
  const timeoutMs = brainstormRouteTimeoutMs(
    Math.max(drainMs(resolved), partner === null ? 0 : drainMs(partner)),
    c.var.config.BRAINSTORM_OPEN_TIMEOUT_MS,
    c.var.config.RESILIENT_MAX_ATTEMPTS,
    c.var.config.RESILIENT_MAX_BACKOFF_MS,
  );

  return withLlmSlot(c, draftPool, userId, 30, () => ({
    timeoutMs,
    disconnect: c.req.raw.signal,
    run: async ({ send, signal, timedOut, clientDisconnected }) => {
        // Brainstorm carries no image, so every model can write it. When the
        // selected model fails transiently (timeout / 5xx after its own retry
        // policy) before a single prompt was emitted, hand the run to the
        // partner once instead of failing the caller; the partner has none.
        // Refusals, quota, and permanent failures stay on the selected model.
        // Resolves to whether a terminal event was sent.
        const attempts = new TextAttempts();
        const run = async (current: ResolvedTextModelOk, fallback: ResolvedTextModelOk | null): Promise<boolean> => {
          const provider = textProviderForResolved(c.var.config, text, current.model);
          // Each model runs with the effort its own resolution returned.
          const reasoningEffort = current.effort;
          let emitted = 0;
          for await (const chunk of provider.brainstormCharacters(
            {
              ...input,
              attempts,
              ...(fallback ? { failoverAfter: c.var.config.RESILIENT_MAX_ATTEMPTS } : {}),
              ...(reasoningEffort === undefined ? {} : { reasoningEffort }),
            },
            signal,
          )) {
            if (signal.aborted) break;
            if (chunk.type === 'prompt') {
              emitted += 1;
              send('prompt', { index: chunk.index, text: chunk.text });
            } else if (chunk.type === 'done') {
              send('done', { count: chunk.count });
              return true;
            } else if (fallback !== null && emitted === 0 && chunk.kind === 'transient' && !chunk.exhausted) {
              logger.warn(
                { event: 'brainstorm_backend_fallback', from: current.model.id, to: fallback.model.id, failureKind: chunk.kind, status: chunk.status, userId },
                'brainstorm failing over to the partner model',
              );
              return run(fallback, null);
            } else {
              logger.warn(
                { event: 'brainstorm_upstream_error', textModelId: current.model.id, failureKind: chunk.kind, status: chunk.status, userId },
                'brainstorm characters failed',
              );
              send('error', textFailureToSseError(chunk, SAFE_ERROR_MESSAGE));
              return true;
            }
          }
          return false;
        };
        try {
          const settled = await run(resolved, partner);
          if (!settled && !clientDisconnected()) {
            logger.error(
              { event: timedOut() ? 'brainstorm_timeout' : 'brainstorm_truncated', timeoutMs, userId },
              'brainstorm characters did not complete',
            );
            send('error', textFailureToSseError(null, SAFE_ERROR_MESSAGE));
          }
        } catch (error) {
          if (!clientDisconnected()) {
            logger.error(
              { err: error, event: timedOut() ? 'brainstorm_timeout' : 'brainstorm_stream_error', timeoutMs, userId },
              timedOut() ? 'brainstorm timed out' : 'brainstorm stream crashed',
            );
            send('error', textFailureToSseError(null, SAFE_ERROR_MESSAGE));
          }
        }
    },
  }));
});
