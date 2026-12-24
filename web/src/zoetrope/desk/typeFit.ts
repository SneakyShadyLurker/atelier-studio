/** Largest size at which `words` fit `lines(size)` lines of `width`, from
 * widths measured once at 1px. No layout: the caller checks the answer
 * against the page once instead of trying a dozen sizes in it. */
export interface Measured {
  /** Advance per word at 1px, punctuation and marks included. */
  readonly words: readonly number[];
  readonly space: number;
}

export function linesAt({ words, space }: Measured, size: number, width: number): number {
  let lines = 1;
  let used = 0;
  for (const word of words) {
    const next = word * size;
    if (used > 0 && used + space * size + next > width) {
      lines++;
      used = next;
    } else used += (used > 0 ? space * size : 0) + next;
  }
  return lines;
}

export function largestFit(text: Measured, width: number, height: number, lineHeight: number, min: number, max: number): number {
  const longest = Math.max(0, ...text.words);
  let low = min;
  let high = Math.max(min, Math.floor(Math.min(max, longest ? width / longest : max)));
  while (low < high) {
    const middle = Math.ceil((low + high) / 2);
    if (linesAt(text, middle, width) * middle * lineHeight <= height) low = middle;
    else high = middle - 1;
  }
  return low;
}
