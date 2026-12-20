import { z } from 'zod';
import { ideogramSettings, IdeogramPlanSchema, MAX_PROMPT_CHARS, type IdeogramOptions, type IdeogramScene } from '@atelier/shared';
import { IDEOGRAM_PLAN_REPAIR, compileIdeogramPlan, ideogramDirection, ideogramPlanner, ideogramRequirements, ideogramTokens, parseIdeogramPlan } from '../prompts/ideogramScene';
import type { Config } from '../config';
import type { MossMode, MossOptions, MossPlan, MossPreview, Ratio } from '@atelier/shared';
import { errorTypeOf } from '../observability/logger';
import {
  H3_IMAGE_EDIT_ENHANCE_SYSTEM_PROMPT,
  H3_IMAGE_ENHANCE_SYSTEM_PROMPT,
  IDEOGRAM_DETAIL_SYSTEM_PROMPT,
  IDEOGRAM_EDIT_ENHANCE_SYSTEM_PROMPT,
  IDEOGRAM_ENHANCE_SYSTEM_PROMPT,
  MOSS_ENHANCE_SYSTEM_PROMPT,
} from '../prompts/enhanceSystemPrompt';
import { catalogForConfig } from '../providers/comfyui/catalog';
import { classifyImageModelTarget } from '../prompts/gptImagePhrasing';
import { parseModelJsonObject } from '../prompts/lenientJson';
import { standaloneCaption } from '../prompts/ideogramCaption';
import { MOSS_LAYOUT_SYSTEM_PROMPT, isStructuredPrompt, mossLayoutFromAnswer, mossLayoutWords, mossPromptWantsLayout, parseMossLayout, requestsOppositeViews } from '../prompts/mossLayout';
import { compileMossPlan, coversMossSource, fallbackScene, isSinglePhraseGroup, mossConditioning, mossPlannerInput, mossTokenEstimate, profilePrompt, sceneFromAnswer } from '../prompts/mossScene';
import { countPromptWords, promptNeedsExpansionForModel } from '../prompts/promptBudget';
import { promptRewriteTimeoutMs } from '../providers/text/textBudgets';
import { downscaleForVision, type DownscaledImage } from '../storage/downscaleForVision';
import { rewriteBatchPrompt, type RewriteDeps, type RewriteSpec } from './rewriteBatchPrompt';

const EXPAND_BASE_SPEC: Pick<RewriteSpec, 'task' | 'accepts' | 'rejectReason'> = {
  task: 'enhance',
  accepts: (afterWords, beforeWords) => afterWords > beforeWords,
  rejectReason: 'not-longer',
};

/**
 * Whether any queue-time expansion step is switched on for this model's
 * family: each step has its own kill-switch, and every other family never
 * expands. MOSS Image has two steps, expansion and layout conversion.
 */
export function promptExpansionEnabled(config: Config, modelId: string): boolean {
  const target = classifyImageModelTarget(modelId);
  if (target === 'h3image') return config.H3_IMAGE_AUTO_EXPAND;
  if (target === 'moss') return config.MOSS_AUTO_EXPAND || config.MOSS_AUTO_LAYOUT;
  if (target === 'ideogram') return config.IDEOGRAM_AUTO_CAPTION;
  return false;
}

// The steps a MOSS prompt takes with the switches as set. `layout` is asked
// of the text as it stands, so it is asked again once a short prompt is
// expanded. Only a row whose graph hands the prompt to the encoder unwrapped
// can render a layout; any other MOSS row keeps prose.
function mossSteps(config: Config, modelId: string, prompt: string, mode: MossMode = 'auto'): { readonly expand: boolean; readonly layout: boolean } {
  if (mode === 'original' || isStructuredPrompt(prompt)) return { expand: false, layout: false };
  const layout = mode === 'layout' || mode === 'diptych' || (mode !== 'enhance' && mossPromptWantsLayout(prompt));
  return {
    expand: config.MOSS_AUTO_EXPAND && (mode === 'enhance' || (mode === 'auto' && promptNeedsExpansionForModel(modelId, prompt))),
    layout: config.MOSS_AUTO_LAYOUT && layout
      && catalogForConfig(config).byId.get(modelId)?.promptIsEncoderText === true,
  };
}

