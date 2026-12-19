import { MAX_PROMPT_CHARS } from '@atelier/shared';
import { classifyImageModelTarget } from './gptImagePhrasing';
import { looksLikeIdeogramCaption } from './ideogramCaption';
import { isStructuredPrompt } from './mossLayout';

// Word count is a PROXY, not the mechanism. A controlled A/B on a Krea 2
// finetune (3 paired seeds per rung) grew one scene along
// two ladders and measured the deep-shadow pixel fraction, which is what the
// described single-source lighting buys:
//
//   padding that names new props   63w .410 -> 225w .299 -> 275w .237 -> 597w .213
//   padding that only restates     63w .410 -> 220w .398 -> 327w .461 -> 591w .458
//
// Only the first ladder flattens, and it does so monotonically from the very
// first rung — there is no cliff at any particular word count. 591 words of pure
// restatement honour the lighting better than 63 words do. What actually costs
// the light is how many distinct things the frame must show: each named object
// has to be lit to be visible, so an inventoried setting argues the model out of
// its one source and into an evenly-lit default.
//
// The budget therefore stays as a cheap correlated bound (longer prompts do tend
// to name more things, and it caps cost and latency), but it is deliberately NOT
// tightened toward the old 227 "onset" — that number described a scene-complexity
// effect the word count only happened to track. See `docs/providers.md § Krea 2
// prompt budget`; the writers are steered on element count in their own guidance.
export const KREA_PROMPT_WORD_BUDGET = 200;
export const KREA_PROMPT_CONDENSE_TRIGGER_WORDS = 270;
// The brainstorm EXPOSURE CONTRACT spends roughly 60-100 words on each woman.
// The A/B documented in `docs/providers.md` found that subject restatement is
// nearly free while distinct props flatten the light, so additional depicted
// subjects get room without changing the single-subject baseline.
export const KREA_PROMPT_PER_EXTRA_SUBJECT_WORDS = 120;

export function promptWordBudgetForModel(modelId: string): number | null {
  return classifyImageModelTarget(modelId) === 'krea' ? KREA_PROMPT_WORD_BUDGET : null;
}

export function promptCharBudgetForModel(modelId: string): number {
  const wordBudget = promptWordBudgetForModel(modelId);
  return wordBudget === null
    ? MAX_PROMPT_CHARS
    : Math.min(MAX_PROMPT_CHARS, wordBudget * 6);
}

// A template whose static prose alone exceeds the budget (the "Famous" row is
// ~260 words before any fill) would otherwise drive the per-slot share to the
// global floor and emit fragments. The fills carry the subject, so starving
// them makes the prompt worse without reaching the ceiling — a static overrun
// is only reachable by condensing the assembled prompt, which is what
// KREA_PROMPT_CONDENSE_TRIGGER_WORDS exists for.
export const KREA_MIN_PER_SLOT_WORDS = 40;

export function promptMinPerSlotWordsForModel(modelId: string): number {
  return promptWordBudgetForModel(modelId) === null ? 8 : KREA_MIN_PER_SLOT_WORDS;
}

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
// not measured on MOSS. MOSS takes no reference pictures, so the count never
// matters here.
export const MOSS_PROMPT_EXPAND_BELOW_WORDS = 60;

// The lengths the MOSS writers aim for. Unlike the Krea budget above they
// bound nothing: no pass condenses a MOSS prompt and nothing rejects one for
// its word count. They exist so that Enhance, the queued expansion and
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

export function promptNeedsCondensationForModel(modelId: string, prompt: string): boolean {
  return promptWordBudgetForModel(modelId) !== null
    && countPromptWords(prompt) > KREA_PROMPT_CONDENSE_TRIGGER_WORDS;
}

// Ideogram 4.6 is trained on structured JSON captions, so every prompt that is
// not already one is converted by its caption writer, whatever its length. It
// has no word budget and is never condensed.
export function promptNeedsExpansionForModel(modelId: string, prompt: string, referenceCount = 0): boolean {
  const target = classifyImageModelTarget(modelId);
  if (target === 'ideogram') return !looksLikeIdeogramCaption(prompt);
  // A MOSS prompt that is one JSON object is a layout, the app's or the
  // model's own, and is rendered as written.
  if (target === 'moss') return countPromptWords(prompt) < MOSS_PROMPT_EXPAND_BELOW_WORDS && !isStructuredPrompt(prompt);
  return target === 'h3image'
    && countPromptWords(prompt) < H3_IMAGE_PROMPT_EXPAND_BELOW_WORDS
    && !(referenceCount > 0 && H3_IMAGE_PICTURE_TOKEN.test(prompt));
}
