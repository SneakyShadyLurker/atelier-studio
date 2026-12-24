import type { TagDimension, VariableList } from '@atelier/shared';
import { collectVarOccurrences, mulberry32, resolveText, selectableOptions, weightedShuffle } from './promptResolver';
import type { Sentence, WordPart } from './sentence';

// Only a hint for choosing the next variation. Keep up to nine small numbers
// in the per-tab draft instead of retaining a history of prompt text.
export const RECENT_LIMIT = 9;
export function sentenceSignature(text: string) {
  let signature = 0;
  for (let i = 0; i < text.length; i++) signature = Math.imul(signature, 31) + text.charCodeAt(i) | 0;
  return signature;
}

// Preserve an ordinary weighted draw unless it would repeat a recent line.
// Try coherent substitutions in weighted order, then actually solve the best
// candidate once. A transient pick does not turn into a user's lock. Record
// the winning assignment as usual, so reopening never needs this history.
export function variation(
  body: string,
  sentence: Sentence,
  lists: readonly VariableList[],
  dims: readonly TagDimension[],
  recent: readonly number[],
  restore: (text: string) => string,
) {
  if (!recent.length || sentence.warnings.length) return null;
  let best = recent.indexOf(sentenceSignature(restore(sentence.text).trim()));
  if (best < 0) return null;
  const occurrences = collectVarOccurrences(sentence.resolvedBody);
  const random = mulberry32(sentence.seed);
  const words = sentence.parts.filter((part): part is WordPart => part.kind === 'word' && !part.locked);
  if (!words.length) return null;
  let choice: { key: string; id: string; text: string } | undefined;
  let budget = 64;
  const first = Math.floor(random() * words.length);
  for (let i = 0; i < words.length && best >= 0 && budget > 0; i++) {
    const word = words[(first + i) % words.length];
    if (!word || word.list.options.length < 2) continue;
    const available = selectableOptions(word.occurrence, occurrences, sentence.picks, lists, dims);
    for (const option of weightedShuffle(available, random)) {
      if (--budget < 0) break;
      if (option.value === word.text) continue;
      const text = sentence.parts.map(part => part === word ? option.value : part.text).join('');
      const rank = recent.indexOf(sentenceSignature(restore(text).trim()));
      // Newest is first. Prefer unseen, otherwise the least recent.
      if (rank === -1 || rank > best) {
        best = rank;
        choice = { key: word.occurrence.key, id: option.id, text };
        if (rank < 0) break;
      }
    }
  }
  if (!choice) return null;
  const result = resolveText(body, lists, dims, {
    seed: sentence.seed, pins: { ...sentence.picks, [choice.key]: choice.id },
  });
  return result.text === choice.text && !result.warnings.length ? result : null;
}
