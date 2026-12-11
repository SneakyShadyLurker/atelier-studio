import type { Config } from '../config';
import { errorTypeOf } from '../observability/logger';
import {
  H3_IMAGE_EDIT_ENHANCE_SYSTEM_PROMPT,
  H3_IMAGE_ENHANCE_SYSTEM_PROMPT,
  IDEOGRAM_EDIT_ENHANCE_SYSTEM_PROMPT,
  IDEOGRAM_ENHANCE_SYSTEM_PROMPT,
  MOSS_ENHANCE_SYSTEM_PROMPT,
} from '../prompts/enhanceSystemPrompt';
import { classifyImageModelTarget } from '../prompts/gptImagePhrasing';
import { parseIdeogramCaption, type IdeogramCaptionKind } from '../prompts/ideogramCaption';
import { promptNeedsExpansionForModel } from '../prompts/promptBudget';
import { promptRewriteTimeoutMs } from '../providers/text/textBudgets';
import { downscaleForVision, type DownscaledImage } from '../storage/downscaleForVision';
import { rewriteBatchPrompt, type RewriteDeps, type RewriteSpec } from './rewriteBatchPrompt';

const EXPAND_BASE_SPEC: Pick<RewriteSpec, 'task' | 'accepts' | 'rejectReason'> = {
  task: 'enhance',
  accepts: (afterWords, beforeWords) => afterWords > beforeWords,
  rejectReason: 'not-longer',
};

/**
 * Whether queue-time expansion is switched on for this model's family: each
 * family that expands has its own kill-switch, and every other family never
 * expands.
 */
export function promptExpansionEnabled(config: Config, modelId: string): boolean {
  const target = classifyImageModelTarget(modelId);
  if (target === 'h3image') return config.H3_IMAGE_AUTO_EXPAND;
  if (target === 'moss') return config.MOSS_AUTO_EXPAND;
  if (target === 'ideogram') return config.IDEOGRAM_AUTO_CAPTION;
  return false;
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
 * An Ideogram 4.6 prompt that is not already a structured caption is
 * converted by its caption writer whatever its length (`IDEOGRAM_AUTO_CAPTION`),
 * with the pictures in view when the batch has them; a reply that is not a
 * caption of the matching kind is rejected as `not-a-caption`.
 *
 * Fail-open at every step like condensation; a result that does not have
 * strictly more words than the input is rejected as `not-longer`. Logs
 * `h3_image_prompt_expanded` / `h3_image_prompt_expand_skipped`,
 * `moss_prompt_expanded` / `moss_prompt_expand_skipped` or
 * `ideogram_prompt_captioned` / `ideogram_prompt_caption_skipped` with word
 * counts only.
 */
export async function expandBatchPrompt(
  prompt: string,
  modelId: string,
  deps: RewriteDeps,
  references: readonly Uint8Array[] = [],
): Promise<string> {
  if (!promptExpansionEnabled(deps.config, modelId) || !promptNeedsExpansionForModel(modelId, prompt, references.length)) {
    return prompt;
  }
  const target = classifyImageModelTarget(modelId);
  if (target === 'ideogram') return captionIdeogramPrompt(prompt, modelId, deps, references);
  if (target === 'moss') {
    return rewriteBatchPrompt(prompt, modelId, deps, {
      ...EXPAND_BASE_SPEC,
      systemPrompt: MOSS_ENHANCE_SYSTEM_PROMPT,
      timeoutMs: (profile) => promptRewriteTimeoutMs(profile, deps.config.MOSS_EXPAND_TIMEOUT_MS),
      skippedEvent: 'moss_prompt_expand_skipped',
      skippedMessage: 'MOSS prompt expansion skipped',
      doneEvent: 'moss_prompt_expanded',
      doneMessage: 'MOSS prompt expanded',
    });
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
