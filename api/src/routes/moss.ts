import { Hono } from 'hono';
import { z } from 'zod';
import { IdeogramOptionsSchema, MAX_PROMPT_CHARS, MOSS_MODES, RATIO_VALUES } from '@atelier/shared';
import type { AppEnv } from '../server-env';
import { compatibleIdeogramOptions } from '../prompts/ideogramScene';
import { loadRefImages, refImageByteTotal } from '../orchestrator/refImages';
import { refImageIdsSchema } from './_schema';
import { prepareIdeogram, prepareMoss } from '../orchestrator/expandBatchPrompt';
import { WriterRefusedError } from '../orchestrator/rewriteBatchPrompt';
import { findModelForUser, type RegistryEntry } from '../providers/registry';
import { textModelFailureBody } from '../providers/textRouting';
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

const ideogramPreview = preview.omit({ mode: true }).extend({
  enhance: z.boolean().optional(), options: IdeogramOptionsSchema, refImageIds: refImageIdsSchema.max(3).optional(),
});

export const mossRoutes = new Hono<AppEnv>().post('/ideogram/preview', async (c) => {
  c.header('Cache-Control', NO_STORE_CACHE_CONTROL);
  const parsed = await parseBody(c, ideogramPreview);
  if (!parsed.ok) return parsed.response;
  const { prompt, modelId, ratio, options, refImageIds = [] } = parsed.value;
  const { config, userId, logger, text, db } = c.var;
  const entry = findModelForUser(modelId, config, userId);
  if (entry?.localFamily !== 'ideogram') return invalidFieldResponse(c, 'modelId', 'unknown layout model');
  if (!entry.model.supportedRatios.includes(ratio)) return invalidFieldResponse(c, 'ratio', 'unsupported ratio');
  if (!compatibleIdeogramOptions(options, refImageIds.length)) return invalidFieldResponse(c, 'options', 'Check the plan and reference pictures');
  if (refImageIds.length) {
    const total = refImageByteTotal(db, userId, refImageIds);
    if (!entry.model.supportsReferenceImages || refImageIds.length > (entry.model.maxRefImages ?? 0)
      || total === null || total > config.MAX_REF_BYTES_PER_BATCH) return invalidFieldResponse(c, 'refImageIds', 'Check reference pictures');
  }
  if (parsed.value.enhance) {
    const resolved = text.resolve({ userId, task: 'caption', imageModelId: modelId, visionRequired: refImageIds.length > 0 });
    if (!resolved.ok) return c.json(textModelFailureBody(resolved.reason), 409);
  }
  return mossResult(c, 2 * promptRewriteTimeoutMs('slow', config.IDEOGRAM_CAPTION_TIMEOUT_MS), async (signal, admittedEnhance) => {
    try {
      const loaded = refImageIds.length ? await loadRefImages(db, config.DATA_DIR, userId, refImageIds) : [];
      if (!loaded) return c.json({ error: 'Reference picture unavailable.' }, 404);
      const scene = await prepareIdeogram(prompt, modelId, ratio, { config, userId, logger, text, signal, admittedEnhance }, options, loaded.map((ref) => ref.bytes), parsed.value.enhance);
      if (admittedEnhance && scene.conditioning === prompt) return c.json({ error: "Couldn't enhance the prompt. Nothing was generated." }, 502);
      return c.json(scene);
    } catch (error) {
      if (error instanceof WriterRefusedError) return c.json({ error: 'The writer declined this prompt.' }, 422);
      throw error;
    }
  }, parsed.value.enhance);
}).post('/moss/preview', async (c) => {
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
