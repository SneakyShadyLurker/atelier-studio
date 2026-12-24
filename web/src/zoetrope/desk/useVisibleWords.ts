import { useLayoutEffect, useState, type RefObject } from 'react';
import type { Sentence } from '../../lib/sentence';

// The line clamp keeps controls in the DOM even below its last visible
// line. Keep those controls out of the arrow sequence and the tab order.
export function useVisibleWords(group: RefObject<HTMLElement | null>, sentence: Sentence) {
  const [hidden, setHidden] = useState<readonly number[]>([]);
  useLayoutEffect(() => {
    const host = group.current;
    const slot = host?.closest('[data-sentence]');
    if (!host || !slot) return;
    let frame = 0;
    const measure = () => {
      frame = 0;
      const bounds = slot.getBoundingClientRect();
      if (!bounds.width || !bounds.height) return;
      const missing: number[] = [];
      for (const block of host.children) {
        const box = block.getBoundingClientRect();
        // The box of a word is taller than its tight display line.
        const slack = 1 + parseFloat(getComputedStyle(block).fontSize) * 0.24;
        for (const word of block.querySelectorAll<HTMLElement>('[data-word]')) {
          const rect = word.getBoundingClientRect();
          if (!rect.width || !rect.height || rect.bottom > Math.min(bounds.bottom, box.bottom) + slack
            || rect.top < Math.max(bounds.top, box.top) - slack || rect.right > box.right + 1 || rect.left < box.left - 1) {
            missing.push(Number(word.dataset.word));
          }
        }
      }
      setHidden(previous => previous.length === missing.length && missing.every((id, i) => id === previous[i])
        ? previous : missing);
    };
    const schedule = () => { if (!frame) frame = requestAnimationFrame(measure); };
    const observer = new ResizeObserver(schedule);
    observer.observe(slot);
    for (const block of host.children) observer.observe(block);
    document.fonts.addEventListener('loadingdone', schedule);
    schedule();
    return () => {
      observer.disconnect();
      document.fonts.removeEventListener('loadingdone', schedule);
      cancelAnimationFrame(frame);
    };
  }, [group, sentence]);
  return hidden;
}
