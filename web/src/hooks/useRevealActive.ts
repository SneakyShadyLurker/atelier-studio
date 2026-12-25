import { useEffect, type RefObject } from 'react';

/** How far a scroller must move so the item `[start, end]` lies inside `[from, to]`. */
function shortfall(start: number, end: number, from: number, to: number): number {
  if (start < from) return start - from;
  return end > to ? end - to : 0;
}

/**
 * Keeps the active item of a scrolling strip or list in view (on mount too, so
 * a restored item is not parked past the edge). Only the strip scrolls;
 * scrollIntoView would also move the page. `activeId` changes whenever another
 * item, or the same one anew, becomes the active one.
 */
export function useRevealActive(stripRef: RefObject<HTMLElement | null>, activeSelector: string, activeId: string): void {
  useEffect(() => {
    const strip = stripRef.current;
    if (!strip) return;
    const revealActive = () => {
      // Someone already moving through the items keeps the one they are on.
      const focused = document.activeElement;
      const active = focused !== null && focused !== strip && strip.contains(focused) ? focused : strip.querySelector(activeSelector);
      if (!active || (strip.scrollWidth <= strip.clientWidth && strip.scrollHeight <= strip.clientHeight)) return;
      const outer = strip.getBoundingClientRect();
      const item = active.getBoundingClientRect();
      const style = getComputedStyle(strip);
      const edgeX = Number.parseFloat(style.scrollPaddingInlineStart) || 0;
      const edgeY = Number.parseFloat(style.scrollPaddingBlockStart) || 0;
      const left = shortfall(item.left, item.right, outer.left + edgeX, outer.right - edgeX);
      const top = shortfall(item.top, item.bottom, outer.top + edgeY, outer.bottom - edgeY);
      if (left !== 0 || top !== 0) strip.scrollBy({ left, top });
    };
    revealActive();
    if (typeof ResizeObserver === 'undefined') return;
    const observer = new ResizeObserver(revealActive);
    observer.observe(strip);
    return () => { observer.disconnect(); };
  }, [stripRef, activeSelector, activeId]);
}
