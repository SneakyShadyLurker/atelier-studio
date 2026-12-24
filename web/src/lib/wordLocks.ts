import { quoteBraces } from './literalText';
import type { RawVarToken } from './promptResolver';
import { collectRawVarTokens, keysByRawToken } from './promptResolver';
import { occurrencePin, pinsFromEntries, type Pins } from './promptPins';

export interface WordLock {
  readonly index: number;
  readonly listName: string;
  readonly subject: number | null;
  readonly optionId: string;
}

export interface SentenceRoll {
  readonly templateId: string | null;
  readonly seed: number;
  readonly locks: readonly WordLock[];
  // Other words held only until the next press, including a value the
  // reader just unlocked. They never become constraints on the next roll.
  readonly literal?: readonly number[];
  readonly held?: readonly WordLock[];
  readonly recent?: readonly number[];
}

function sameToken(token: RawVarToken | undefined, lock: WordLock): token is RawVarToken {
  return token?.listName === lock.listName && token.subject === lock.subject;
}

export function wordLock(token: RawVarToken, index: number, optionId: string): WordLock {
  return { index, listName: token.listName, subject: token.subject, optionId };
}

export function setWordLock(roll: SentenceRoll, word: WordLock, optionId: string | null): SentenceRoll {
  const others = roll.locks.filter(lock => lock.index !== word.index);
  return { templateId: roll.templateId, seed: roll.seed, ...(roll.literal ? { literal: roll.literal } : {}), locks: optionId === null ? others : [...others, { ...word, optionId }] };
}

export function rollFromPins(body: string, templateId: string | null, seed: number, pins: Pins): SentenceRoll {
  const tokens = collectRawVarTokens(body);
  const keys = keysByRawToken(body, tokens, { seed, pins: {} });
  const locks: WordLock[] = [];
  for (const [index, key] of keys) {
    const token = tokens[index];
    if (!token) continue;
    const id = occurrencePin(pins, key, token.listName);
    if (id !== undefined) locks.push(wordLock(token, index, id));
  }
  return { templateId, seed, locks };
}

// Keep the raw addresses for display as well as for translating locks. A
// token in an undrawn branch has no key this time, but stays in roll.locks.
export function rollBindings(body: string, roll: SentenceRoll) {
  const tokens = collectRawVarTokens(body);
  const keys = keysByRawToken(body, tokens, { seed: roll.seed, pins: {} });
  const rawIndex = new Map<string, number>();
  for (const [index, key] of keys) rawIndex.set(key, index);
  const active: [string, string][] = [];
  const held: [string, string][] = [];
  for (const lock of roll.held ?? []) {
    const key = keys.get(lock.index);
    if (key !== undefined && sameToken(tokens[lock.index], lock)) held.push([key, lock.optionId]);
  }
  for (const lock of roll.locks) {
    const key = keys.get(lock.index);
    if (key !== undefined && sameToken(tokens[lock.index], lock)) active.push([key, lock.optionId]);
  }
  return { tokens, rawIndex, pins: pinsFromEntries(active), held: pinsFromEntries(held) };
}

// Preserve only complete tokens outside the edit. Repeated text can put
// the same edit in more than one place. Keep only the prefix and suffix
// common to every minimal placement, so deleting one of two identical
// words with no distinguishing context never transfers its lock.
export function editRoll(before: string, after: string, roll: SentenceRoll): SentenceRoll {
  if ((!roll.locks.length && !roll.literal?.length) || !after) return { templateId: null, seed: roll.seed, locks: [] };
  if (before === after) return { ...roll, templateId: null };
  const n = Math.min(before.length, after.length);
  let left = 0;
  let right = 0;
  while (left < n && before[left] === after[left]) left++;
  while (right < n && before.at(-right - 1) === after.at(-right - 1)) right++;
  const literal: number[] = [];
  for (const at of roll.literal ?? []) {
    if (at < left) literal.push(at);
    else if (at >= before.length - right) {
      const shifted = at + after.length - before.length;
      if (shifted >= left) literal.push(shifted);
    }
  }
  const original = collectRawVarTokens(quoteBraces(before, roll.literal)?.body ?? '');
  const tokens = collectRawVarTokens(quoteBraces(after, literal)?.body ?? '');
  // A shared "{{" is not a shared token. Treat each word as one unit.
  for (const [body, words] of [[before, original], [after, tokens]] as const) {
    for (const word of words) {
      if (word.start < left && left < word.end) left = word.start;
      if (word.start < body.length - right && body.length - right < word.end) right = body.length - word.end;
    }
  }
  const overlap = Math.max(0, left + right - n);
  const byStart = new Map(tokens.map((token, index) => [token.start, index]));
  const locks: WordLock[] = [];
  for (const lock of roll.locks) {
    const token = original[lock.index];
    if (!sameToken(token, lock)) continue;
    const offset = token.end <= left - overlap ? 0
      : token.start >= before.length - right + overlap ? after.length - before.length : null;
    if (offset === null) continue;
    const index = byStart.get(token.start + offset);
    if (index === undefined) continue;
    const target = tokens[index];
    if (sameToken(target, lock) && target.end === token.end + offset) locks.push({ ...lock, index });
  }
  return { templateId: null, seed: roll.seed, locks, ...(literal.length ? { literal } : {}) };
}
