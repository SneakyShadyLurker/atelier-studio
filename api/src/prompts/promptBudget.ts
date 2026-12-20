import { MAX_PROMPT_CHARS } from '@atelier/shared';
import { classifyImageModelTarget } from './gptImagePhrasing';
import { looksLikeIdeogramCaption } from './ideogramCaption';
import { isStructuredPrompt } from './mossLayout';

export function countPromptWords(text: string): number {
  return text.split(/\s+/).filter((token) => token.length > 0).length;
}

// MiniMax H3 Image renders very short prompts badly: under 60 words a prompt
// cannot carry subject, pose, setting, light and framing, so the model fills
// the gaps with wide cluttered scenes and invented props. Its own enhancer
// typically writes 120 to 300 words, so shorter prompts are expanded with it
// before dispatch.
export const H3_IMAGE_PROMPT_EXPAND_BELOW_WORDS = 60;

// With reference pictures attached the model reads the prompt as an edit
// brief that names each picture `<Picture N>`. A short instruction without
// those names ("make the jacket red") renders a weak or wrong edit, so it is
// expanded too, by the reference-edit writer with the pictures in view. A
// prompt that already names a picture was written for the model and is kept.
const H3_IMAGE_PICTURE_TOKEN = /<Picture \d+>/;

// MOSS Image Base runs at CFG 3, which OpenMOSS calls sufficient for long
// prompts and too low for short ones, and community reports describe short
// prompts on Base as soft and under-resolved. The rows keep one CFG, so a
// prompt too short to carry subject, setting, light and framing is expanded
// with the MOSS enhance prompt instead, the same job the official ComfyUI
// template's upsampler does. The threshold follows the H3 Image one and was
// not measured on MOSS. Edit and control bypass this expansion.
export const MOSS_PROMPT_EXPAND_BELOW_WORDS = 60;

// The lengths the MOSS writers aim for. They exist so that Enhance, the queued expansion and
// Brainstorm state the same numbers. The values are Ephemera's MOSS ceilings
// for one, two and three people: once its writers described the place in
// sentences, a real writer model wrote groups at or past the shorter ceilings
// it had before, and the place crowded out each person's description. A
// matched-seed render here showed a ~1,000-word prompt held as well as a
// ~400-word rewrite of it (docs/providers.md § MOSS Base), so the longer
// prompts cost no adherence. Not rendered against these exact bands.
export const MOSS_PROMPT_SCENE_FROM_WORDS = 300;
export const MOSS_PROMPT_SINGLE_SUBJECT_WORDS = 450;
export const MOSS_PROMPT_TWO_SUBJECT_WORDS = 560;
export const MOSS_PROMPT_PER_EXTRA_SUBJECT_WORDS = 120;
// The one hard limit behind them: a prompt over MAX_PROMPT_CHARS is refused.
// English descriptive prose runs about 6.5 characters a word with its space;
// dividing by 7 leaves room for a writer's overshoot (850 words at 6,000).
export const MOSS_PROMPT_MAX_WORDS = Math.floor(MAX_PROMPT_CHARS / 7 / 50) * 50;

// Ideogram 4.6 is trained on structured JSON captions, so every prompt that is
// not already one is converted by its caption writer, whatever its length. It
// has no word budget and is never condensed.
export function promptNeedsExpansionForModel(modelId: string, prompt: string, referenceCount = 0): boolean {
  const target = classifyImageModelTarget(modelId);
  if (target === 'ideogram') return !looksLikeIdeogramCaption(prompt, referenceCount);
  // A MOSS prompt that is one JSON object is a layout, the app's or the
  // model's own, and is rendered as written.
  if (target === 'moss') {
    if (isStructuredPrompt(prompt)) return false;
    const framing = /\b(?:portrait|full[ -]body|wide shot|close[ -]up|eye level|waist[ -]up|headshot)\b/i.test(prompt);
    const light = /\b(?:light(?:ing)?|sunlight|shade|flash|backlit|daylight|sunset)\b/i.test(prompt);
    const action = /\b(?:wearing|holding|seated|standing|walking|sitting|gazing|looking|facing)\b/i.test(prompt);
    return !(framing && light && action) && countPromptWords(prompt) < MOSS_PROMPT_EXPAND_BELOW_WORDS;
  }
  return target === 'h3image'
    && countPromptWords(prompt) < H3_IMAGE_PROMPT_EXPAND_BELOW_WORDS
    && !(referenceCount > 0 && H3_IMAGE_PICTURE_TOKEN.test(prompt));
}
