import type { Config } from '../config';
import { errorTypeOf } from '../observability/logger';
import {
  H3_IMAGE_EDIT_ENHANCE_SYSTEM_PROMPT,
  H3_IMAGE_ENHANCE_SYSTEM_PROMPT,
  IDEOGRAM_EDIT_ENHANCE_SYSTEM_PROMPT,
  IDEOGRAM_ENHANCE_SYSTEM_PROMPT,
  MOSS_ENHANCE_SYSTEM_PROMPT,
} from '../prompts/enhanceSystemPrompt';
import { catalogForConfig } from '../providers/comfyui/catalog';
import { classifyImageModelTarget } from '../prompts/gptImagePhrasing';
import { parseIdeogramCaption, type IdeogramCaptionKind } from '../prompts/ideogramCaption';
import { MOSS_LAYOUT_SYSTEM_PROMPT, mossLayoutFromAnswer, mossLayoutWords, mossPromptWantsLayout } from '../prompts/mossLayout';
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
function mossSteps(config: Config, modelId: string, prompt: string): { readonly expand: boolean; readonly layout: boolean } {
  return {
    expand: config.MOSS_AUTO_EXPAND && promptNeedsExpansionForModel(modelId, prompt),
    layout: config.MOSS_AUTO_LAYOUT && mossPromptWantsLayout(prompt)
      && catalogForConfig(config).byId.get(modelId)?.promptIsEncoderText === true,
  };
}

/**
 * The one decision whether a prompt is expanded at queue time: its family's
 * step is switched on and the prompt is one that step takes.
 */
export function promptNeedsQueuedExpansion(config: Config, modelId: string, prompt: string, referenceCount = 0): boolean {
  if (classifyImageModelTarget(modelId) === 'moss') {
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
): Promise<string> {
  const skippedEvent = 'ideogram_prompt_caption_skipped';
  const skippedMessage = 'Ideogram prompt caption skipped';
  const images = await visionReferences(references, deps, skippedEvent, skippedMessage);
  if (images === null) return prompt;
  const kind: IdeogramCaptionKind = images.length > 0 ? 'edit' : 'text-to-image';
  return rewriteBatchPrompt(prompt, modelId, deps, {
    // The caption writer: an admin's assignment locks it, and without one the
    // task resolves as Enhance.
    task: 'caption',
    systemPrompt: images.length > 0 ? IDEOGRAM_EDIT_ENHANCE_SYSTEM_PROMPT : IDEOGRAM_ENHANCE_SYSTEM_PROMPT,
    images,
    // The caption is one JSON object. Asking for JSON mode keeps a writer
    // that supports it from emitting an unbalanced object.
    responseFormat: 'json_object',
    timeoutMs: (profile) => promptRewriteTimeoutMs(profile, deps.config.IDEOGRAM_CAPTION_TIMEOUT_MS),
    finalize: (text) => {
      const caption = parseIdeogramCaption(text);
      return caption?.kind === kind ? caption.text : null;
    },
    accepts: () => true,
    rejectReason: 'not-a-caption',
    skippedEvent,
    skippedMessage,
    doneEvent: 'ideogram_prompt_captioned',
    doneMessage: 'Ideogram prompt captioned',
  });
}

// A layout only rearranges the prompt, so its words stay within these bounds
// of the prose it came from; outside them the writer cut or repeated text.
const LAYOUT_MIN_WORD_SHARE = 0.9;
const LAYOUT_MAX_WORD_SHARE = 1.3;

// MOSS Image reads a layout with a box for each person, panel and title. The
// writer's answer counts only when it is a slot-form layout of this prompt;
// "no slot fits" is an expected answer and keeps the prose.
function layoutMossPrompt(prompt: string, modelId: string, deps: RewriteDeps): Promise<string> {
  return rewriteBatchPrompt(prompt, modelId, deps, {
    // The caption writer, as for Ideogram: an admin's assignment locks it,
    // and without one the task resolves as Enhance.
    task: 'caption',
    systemPrompt: MOSS_LAYOUT_SYSTEM_PROMPT,
    responseFormat: 'json_object',
    timeoutMs: (profile) => promptRewriteTimeoutMs(profile, deps.config.MOSS_EXPAND_TIMEOUT_MS),
    finalize: (text) => mossLayoutFromAnswer(text, prompt),
    // The stored layout is compact JSON, so its words are counted per field.
    countWords: (text) => mossLayoutWords(text) ?? countPromptWords(text),
    accepts: (afterWords, beforeWords) => afterWords >= beforeWords * LAYOUT_MIN_WORD_SHARE
      && afterWords <= beforeWords * LAYOUT_MAX_WORD_SHARE,
    rejectReason: 'no-layout',
    skippedEvent: 'moss_prompt_layout_skipped',
    skippedMessage: 'MOSS prompt layout skipped',
    doneEvent: 'moss_prompt_laid_out',
    doneMessage: 'MOSS prompt laid out',
  });
}

/**
 * Expand a short MiniMax H3 Image or MOSS Image prompt with the model's own
 * enhance prompt.
 *
 * The opposite direction of `condenseBatchPrompt`, on the same queued
 * preparation path: it runs in the batch worker, never on the request, and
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
  if (target === 'moss') {
    let text = prompt;
    if (mossSteps(deps.config, modelId, text).expand) {
      text = await rewriteBatchPrompt(text, modelId, deps, {
        ...EXPAND_BASE_SPEC,
        systemPrompt: MOSS_ENHANCE_SYSTEM_PROMPT,
        timeoutMs: (profile) => promptRewriteTimeoutMs(profile, deps.config.MOSS_EXPAND_TIMEOUT_MS),
        skippedEvent: 'moss_prompt_expand_skipped',
        skippedMessage: 'MOSS prompt expansion skipped',
        doneEvent: 'moss_prompt_expanded',
        doneMessage: 'MOSS prompt expanded',
      });
    }
    if (!deps.signal.aborted && mossSteps(deps.config, modelId, text).layout) text = await layoutMossPrompt(text, modelId, deps);
    return text;
  }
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