/**
 * The one decision whether a prompt is expanded at queue time: its family's
 * step is switched on and the prompt is one that step takes.
 */
export function promptNeedsQueuedExpansion(config: Config, modelId: string, prompt: string, referenceCount = 0): boolean {
  if (classifyImageModelTarget(modelId) === 'moss') {
    if (referenceCount > 0) return false;
    const steps = mossSteps(config, modelId, prompt);
    return steps.expand || steps.layout;
  }
  return promptExpansionEnabled(config, modelId) && promptNeedsExpansionForModel(modelId, prompt, referenceCount);
}

/**
 * The batch's pictures downscaled for the writer to see, or null when one is
 * unreadable or the batch was canceled; the skip is logged under `event`.
 */
async function visionReferences(
  references: readonly Uint8Array[],
  deps: RewriteDeps,
  event: string,
  message: string,
): Promise<DownscaledImage[] | null> {
  try {
    return await Promise.all(references.map((bytes) => downscaleForVision(bytes, deps.signal)));
  } catch (error) {
    if (deps.signal.aborted) {
      deps.logger.info({ event, skipReason: 'batch-canceled' }, message);
      return null;
    }
    // An undecodable picture is a fault worth seeing; the error type is
    // content-free, its message is not.
    deps.logger.warn({ event, skipReason: 'reference-unreadable', errorType: errorTypeOf(error) }, message);
    return null;
  }
}

// Ideogram 4.6 is trained on structured JSON captions. The writer's output
// counts only when it parses as a caption of the kind the batch needs (an
// instruction caption with reference pictures, a text-to-image caption
// without), and the stored prompt is that caption in the trained key order.
async function captionIdeogramPrompt(
  prompt: string,
  modelId: string,
  deps: RewriteDeps,
  references: readonly Uint8Array[],
  direction = '',
): Promise<string> {
  const skippedEvent = 'ideogram_prompt_caption_skipped';
  const skippedMessage = 'Ideogram prompt caption skipped';
  const images = await visionReferences(references, deps, skippedEvent, skippedMessage);
  if (images === null) return prompt;
  const system = images.length > 0 ? IDEOGRAM_EDIT_ENHANCE_SYSTEM_PROMPT : IDEOGRAM_ENHANCE_SYSTEM_PROMPT;
  return rewriteBatchPrompt(prompt, modelId, deps, {
    // The caption writer: an admin's assignment locks it, and without one the
    // task resolves as Enhance.
    task: 'caption',
    systemPrompt: direction ? system + '\n' + direction : system,
    images,
    // The caption is one JSON object. Asking for JSON mode keeps a writer
    // that supports it from emitting an unbalanced object.
    responseFormat: 'json_object',
    timeoutMs: (profile) => promptRewriteTimeoutMs(profile, deps.config.IDEOGRAM_CAPTION_TIMEOUT_MS),
    finalize: (text) => standaloneCaption(text, images.length)?.text ?? null,
    accepts: () => true,
    rejectReason: 'not-a-caption',
    skippedEvent,
    skippedMessage,
    doneEvent: 'ideogram_prompt_captioned',
    doneMessage: 'Ideogram prompt captioned',
  });
}

const renderingDetails = z.object({
  lighting: z.string().trim().min(1),
  treatment: z.string().trim().min(1),
});

