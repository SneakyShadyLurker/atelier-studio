import type { AiFillBatchItem, GenerateRequest, PromptLibraryResponse } from '@atelier/shared';
import { ideogramSettings } from '@atelier/shared';
import { staticSegmentsLength } from '@atelier/shared/ai-fill';
import type { ComposerDraft } from '../store/atelier';
import { fixedPassages, type Sentence } from './sentence';
import { RECENT_LIMIT, sentenceSignature } from './variation';
import { nextSeed } from './seed';
import type { SentenceRoll } from './wordLocks';

// true is final text, even if a list value or a completed fill looks like
// template grammar. Only an explicit set of blanks can still call a writer.
export type FrozenRoll = true | AiFillBatchItem;

export interface ShownSentence {
  readonly body: string;
  readonly roll: SentenceRoll;
  readonly sentence: Sentence;
}

export interface CommittedRoll {
  readonly text: string;
  readonly resolved: FrozenRoll;
  readonly length: number;
  readonly provenance: GenerateRequest['provenance'];
  readonly lockedSeed: number | null;
  readonly next: SentenceRoll;
}

// A preview belongs to its exact sentence. The reader's composition
// choices survive a word change. Model, ratio and reference checks still
// run in the composition controls and when building the request.
export function draftForSentence(draft: ComposerDraft, prompt: string): ComposerDraft {
  const { moss, ideogram } = draft;
  const next = { ...draft, prompt };
  if (moss && moss.prompt !== prompt) {
    next.moss = { ...moss, prompt, options: { mode: moss.options.mode } };
  }
  if (ideogram && ideogram.prompt !== prompt) {
    next.ideogram = { ...ideogram, prompt, options: ideogramSettings(ideogram.options) };
  }
  return next;
}

// No resolver here. The exact words painted on the desk are the source
// for the request, its reusable layout and the record attached to a batch.
export function commitRoll(
  shown: ShownSentence,
  draft: Pick<ComposerDraft, 'prompt' | 'roll'>,
  templates: PromptLibraryResponse['templates'] | undefined,
  lockedSeed: number | null,
  advance: () => number = nextSeed,
): CommittedRoll | null {
  const { body, roll, sentence } = shown;
  if (draft.prompt !== body || draft.roll !== roll || sentence.seed !== roll.seed) return null;
  const { text, resolved, length } = freezeSentence(sentence);
  const template = templates?.find(t => t.id === roll.templateId && t.body === body);
  return {
    text, resolved, lockedSeed, length,
    provenance: template ? { templateId: template.id, rollSeed: roll.seed, pins: { ...sentence.picks } } : undefined,
    next: {
      templateId: roll.templateId, locks: roll.locks, seed: advance(),
      ...(roll.literal ? { literal: roll.literal } : {}),
      recent: [sentenceSignature(text), ...(roll.recent ?? [])].slice(0, RECENT_LIMIT),
    },
  };
}

export function freezeSentence(sentence: Sentence): Pick<CommittedRoll, 'text' | 'resolved' | 'length'> {
  const text = sentence.text.trim();
  const { instructions, staticSegments } = fixedPassages(sentence.parts);
  let resolved: FrozenRoll = true;
  if (instructions.length) {
    // Match the request's trim only on the two outside edges. Spaces on
    // either side of a fill are part of the text the user approved.
    staticSegments[0] = (staticSegments[0] ?? '').trimStart();
    staticSegments[instructions.length] = (staticSegments[instructions.length] ?? '').trimEnd();
    resolved = { instructions, staticSegments };
  }
  return { text, resolved, length: resolved === true ? text.length : staticSegmentsLength(staticSegments) };
}
