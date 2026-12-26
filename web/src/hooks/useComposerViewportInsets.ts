import { useEffect } from 'react';
import type { RefObject } from 'react';
import { isPhoneViewport } from './useIsPhone';
import { followViewport, setPropertyIfChanged, visualBottom, writeKeyboardInsets } from './useKeyboardInsets';

/** Publishes how much of the feed the Composer covers, as it and the keyboard move. */
export function useComposerViewportInsets(wrapRef: RefObject<HTMLElement | null>): void {
  useEffect(() => {
    const wrapEl = wrapRef.current;
    if (!wrapEl) return;
    const root = document.documentElement;
    let feedPress: number | null = null;
    const updateReserve = () => {
      if (feedPress !== null) return;
      const fromBottom = Math.max(0, visualBottom() - wrapEl.getBoundingClientRect().top);
      setPropertyIfChanged(root, '--composer-top', `${fromBottom}px`);
    };
    const update = () => {
      // The Composer stands on the inset, so it is current before the measure.
      writeKeyboardInsets();
      updateReserve();
    };
    const follower = followViewport(update);
    // The desktop dock yields on pointerdown. Shrinking the feed's bottom
    // padding in the same press can scroll the button out from under the
    // pointer before release. Keep its space until hit testing is complete.
    const release = (event: PointerEvent | FocusEvent) => {
      if (feedPress === null || ('pointerId' in event && event.pointerId !== feedPress)) return;
      feedPress = null;
      follower.schedule();
    };
    const press = (event: PointerEvent) => {
      if (!event.isPrimary || event.button !== 0 || isPhoneViewport()) return;
      if (event.target instanceof Element && event.target.closest('[data-virtualized="canvas"] button, [data-feed-fallback] button')) {
        feedPress = event.pointerId;
      }
    };
    update();
    // The height limit can resize the dock itself. Only measure it here.
    const ro = new ResizeObserver(updateReserve);
    ro.observe(wrapEl);
    window.addEventListener('pointerdown', press, true);
    window.addEventListener('pointerup', release, true);
    window.addEventListener('pointercancel', release, true);
    window.addEventListener('blur', release);
    return () => {
      follower.stop();
      ro.disconnect();
      window.removeEventListener('pointerdown', press, true);
      window.removeEventListener('pointerup', release, true);
      window.removeEventListener('pointercancel', release, true);
      window.removeEventListener('blur', release);
      root.style.removeProperty('--composer-top');
    };
  }, [wrapRef]);
}
