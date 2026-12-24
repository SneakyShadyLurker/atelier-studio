import type { Batch, PromptLibraryResponse, VariableList, VariableOption } from '@atelier/shared';
import { parseAiFillTokens, stripCardNotesToken } from '@atelier/shared/ai-fill';
import type { ResolveResult } from '@atelier/shared/prompt-resolver';
import { findTokens } from '@atelier/shared/template-tokens';
import type { ComposerLibrary } from './resolveComposerPrompt';
import { occurrencePin, pinAt } from './promptPins';
import { collectRawVarTokens, collectVarOccurrences, resolveText, type VarOccurrence } from './promptResolver';
import { quoteBraces } from './literalText';
import { variation } from './variation';
import { rollBindings, rollFromPins, wordLock, type SentenceRoll, type WordLock } from './wordLocks';

export interface WordPart {
  readonly kind: 'word';
  readonly text: string;
  readonly occurrence: VarOccurrence;
  readonly list: VariableList;
  readonly option: VariableOption;
  readonly address: WordLock;
  readonly locked: boolean;
}

export type SentencePart =
  | { readonly kind: 'plain'; readonly text: string }
  | { readonly kind: 'fill'; readonly text: string; readonly instruction: string }
  | WordPart;

export interface Sentence extends ResolveResult {
  readonly parts: readonly SentencePart[];
  readonly pins: Readonly<Record<string, string>>;
}

const plain = (text: string): SentencePart => ({ kind: 'plain', text });

// A macro in an option can change its length on the resolver's last pass.
// Keep blanks in order, counting literal option tokens too, but only allow
// the blanks that the original prompt marked as instructions.
function afterMacros(parts: SentencePart[], text: string): SentencePart[] {
  if (!parts.some(part => part.kind === 'fill')) return [plain(text)];
  const blanks = (input: string) => findTokens(input).filter(token => token.text.startsWith('{{ai-fill:'));
  const genuine = parts.flatMap(part => blanks(part.text).map(() => part.kind === 'fill'));
  const resolved = blanks(text);
  if (genuine.length !== resolved.length) return [plain(text)];
  const out: SentencePart[] = [];
  let cursor = 0;
  for (const [index, token] of resolved.entries()) {
    if (!genuine[index]) continue;
    const instruction = parseAiFillTokens(token.text).slots[0]?.instruction;
    if (!instruction) continue;
    if (cursor < token.start) out.push(plain(text.slice(cursor, token.start)));
    out.push({ kind: 'fill', text: token.text, instruction });
    cursor = token.end;
  }
  if (cursor < text.length || !out.length) out.push(plain(text.slice(cursor)));
  return out;
}

function partsFor(
  result: ResolveResult,
  lists: readonly VariableList[],
  bindings: ReturnType<typeof rollBindings>,
): SentencePart[] {
  const { resolvedBody: body, text, picks } = result;
  const tokens = collectRawVarTokens(body);
  const occurrences = collectVarOccurrences(body);
  const parts: SentencePart[] = [];
  let cursor = 0;
  let next = 0;

  // Walk the same macro-resolved body as the solver. Never search the final
  // text for a picked value: it can also occur in prose or in a second list.
  function append(end: number) {
    if (cursor < end) parts.push(plain(body.slice(cursor, end)));
    cursor = end;
  }

  function expand(end: number) {
    while (next < tokens.length) {
      const token = tokens[next];
      const occurrence = occurrences[next];
      if (!token || !occurrence || token.start >= end) break;
      next++;
      const id = pinAt(picks, occurrence.key);
      if (id === undefined) continue;
      const list = lists.find(entry => entry.name === occurrence.listName);
      const option = list?.options.find(entry => entry.id === id);
      if (!list || !option) continue;
      append(token.start);
      const index = bindings.rawIndex.get(occurrence.key);
      const raw = index === undefined ? undefined : bindings.tokens[index];
      if (raw && index !== undefined && raw.listName === token.listName && raw.subject === token.subject) {
        parts.push({
          kind: 'word', text: option.value, occurrence, list, option,
          address: wordLock(raw, index, option.id),
          locked: pinAt(bindings.pins, occurrence.key) === option.id,
        });
      } else {
        parts.push(plain(option.value));
      }
      cursor = token.end;
    }
    append(end);
  }

  // A list option may itself contain token syntax. Only a directive from
  // the prompt can request a fill. Words inside it belong to its instruction.
  for (const span of findTokens(body)) {
    if (!span.text.startsWith('{{ai-fill:')) continue;
    expand(span.start);
    const start = parts.length;
    expand(span.end);
    const token = parts.splice(start).map(part => part.text).join('');
    const { slots } = parseAiFillTokens(token);
    const instruction = slots[0]?.instruction;
    if (!instruction || slots.length !== 1) parts.push(plain(token));
    else parts.push({ kind: 'fill', text: token, instruction });
  }
  expand(body.length);
  // A post-pass transformation inside an option can erase a boundary.
  // Never guess which part of the final sentence is still editable.
  if (!parts.length || parts.map(part => part.text).join('') !== text) return afterMacros(parts, text);
  return parts;
}

