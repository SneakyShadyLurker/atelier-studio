export interface PromptLead {
  lead: string;
  rest: string;
  /** True when Copy and Show full prompt must use a separate stored text. */
  caption: boolean;
}

function record(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function captionText(prompt: string): string | null {
  if (!prompt.trimStart().startsWith('{')) return null;
  try {
    const obj: unknown = JSON.parse(prompt);
    if (!record(obj)) return null;
    const { high_level_description: text, compositional_deconstruction: scene } = obj;
    if (typeof text !== 'string' || !text.trim() || !record(scene)
        || typeof scene.background !== 'string' || !Array.isArray(scene.elements)) return null;
    return text;
  } catch {
    return null;
  }
}

const pairs = new Map([['(', ')'], ['[', ']'], ['{', '}'], ['“', '”'], ['«', '»'], ['「', '」'], ['"', '"']]);
const wide = /[\p{Script=Han}\p{Script=Katakana}\p{Script=Hiragana}\p{Script=Hangul}]/u;

/** Prefer a sentence, then a clause, then a space outside quotes and
 * template tokens. Indices always refer to the unmodified display string. */
function boundary(text: string): number {
  // Exclude only *paired* ranges. An unmatched bracket or an inch mark
  // must not suppress all subsequent word and clause boundaries.
  const paired = new Map<number, number>();
  const stack: { start: number; closing: string }[] = [];
  for (let i = 0; i < text.length; i++) {
    const char = text[i] ?? '';
    const open = stack.at(-1);
    if (open?.closing === char) {
      paired.set(open.start, i);
      stack.pop();
    } else {
      const closing = pairs.get(char);
      if (closing && !(char === '"' && /[0-9]/.test(text[i - 1] ?? ''))) {
        stack.push({ start: i, closing });
      }
    }
  }

  let length = 0;
  let index = 0;
  let until = -1;
  let sentence = 0;
  let clause = 0;
  let word = 0;
  for (const char of text) {
    const isWide = wide.test(char);
    length += isWide ? 2.5 : 1;
    if (length > 80 && word) return sentence || clause || word;
    const end = index + char.length;
    until = Math.max(until, paired.get(index) ?? -1);
    if (index > until) {
      const atBreak = end === text.length || /\s/.test(text[end] ?? '');
      const stop = /[。！？]/u.test(char) || (/[.!?]/.test(char) && atBreak);
      const pause = /[、，；：\n]/u.test(char) || (/[,;:]/.test(char) && atBreak);
      const space = /\s/u.test(char);
      if (stop || pause || space || isWide) {
        word = space ? index : end;
        if (length >= 24) {
          if (stop && !sentence) sentence = word;
          if (pause) clause = word;
        }
      }
    }
    index = end;
  }
  return length <= 80 ? text.length : sentence || clause || word || text.length;
}

export function promptLead(prompt: string): PromptLead {
  const caption = captionText(prompt);
  const text = caption ?? prompt;
  let cut = boundary(text);
  // A full-width stop can fall just beyond the last wide character.
  // Never start the continuation with the preceding sentence's punctuation.
  while (cut < text.length && /[。！？、，；：]/u.test(text[cut] ?? '')) cut++;
  return { lead: text.slice(0, cut), rest: text.slice(cut), caption: caption !== null };
}