export async function prepareIdeogram(
  prompt: string, modelId: string, ratio: Ratio, deps: RewriteDeps,
  requested: IdeogramOptions, references: readonly Uint8Array[], enhance = false,
): Promise<IdeogramScene> {
  const options = enhance && requested.caption ? ideogramSettings(requested) : requested;
  const count = references.length;
  const exact = standaloneCaption(options.caption ?? prompt, count);
  const finish = (conditioning: string, fallback?: string): IdeogramScene => {
    const estimatedTokens = ideogramTokens(conditioning);
    const warning = estimatedTokens > 2048 ? 'This input may exceed 2,048 tokens. Your text was kept in full.' : '';
    const notice = [fallback, warning].filter(Boolean).join(' ');
    return { ...options, conditioning, estimatedTokens, ...(notice ? { fallback: notice } : {}) };
  };
  if (options.plan) {
    const original = compileIdeogramPlan(options.plan, !!options.boxes, options.mode === 'diptych');
    if (!enhance) return finish(original);
    // Appending only rendering details keeps every manual identity, gesture,
    // region and style edit intact. A failed Enhance must not submit a replay.
    const extra = await rewriteBatchPrompt(prompt, modelId, deps, {
      task: 'caption', writerInput: JSON.stringify({ prompt, plan: options.plan }),
      systemPrompt: IDEOGRAM_DETAIL_SYSTEM_PROMPT + '\n' + ideogramDirection(ratio, options),
      responseFormat: 'json_object',
      timeoutMs: (profile) => promptRewriteTimeoutMs(profile, deps.config.IDEOGRAM_CAPTION_TIMEOUT_MS),
      accepts: () => true, rejectReason: 'invalid-detail',
      skippedEvent: 'ideogram_detail_skipped', skippedMessage: 'Ideogram detail skipped',
      doneEvent: 'ideogram_detail_written', doneMessage: 'Ideogram detail written',
    });
    const details = extra === prompt ? null : renderingDetails.safeParse(parseModelJsonObject(extra)).data;
    const plan = details && IdeogramPlanSchema.safeParse({
        ...options.plan, lighting: options.plan.lighting + ' ' + details.lighting, treatment: options.plan.treatment + ' ' + details.treatment,
      }).data;
    if (plan) {
      const compiled = compileIdeogramPlan(plan, !!options.boxes, options.mode === 'diptych');
      if (compiled.length <= MAX_PROMPT_CHARS && ideogramTokens(compiled) <= 2048) return { ...finish(compiled), plan };
    }
    return finish(prompt, 'Could not enhance the applied layout within the prompt budget.');
  }
  if (options.caption && exact) return finish(exact.text);
  if (options.mode === 'original' || (!enhance && !deps.config.IDEOGRAM_AUTO_CAPTION)) {
    return finish(exact?.text ?? prompt, options.mode !== 'original' ? 'Automatic captions are disabled.' : undefined);
  }
  const directed = (options.profile ?? 'auto') !== 'auto' || options.boxes === true || options.mode !== 'auto'
    || options.roles?.some((role) => role !== 'auto') === true || options.referenceMode === 'compose';
  if (exact && !directed && !enhance) return finish(exact.text);
  const diptych = !count && (options.mode === 'diptych' || requestsOppositeViews(prompt));
  if (!count) {
    const system = ideogramPlanner(ratio, options, diptych);
    const write = (systemPrompt: string) => rewriteBatchPrompt(prompt, modelId, deps, {
      task: 'caption', sceneLayout: true, systemPrompt,
      responseFormat: 'json_object',
      timeoutMs: (profile) => promptRewriteTimeoutMs(profile, deps.config.IDEOGRAM_CAPTION_TIMEOUT_MS),
      accepts: () => true, rejectReason: 'invalid-plan',
      skippedEvent: 'ideogram_plan_skipped', skippedMessage: 'Ideogram plan skipped',
      doneEvent: 'ideogram_plan_written', doneMessage: 'Ideogram plan written',
    });
    let answer = await write(system);
    let plan = answer === prompt ? undefined : parseIdeogramPlan(answer, prompt, diptych);
    // A provider skip returns the original verbatim. Repair only a writer
    // answer, never a transport failure, refusal or cancelled request.
    const required = ideogramRequirements(prompt);
    const needsPlan = diptych || options.boxes === true || options.mode === 'layout' || !!required.count || required.lettering.length > 0;
    const complex = needsPlan
      || mossPromptWantsLayout(prompt) || answer.includes('"items"');
    if (!plan && complex && answer !== prompt && !deps.signal.aborted) {
      answer = await write(system + '\n' + IDEOGRAM_PLAN_REPAIR);
      plan = answer === prompt ? undefined : parseIdeogramPlan(answer, prompt, diptych);
    }
    if (plan) {
      const compiled = compileIdeogramPlan(plan, !!options.boxes, diptych);
      if (compiled.length <= MAX_PROMPT_CHARS && ideogramTokens(compiled) <= 2048) {
        return { ...finish(compiled), plan, mode: diptych ? 'diptych' : options.mode };
      }
      return finish(prompt, 'The planned caption exceeded the prompt budget. Using the full original prompt.');
    }
    // A compatible writer may still answer in the native format. Do not
    // silently accept a flattened group in place of editable identities.
    // A skip returns the input verbatim. Normalizing a pasted caption here
    // could make a failed Enhance look like a successful rewrite.
    const native = answer === prompt || deps.signal.aborted ? null : standaloneCaption(answer, 0);
    if (native && !needsPlan && native.text.length <= MAX_PROMPT_CHARS && ideogramTokens(native.text) <= 2048) {
      return finish(native.text, 'The writer returned a caption without editable regions.');
    }
    return finish(prompt, 'Could not verify every scene element. Using the full original prompt.');
  }
  const result = await captionIdeogramPrompt(prompt, modelId, deps, references, ideogramDirection(ratio, options));
  if (result !== prompt && ideogramTokens(result) > 2048) {
    return finish(prompt, 'The edit caption exceeded the prompt budget. Using the full original prompt.');
  }
  return finish(result, result === prompt ? 'The edit writer was unavailable or returned an invalid instruction. Using the original prompt.' : undefined);
}