export function resolveSentence(body: string, library: ComposerLibrary | undefined, roll: SentenceRoll, gated = false): Sentence {
  const quoted = quoteBraces(body, roll.literal, library?.variableLists);
  if (!quoted) return {
    seed: roll.seed, resolvedBody: '', text: body, parts: [plain(body)], pins: {}, picks: {},
    warnings: ['Could not separate the stored text from the new words.'],
  };
  const source = stripCardNotesToken(quoted.body);
  const bindings = rollBindings(source, roll);
  const lists = library?.variableLists ?? [];
  const solve = (pins: Record<string, string>) => resolveText(source, lists, library?.dimensions ?? [], { seed: roll.seed, pins });
  let result = roll.held?.length ? solve({ ...bindings.held, ...bindings.pins }) : solve(bindings.pins);
  if (roll.held?.length && result.warnings.length) result = solve(bindings.pins);
  const sentence = { ...result, pins: bindings.pins, parts: partsFor(result, lists, bindings) };
  const alternative = variation(source, sentence, lists, library?.dimensions ?? [], roll.recent ?? [], quoted.restore);
  const selected = alternative ? { ...alternative, pins: bindings.pins, parts: partsFor(alternative, lists, bindings) } : sentence;
  if (!roll.literal?.length && !gated) return selected;
  return {
    ...selected,
    text: quoted.restore(selected.text),
    parts: selected.parts.map((part): SentencePart => {
      if (part.kind === 'word') return part;
      if (part.kind === 'plain' || gated) return plain(quoted.restore(part.text));
      return { kind: 'fill', text: quoted.restore(part.text), instruction: quoted.restore(part.instruction) };
    }),
  };
}

export function sentenceParts(body: string, library: ComposerLibrary | undefined, roll: SentenceRoll) {
  return resolveSentence(body, library, roll).parts;
}

export function fixedPassages(parts: readonly SentencePart[]) {
  const staticSegments: string[] = [];
  const instructions: string[] = [];
  let segment = '';
  for (const part of parts) {
    if (part.kind !== 'fill') segment += part.text;
    else {
      staticSegments.push(segment);
      segment = '';
      instructions.push(part.instruction);
    }
  }
  staticSegments.push(segment);
  return { staticSegments, instructions };
}

// The prefix and suffix are anchored. Interior passages have to occur in
// order. If a fixed passage could sit in two places, we cannot tell which
// copy came from the user and which was written into the fill.
function recoverFills(text: string, segments: readonly string[]): string[] | null {
  const first = segments[0] ?? '';
  if (segments.length === 1) return text === first ? [] : null;
  const last = segments.at(-1) ?? '';
  if (!text.startsWith(first) || !text.endsWith(last)) return null;
  let left = first.length;
  let right = text.length - last.length;
  const positions: number[] = [];
  for (const segment of segments.slice(1, -1)) {
    const start = text.indexOf(segment, left);
    if (start < 0) return null;
    positions.push(start);
    left = start + segment.length;
  }
  if (left > right) return null;
  const fills: string[] = [];
  for (let i = segments.length - 2; i > 0; i--) {
    const segment = segments[i] ?? '';
    const start = text.lastIndexOf(segment, right - segment.length);
    if (start !== positions[i - 1]) return null;
    fills.push(text.slice(start + segment.length, right));
    right = start;
  }
  fills.push(text.slice(first.length, right));
  return fills.reverse();
}

// Generate trims the outer edges only. Keep the template body verbatim for
// provenance and never trim spaces next to a blank in the middle.
function submittedParts(sentence: Sentence) {
  const start = sentence.text.length - sentence.text.trimStart().length;
  const end = sentence.text.trimEnd().length;
  let offset = 0;
  return sentence.parts.map(part => {
    const left = offset;
    offset += part.text.length;
    if (left >= start && offset <= end) return part;
    return { ...part, text: sentence.text.slice(Math.max(left, start), Math.min(offset, end)) };
  });
}

export function matchBatchRoll(batch: Pick<Batch, 'prompt' | 'provenance'>, library: PromptLibraryResponse | undefined) {
  const record = batch.provenance;
  if (!record?.templateId || !library) return null;
  const template = library.templates.find(item => item.id === record.templateId);
  if (!template) return null;
  const body = template.body;
  const roll = rollFromPins(body, template.id, record.rollSeed, record.pins);
  const sentence = resolveSentence(body, library, roll);
  const used = new Set<string>();
  for (const { key, listName } of collectVarOccurrences(sentence.resolvedBody)) {
    const pinned = occurrencePin(record.pins, key, listName);
    if (pinned === undefined) continue;
    if (pinAt(sentence.picks, key) !== pinned) return null;
    used.add(pinAt(record.pins, key) === undefined ? listName : key);
  }
  if (Object.keys(record.pins).some(key => !used.has(key))) return null;
  const trimmed = submittedParts(sentence);
  const { staticSegments } = fixedPassages(trimmed);
  const fills = recoverFills(batch.prompt, staticSegments);
  if (!fills) return null;
  let i = 0;
  const parts = trimmed.map(part => part.kind === 'fill' ? plain(fills[i++] ?? '') : part);
  if (parts.map(part => part.text).join('') !== batch.prompt) return null;
  return { body, roll, sentence: { ...sentence, text: batch.prompt, parts } };
}
