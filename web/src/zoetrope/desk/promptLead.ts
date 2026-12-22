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
  let length = 0;
  let index = 0;
  let clause = 0;
  let word = 0;
  let first = 0;
  const stack: string[] = [];
  for (const char of text) {
    const isWide = wide.test(char);
    length += isWide ? 2.5 : 1;
    if (length > 190 && (first || word || clause)) break;
    const end = index + char.length;
    const closing = pairs.get(char);
    if (char === stack.at(-1)) stack.pop();
    else if (closing) stack.push(closing);
    if (!stack.length) {
      const sentence = /[。！？]/u.test(char) || (/[.!?]/.test(char) && /\s/.test(text[end] ?? ''));
      const pause = /[,;:、，；：\n]/u.test(char);
      if (sentence || pause || /\s/u.test(char) || isWide) {
        const pos = /\s/u.test(char) ? index : end;
        if (!first && pos > 0) first = pos;
        if (length <= 80) {
          word = pos;
          if (length >= 24) {
            if (sentence && text.length > 190) return pos;
            if (pause || sentence) clause = pos;
          }
        }
      }
    }
    index = end;
  }
  return length <= 190 ? text.length : clause || word || first || text.length;
}

export function promptLead(prompt: string): PromptLead {
  const caption = captionText(prompt);
  const text = caption ?? prompt;
  const cut = boundary(text);
  return { lead: text.slice(0, cut), rest: text.slice(cut), caption: caption !== null };
}
