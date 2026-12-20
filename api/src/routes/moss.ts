import { Hono } from 'hono';
import { z } from 'zod';
import { MAX_PROMPT_CHARS, MOSS_MODES, RATIO_VALUES } from '@atelier/shared';
import type { AppEnv } from '../server-env';
import { prepareMoss } from '../orchestrator/expandBatchPrompt';
import { WriterRefusedError } from '../orchestrator/rewriteBatchPrompt';
import { findModelForUser, type RegistryEntry } from '../providers/registry';
import { promptRewriteTimeoutMs } from '../providers/text/textBudgets';
import { invalidFieldResponse, NO_STORE_CACHE_CONTROL, parseBody } from './_http';
import { mossResult } from './_mossResult';

const preview = z.strictObject({
  prompt: z.string().trim().min(1).max(MAX_PROMPT_CHARS),
  modelId: z.string().min(1),
  ratio: z.enum(RATIO_VALUES),
  mode: z.enum(MOSS_MODES),
});

export function supportsMossPlanning(entry: RegistryEntry): boolean {
  return entry.localFamily === 'moss' && entry.model.mossLayout === true
    && !('requiresReferenceImages' in entry.model && entry.model.requiresReferenceImages);
}

export const mossRoutes = new Hono<AppEnv>().post('/moss/preview', async (c) => {
  c.header('Cache-Control', NO_STORE_CACHE_CONTROL);
  const parsed = await parseBody(c, preview);
  if (!parsed.ok) return parsed.response;
  const { prompt, modelId, ratio, mode } = parsed.value;
  const { config, userId, logger, text } = c.var;
  const entry = findModelForUser(modelId, config, userId);
  if (!entry || !supportsMossPlanning(entry)) return invalidFieldResponse(c, 'modelId', 'unknown layout model');
  if (!entry.model.supportedRatios.includes(ratio)) return invalidFieldResponse(c, 'ratio', 'unsupported ratio');
  // Auto may try layout, expand an unplaceable sketch and retry layout.
  return mossResult(c, 3 * promptRewriteTimeoutMs('slow', config.MOSS_EXPAND_TIMEOUT_MS), async (signal) => {
    try {
      return c.json(await prepareMoss(prompt, modelId, ratio, { config, userId, logger, text, signal }, { mode }));
    } catch (error) {
      if (error instanceof WriterRefusedError) return c.json({ error: 'The writer declined this prompt.' }, 422);
      throw error;
    }
  });
});
