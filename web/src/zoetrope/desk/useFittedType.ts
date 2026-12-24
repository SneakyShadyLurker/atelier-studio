import { useLayoutEffect, type RefObject } from 'react';
import { placeCuts } from '../scene/cuts';
import { largestFit, type Measured } from './typeFit';

const LEAD_SHARE = 0.64;
const LINE = 0.98;
const TRACKING = -0.018;
/** The chevron or lock behind a word you can change, in em. */
const MARK = 0.34;
/** The lead's own padding above and below its lines, in em (.lead). */
const PAD = 0.32;

/** The room for letters, without the padding the light and touch need. */
const inner = (block: Element) => block.clientWidth - (parseFloat(getComputedStyle(block).paddingInlineStart) || 0);

let ruler: CanvasRenderingContext2D | null = null;

function measure(lead: HTMLElement): Measured {
  ruler ??= document.createElement('canvas').getContext('2d');
  const { fontFamily, fontWeight } = getComputedStyle(lead);
  const wide = (value: string) => {
    if (!ruler) return value.length * 0.36;
    ruler.font = fontWeight + ' 100px ' + fontFamily;
    return ruler.measureText(value).width / 100 + value.length * TRACKING;
  };
  const words: number[] = [];
  // A mark belongs to the word before it and never wraps on its own.
  for (const node of lead.childNodes) {
    const parts = (node.textContent ?? '').split(/\s+/).filter(Boolean).map(wide);
    const last = parts.length - 1;
    if (node instanceof Element && node.querySelector('[data-word-mark]') && parts[last] !== undefined) parts[last] += MARK;
    words.push(...parts);
  }
  return { words, space: wide(' ') };
}

/** The largest type the wall can carry. A short prompt becomes an
 * inscription, a long one steps down until its opening phrase fits, and the
 * rest continues in reading size. A rolled word keeps the size unless it
 * stops fitting, so rolling never makes the whole prompt jump. */
export function useFittedType(slotRef: RefObject<HTMLElement | null>, text: string, picture: string | undefined) {
  useLayoutEffect(() => {
    const node = slotRef.current;
    if (!node) return;
    // Another picture starts afresh. Its words then keep the size they got.
    let size = node.dataset.typeOf === (picture ?? '') ? Number(node.dataset.type ?? 0) : 0;
    node.dataset.typeOf = picture ?? '';
    let frame = 0;
    let width = 0;
    let height = 0;
    let column = 0;
    const fit = () => {
      frame = 0;
      width = node.clientWidth;
      height = node.clientHeight;
      const lead = node.querySelector<HTMLElement>('[data-lead]');
      const rest = node.querySelector<HTMLElement>('[data-rest]');
      if (!lead || !width || !height) return;
      column = inner(lead);
      const room = rest ? height * LEAD_SHARE : height;
      const min = width < 480 ? 24 : 28;
      const max = Math.max(min, Math.min(width * 0.17, 190, room * 0.92));
      const best = largestFit(measure(lead), column * 0.985, room, LINE, min, max);
      if (size < min || size > best || size * 1.25 < best) size = best;
      node.removeAttribute('data-clamped');
      node.style.setProperty('--lead-lines', 'none');
      node.style.setProperty('--text-display', String(size) + 'px');
      let used = lead.scrollHeight;
      // Kerning, touch targets or a script without spaces can need more.
      for (let tries = 0; used - size * PAD > room && size > min && tries < 4; tries++) {
        size = Math.max(min, Math.floor(size * Math.max(0.72, Math.sqrt(room / used))));
        node.style.setProperty('--text-display', String(size) + 'px');
        used = lead.scrollHeight;
      }
      if (used - size * PAD > room) {
        node.setAttribute('data-clamped', '');
        // Words keep a full touch target, so their lines are taller.
        const word = lead.querySelector('[data-word]');
        const line = Math.max(size * 1.18, word ? parseFloat(getComputedStyle(word).lineHeight) || 0 : 0);
        node.style.setProperty('--lead-lines', String(Math.max(1, Math.floor(room / line))));
      }
      if (rest) {
        const line = parseFloat(getComputedStyle(rest).lineHeight) || 24;
        const lines = Math.floor((height - Math.min(used, lead.clientHeight) - 10) / line);
        rest.toggleAttribute('data-none', lines < 1);
        node.style.setProperty('--rest-lines', String(Math.max(1, lines)));
      }
      node.dataset.type = String(size);
      node.toggleAttribute('data-fine', size < 56);
      placeCuts();
    };
    const schedule = () => { if (!frame) frame = requestAnimationFrame(fit); };
    fit();
    // Before the frame paints, so a resize never shows the old size. The
    // slot keeps its own size whatever stands in it.
    const slotSize = new ResizeObserver(() => {
      if (node.clientWidth !== width || node.clientHeight !== height) fit();
    });
    slotSize.observe(node);
    // The word index can take a column beside the words. Their height is
    // the answer itself, so this one waits a frame instead of looping.
    const block = node.querySelector('[data-lead]');
    const wordsWidth = new ResizeObserver(() => {
      if (block && Math.abs(inner(block) - column) > 1) schedule();
    });
    if (block) wordsWidth.observe(block);
    // Measured in the fallback face until now.
    const refit = () => {
      size = 0;
      schedule();
    };
    document.fonts.addEventListener('loadingdone', refit);
    // WebKit can finish a face without that event. Asked for by name, it
    // answers in every engine.
    let gone = false;
    if (block) {
      const { fontFamily, fontWeight } = getComputedStyle(block);
      const face = fontWeight + ' 100px ' + fontFamily;
      if (!document.fonts.check(face)) void document.fonts.load(face).then(() => { if (!gone) refit(); }).catch(() => undefined);
    }
    return () => {
      gone = true;
      slotSize.disconnect();
      wordsWidth.disconnect();
      document.fonts.removeEventListener('loadingdone', refit);
      cancelAnimationFrame(frame);
    };
  }, [slotRef, text, picture]);
}
