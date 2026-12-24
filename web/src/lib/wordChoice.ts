import type { ComposerLibrary } from './resolveComposerPrompt';
import { collectVarOccurrences, evaluateAxis, type AxisEvaluation } from './promptResolver';
import type { Sentence, WordPart } from './sentence';
import { setWordLock, type SentenceRoll } from './wordLocks';

export function evaluateWord(word: WordPart, sentence: Sentence, library: ComposerLibrary) {
  return evaluateAxis(word.occurrence, collectVarOccurrences(sentence.resolvedBody),
    sentence.pins, library.variableLists, library.dimensions);
}

// The menu and manual stepping include manual-only choices. Automatic rolls
// and sweeps use positive weights exclusively.
export function stepChoice(evaluations: readonly AxisEvaluation[], current: string, delta: number) {
  const values = evaluations.filter(item => item.admissible);
  const position = values.findIndex(item => item.option.id === current);
  if (values.length < 2 || position < 0) return null;
  return values[((position + delta) % values.length + values.length) % values.length]?.option ?? null;
}

export function chooseWord(roll: SentenceRoll, sentence: Sentence, word: WordPart, id: string | null, library: ComposerLibrary) {
  const next = setWordLock(roll, word.address, id);
  const occurrences = collectVarOccurrences(sentence.resolvedBody);
  if (id !== null) {
    const allowed = (pins: Sentence['pins']) => evaluateAxis(word.occurrence, occurrences, pins,
      library.variableLists, library.dimensions).some(item => item.option.id === id && item.admissible);
    if (!allowed(sentence.pins)) return roll;
    // A conflicting unlocked value must move. Let the solver draw it again
    // under the new lock, without converting any other choice into a lock.
    if (!allowed(sentence.picks)) return next;
  }
  const held = sentence.parts.flatMap(item => {
    if (item.kind !== 'word') return [];
    if (item.address.index === word.address.index) return id === null ? [item.address] : [];
    return item.locked ? [] : [item.address];
  });
  return { ...next, held };
}
