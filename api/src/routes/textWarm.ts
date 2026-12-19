import { Hono } from 'hono';
import { resolveAiFillModel } from '../orchestrator/singleAiFill';
import { textProviderForResolved } from '../providers/textRouting';
import type { AppEnv } from '../server-env';
import { selectEnhanceTarget } from './_enhanceTarget';
import { parseBody } from './_http';
import { isPromptLibraryAllowed } from './prompts.gate';
import { TextModelWarmBody } from './textWarm.schema';

const WARM_TIMEOUT_MS = 60_000;

/**
 * Best-effort idle warm-up hint for the prompt writer of an image/video model.
 * Always answers 204 without revealing whether the model, writer or provider
 * exists or was warmed.
 */
export const textWarmRoutes = new Hono<AppEnv>().post('/text-models/warm', async (c) => {
  const parsed = await parseBody(c, TextModelWarmBody);
  if (!parsed.ok) return parsed.response;

  const { modelId, intent } = parsed.value;
  const visionRequired = intent === 'vision';
  const selection = selectEnhanceTarget({
    modelId,
    config: c.var.config,
    userId: c.var.userId,
    hasRefImages: visionRequired,
  });

  // Unknown image model (or local model outside LOCAL_MODELS_USERS), or disabled
  // motion enhancement: do not warm anything and still answer 204.
  if (modelId !== undefined && selection.entry === null) return c.body(null, 204);
  if (selection.wantsMotion && !c.var.config.I2V_MOTION_ENHANCE) return c.body(null, 204);

  if (intent === 'ai-fill' && (!isPromptLibraryAllowed(c) || selection.wantsMotion || !modelId)) {
    return c.body(null, 204);
  }
  const resolved = intent === 'ai-fill' && modelId
    ? resolveAiFillModel(c.var, modelId)
    : c.var.text.resolve({
        userId: c.var.userId,
        task: selection.task,
        ...(selection.entry ? { imageModelId: selection.entry.model.id } : {}),
        visionRequired,
      });
  if (!resolved.ok) return c.body(null, 204);

  const provider = textProviderForResolved(c.var.config, c.var.text, resolved.model);
  const controller = new AbortController();
  const timer = setTimeout(() => {
    controller.abort(new DOMException('warm timeout', 'TimeoutError'));
  }, WARM_TIMEOUT_MS);

  let warmPromise: Promise<unknown>;
  try {
    // Keep the existing static prefix for plain Enhance. A fill or reference
    // hint needs only a synthetic ping, never the draft or an attachment.
    warmPromise = provider.warm(controller.signal, intent ? '.' : selection.systemPrompt);
  } catch {
    clearTimeout(timer);
    return c.body(null, 204);
  }
  void warmPromise.catch(() => undefined).finally(() => { clearTimeout(timer); });

  return c.body(null, 204);
});