async function layoutMossPrompt(prompt: string, modelId: string, deps: RewriteDeps, frontBack: boolean): Promise<{ text: string; plan?: MossPlan }> {
  const layout: { plan: MossPlan | null } = { plan: null };
  const text = await rewriteBatchPrompt(prompt, modelId, deps, {
    // The caption writer, as for Ideogram: an admin's assignment locks it,
    // and without one the task resolves as Enhance.
    task: 'caption',
    systemPrompt: frontBack ? MOSS_LAYOUT_SYSTEM_PROMPT + '\nUse front-back and two panels. Include each person only once.' : MOSS_LAYOUT_SYSTEM_PROMPT,
    writerInput: mossPlannerInput(prompt),
    sceneLayout: true,
    responseFormat: 'json_object',
    timeoutMs: (profile) => promptRewriteTimeoutMs(profile, deps.config.MOSS_EXPAND_TIMEOUT_MS),
    finalize: (answer) => {
      const plan = sceneFromAnswer(answer, prompt, frontBack);
      layout.plan = plan;
      if (plan) return JSON.stringify(plan);
      if (frontBack) return null;
      // Older slot writers must still account for every source phrase.
      const legacy = mossLayoutFromAnswer(answer, prompt);
      const parsed = legacy && parseMossLayout(legacy);
      return parsed && !parsed.title && coversMossSource(prompt, [parsed.summary, ...parsed.entries.map((entry) => entry.caption)])
        ? legacy : null;
    },
    countWords: (value) => layout.plan ? countPromptWords(prompt) : mossLayoutWords(value) ?? countPromptWords(value),
    accepts: () => true,
    rejectReason: 'no-layout',
    skippedEvent: 'moss_prompt_layout_skipped',
    skippedMessage: 'MOSS prompt layout skipped',
    doneEvent: 'moss_prompt_laid_out',
    doneMessage: 'MOSS prompt laid out',
  });
  if (text === prompt) {
    const fallback = fallbackScene(prompt, frontBack);
    if (fallback) return { text: JSON.stringify(fallback), plan: fallback };
  }
  return layout.plan && text !== prompt ? { text, plan: layout.plan } : { text };
}

