import type { TextTask } from '@atelier/shared';
import type { Config } from '../config';
import { catalogForConfig } from '../providers/comfyui/catalog';
import { profilePrompt } from '../prompts/mossScene';
import {
  H3_IMAGE_EDIT_ENHANCE_SYSTEM_PROMPT,
  H3_IMAGE_ENHANCE_SYSTEM_PROMPT,
  IDEOGRAM_EDIT_ENHANCE_SYSTEM_PROMPT,
  IDEOGRAM_ENHANCE_SYSTEM_PROMPT,
  MOSS_ENHANCE_SYSTEM_PROMPT,
} from '../prompts/enhanceSystemPrompt';
import { classifyImageModelTarget, isLocalOpenWeightsTarget, type ImageModelTarget } from '../prompts/gptImagePhrasing';
import { isSunburstModel, SUNBURST_ENHANCE_SYSTEM_PROMPT } from '../prompts/gptSystemPrompt';
import { findModelForUser, localModelsAllowed, type RegistryEntry } from '../providers/registry';

const LOCAL_ENHANCE_SYSTEM_PROMPTS: Record<Extract<ImageModelTarget, 'moss' | 'h3image' | 'ideogram'>, string> = {
  moss: MOSS_ENHANCE_SYSTEM_PROMPT,
  h3image: H3_IMAGE_ENHANCE_SYSTEM_PROMPT,
  ideogram: IDEOGRAM_ENHANCE_SYSTEM_PROMPT,
};

// The local families that compose from attached pictures get their
// reference-edit writer when a request carries them.
const LOCAL_EDIT_ENHANCE_SYSTEM_PROMPTS: Partial<Record<ImageModelTarget, string>> = {
  h3image: H3_IMAGE_EDIT_ENHANCE_SYSTEM_PROMPT,
  ideogram: IDEOGRAM_EDIT_ENHANCE_SYSTEM_PROMPT,
};

export interface EnhanceTargetSelection {
  readonly entry: RegistryEntry | null;
  readonly wantsMotion: boolean;
  readonly target: ImageModelTarget | null;
  readonly task: TextTask;
  readonly systemPrompt: string | undefined;
}

/**
 * Selects the text task and static system prompt for an image or video model.
 * Shared by `POST /api/enhance-prompt` and `POST /api/text-models/warm` so
 * warm-up resolves the same writer and prompt prefix.
 */
export function selectEnhanceTarget(input: {
  readonly modelId: string | undefined;
  readonly config: Config;
  readonly userId: string;
  readonly hasRefImages: boolean;
}): EnhanceTargetSelection {
  // A local row resolves as unknown for a user outside LOCAL_MODELS_USERS, so
  // neither its prompt format nor its prompt writer applies to them.
  const entry = input.modelId !== undefined ? findModelForUser(input.modelId, input.config, input.userId) : null;
  const wantsMotion = entry?.model.promptFormat === 'h3-motion';
  if (wantsMotion) {
    return {
      entry,
      wantsMotion: true,
      target: null,
      task: 'motion',
      systemPrompt: undefined,
    };
  }
  const localModelsEnabledForUser = localModelsAllowed(input.config, input.userId);
  const rawTarget = input.modelId === undefined ? null : classifyImageModelTarget(input.modelId);
  const target = isLocalOpenWeightsTarget(rawTarget) && !localModelsEnabledForUser ? null : rawTarget;
  // Ideogram is trained on structured JSON captions, so its rewrite runs on
  // the caption writer: an admin's assignment locks it, and without one the
  // task resolves as Enhance.
  const task: TextTask = target === 'ideogram' ? 'caption' : 'enhance';
  // MOSS, MiniMax H3 Image and Ideogram keep their own enhance prompts;
  // Sunburst gets its dedicated contract; other image targets use the
  // provider's model-neutral default.
  // MiniMax H3 Image and Ideogram compose from attached pictures, so a request
  // carrying them gets the reference-edit writer instead of the text-to-image one.
  const editPrompt = input.hasRefImages && target !== null ? LOCAL_EDIT_ENHANCE_SYSTEM_PROMPTS[target] : undefined;
  const systemPrompt = editPrompt ?? (isLocalOpenWeightsTarget(target)
    ? LOCAL_ENHANCE_SYSTEM_PROMPTS[target]
    : isSunburstModel(entry?.model.id) ? SUNBURST_ENHANCE_SYSTEM_PROMPT : undefined);
  return {
    entry,
    wantsMotion: false,
    target,
    task,
    systemPrompt: target === 'moss' && entry && systemPrompt
      ? profilePrompt(systemPrompt, catalogForConfig(input.config).byId.get(entry.model.id)?.mossProfile)
      : systemPrompt,
  };
}
