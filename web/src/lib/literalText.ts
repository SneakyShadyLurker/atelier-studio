import type { VariableList } from '@atelier/shared';

// A completed passage may itself read like a token. Remember which braces
// were copied as text, so typing a new token next to it still works. Use
// UTF-16 offsets throughout, just like selectionStart and the token walker.
export function literalBraces(text: string, offset = 0) {
  const result: number[] = [];
  for (let i = 0; i < text.length; i++) {
    if (text[i] === '{' || text[i] === '}') result.push(i + offset);
  }
  return result;
}

export function validBraces(body: string, positions: unknown): positions is number[] {
  return Array.isArray(positions) && positions.length <= body.length
    && positions.every((at: unknown, i) => typeof at === 'number' && Number.isInteger(at)
      && (body[at] === '{' || body[at] === '}') && (i === 0 || at > Number(positions[i - 1])));
}

export function quoteBraces(body: string, positions: readonly number[] | undefined, lists: readonly VariableList[] = []) {
  if (!positions?.length) return { body, restore: (text: string) => text };
  // Single code units keep the original offsets intact. Neither marker
  // may occur in prose or in a choice that could be substituted into it.
  const excluded = new Set(body);
  for (const list of lists) {
    for (const option of list.options) {
      for (const c of option.value) {
        const code = c.charCodeAt(0);
        if (code >= 0xe000 && code <= 0xf8ff) excluded.add(c);
      }
    }
  }
  const marker = () => {
    let c = 0xe000;
    while (c < 0xf900 && excluded.has(String.fromCharCode(c))) c++;
    if (c === 0xf900) return null;
    const value = String.fromCharCode(c);
    excluded.add(value);
    return value;
  };
  const left = marker();
  const right = marker();
  if (!left || !right) return null;
  const chars = body.split('');
  for (const i of positions) chars[i] = body[i] === '{' ? left : right;
  return { body: chars.join(''), restore: (text: string) => text.replaceAll(left, '{').replaceAll(right, '}') };
}