/**
 * Expand a short MiniMax H3 Image or MOSS Image prompt with the model's own
 * enhance prompt.
 *
 * Queued expansion runs in the batch worker, never on the request, and
 * resolves the `enhance` task's model, the one the manual Enhance button uses
 * for image targets. Prompts at or above the family's word threshold
 * (`H3_IMAGE_PROMPT_EXPAND_BELOW_WORDS`, `MOSS_PROMPT_EXPAND_BELOW_WORDS`),
 * other models, and a family whose switch is off (`H3_IMAGE_AUTO_EXPAND`,
 * `MOSS_AUTO_EXPAND`) return the prompt untouched without a call.
 *
 * An H3 Image batch with reference pictures is expanded by the reference-edit
 * writer, which needs to see them: `references` are the batch's pictures in
 * order, and the call then requires a vision model. A short prompt that
 * already names a `<Picture N>` is kept as written. MOSS Image takes no
 * pictures, so its expansion never reads them.
 *
 * A MOSS prompt that names a diptych, a titled poster or cover, or two or
 * three people is then shown to the layout writer (`MOSS_AUTO_LAYOUT`),
 * whatever its length and after any expansion. A slot-form layout of the
 * prompt replaces it; an answer with no layout, a malformed one, a title the
 * prompt does not carry or a word count outside the rearrangement bounds is
 * rejected as `no-layout` and the prose stays.
 *
 * An Ideogram 4.6 prompt that is not already a structured caption is
 * converted by its caption writer whatever its length (`IDEOGRAM_AUTO_CAPTION`),
 * with the pictures in view when the batch has them; a reply that is not a
 * caption of the matching kind is rejected as `not-a-caption`.
 *
 * Only writer refusals stop the batch. A result that does not have
 * strictly more words than the input is rejected as `not-longer`. Logs
 * `h3_image_prompt_expanded` / `h3_image_prompt_expand_skipped`,
 * `moss_prompt_expanded` / `moss_prompt_expand_skipped`,
 * `moss_prompt_laid_out` / `moss_prompt_layout_skipped` or
 * `ideogram_prompt_captioned` / `ideogram_prompt_caption_skipped` with word
 * counts only.
 */
export async function expandBatchPrompt(
  prompt: string,
  modelId: string,
  deps: RewriteDeps,
  references: readonly Uint8Array[] = [],
): Promise<string> {
  if (!promptNeedsQueuedExpansion(deps.config, modelId, prompt, references.length)) return prompt;
  const target = classifyImageModelTarget(modelId);
  if (target === 'ideogram') return captionIdeogramPrompt(prompt, modelId, deps, references);
  if (target === 'moss') return (await planMoss(prompt, modelId, deps, { mode: 'auto' })).text;
  const images = await visionReferences(references, deps, 'h3_image_prompt_expand_skipped', 'H3 Image prompt expansion skipped');
  if (images === null) return prompt;
  return rewriteBatchPrompt(prompt, modelId, deps, {
    ...EXPAND_BASE_SPEC,
    systemPrompt: images.length > 0 ? H3_IMAGE_EDIT_ENHANCE_SYSTEM_PROMPT : H3_IMAGE_ENHANCE_SYSTEM_PROMPT,
    images,
    timeoutMs: (profile) => promptRewriteTimeoutMs(profile, deps.config.H3_IMAGE_EXPAND_TIMEOUT_MS),
    skippedEvent: 'h3_image_prompt_expand_skipped',
    skippedMessage: 'H3 Image prompt expansion skipped',
    doneEvent: 'h3_image_prompt_expanded',
    doneMessage: 'H3 Image prompt expanded',
  });
}

async function planMoss(prompt: string, modelId: string, deps: RewriteDeps, options: MossOptions): Promise<{
  prose: string; text: string; plan?: MossPlan; fallback?: string;
}> {
  if (options.plan) return { text: JSON.stringify(options.plan), prose: prompt, plan: options.plan };
  const mode = options.mode;
  let prose = prompt;
  const steps = mossSteps(deps.config, modelId, prompt, mode);
  // Keep the original phrasing when it already yields a layout. Skip a
  // guaranteed failed assignment if Auto can expand the group sketch.
  if (steps.layout && !deps.signal.aborted && !(steps.expand && isSinglePhraseGroup(prompt))) {
    const layout = await layoutMossPrompt(prose, modelId, deps, mode === 'diptych' || requestsOppositeViews(prose));
    if (layout.text !== prose) return { prose, ...layout };
  }
  if (steps.expand && !deps.signal.aborted) {
    const model = catalogForConfig(deps.config).byId.get(modelId);
    prose = await rewriteBatchPrompt(prompt, modelId, deps, {
      ...EXPAND_BASE_SPEC,
      // Requested enhancement may tighten a complete brief. Only automatic
      // expansion requires extra detail. Both still validate the writer output.
      accepts: mode === 'enhance' ? () => true : EXPAND_BASE_SPEC.accepts,
      systemPrompt: profilePrompt(MOSS_ENHANCE_SYSTEM_PROMPT, model?.mossProfile),
      timeoutMs: (profile) => promptRewriteTimeoutMs(profile, deps.config.MOSS_EXPAND_TIMEOUT_MS),
      skippedEvent: 'moss_prompt_expand_skipped',
      skippedMessage: 'MOSS prompt expansion skipped',
      doneEvent: 'moss_prompt_expanded',
      doneMessage: 'MOSS prompt expanded',
    });
  }
  const wantsLayout = prose === prompt ? steps.layout : mossSteps(deps.config, modelId, prose, mode).layout;
  if (!deps.signal.aborted && wantsLayout) {
    const frontBack = mode === 'diptych' || requestsOppositeViews(prose);
    if (prose !== prompt) {
      const layout = await layoutMossPrompt(prose, modelId, deps, frontBack);
      if (layout.text !== prose) return { prose, ...layout };
    }
    if (frontBack) return frontBackProse(prose);
    return { prose, text: prose, fallback: 'No verified layout. The description will be used unchanged.' };
  }
  if (mode === 'diptych' && !isStructuredPrompt(prose)) return frontBackProse(prose);
  return { prose, text: prose };
}

function frontBackProse(prose: string) {
  const text = 'Two equal panels side by side sharing a centre seam. Left shows the front, right the rear of the same subjects in identical clothing, pose, setting and light. ' + prose;
  return { prose: text, text, fallback: 'Using front and rear view instructions without boxes.' };
}

/** Preview and queue share the exact same planning and compilation path. */
export async function prepareMoss(prompt: string, modelId: string, ratio: Ratio, deps: RewriteDeps, options: MossOptions): Promise<MossPreview> {
  const model = catalogForConfig(deps.config).byId.get(modelId);
  if (model?.family !== 'moss') throw new Error('Unknown MOSS model');
  const { text, ...result } = await planMoss(prompt, modelId, deps, options);
  if (options.mode === 'enhance' && result.prose === prompt) {
    result.fallback = 'No rewrite was applied. Using your original prompt.';
  }
  const size = model.ratioDims[ratio];
  const conditioning = result.plan && model.promptIsEncoderText
    ? compileMossPlan(result.plan, size, model.mossTrigger)
    : mossConditioning(result.plan ? result.prose : text, size, model.promptIsEncoderText, model.mossTrigger);
  if (mossTokenEstimate(conditioning) > 4096) {
    if (result.plan && !options.plan) {
      const prose = options.mode === 'diptych' && !requestsOppositeViews(result.prose)
        ? frontBackProse(result.prose).prose : result.prose;
      return {
        prose,
        conditioning: mossConditioning(prose, size, model.promptIsEncoderText, model.mossTrigger),
        fallback: 'Repeated descriptions may exceed the 4,096-token training window. Using the full prose without boxes.',
      };
    }
    const warning = 'This input may exceed the 4,096-token training window. Your text has been kept in full.';
    return { ...result, conditioning, fallback: result.fallback ? result.fallback + ' ' + warning : warning };
  }
  return { ...result, conditioning };
}
