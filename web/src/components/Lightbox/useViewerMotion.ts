import { useLayoutEffect, useRef } from 'react';
import { useReducedMotion } from '../../hooks/useReducedMotion';
import { overlayExitDurationMs, parseCssDurationMs } from '../../lib/overlayDuration';

/** Only the two ends of the viewer lifetime travel. The shell's own fade
 * covers references, masters, reduced motion and a vanished opener. */
export function useViewerMotion(frame: HTMLDivElement | null, closing: boolean) {
  const reduced = useReducedMotion();
  const travel = useRef<Animation | null>(null);
  useLayoutEffect(() => {
    if (!frame) return;
    // Keep an interrupted entrance's current pose for an immediate Escape.
    const pose = closing && travel.current ? getComputedStyle(frame).transform : 'none';
    travel.current?.cancel();
    travel.current = null;
    const id = frame.dataset.picture;
    if (reduced || !id) return;
    const slit = document.querySelector(`[data-strip][data-rest="${CSS.escape(id)}"] [data-front][data-tile="${CSS.escape(id)}"]`);
    if (!slit) return;
    const from = slit.getBoundingClientRect();
    const to = frame.getBoundingClientRect();
    if (!from.width || !from.height || !to.width || !to.height) return;
    const dx = from.left - to.left + (from.width - to.width) / 2;
    const dy = from.top - to.top + (from.height - to.height) / 2;
    const small = `translate(${dx}px, ${dy}px) scale(${from.width / to.width}, ${from.height / to.height})`;
    const style = getComputedStyle(frame);
    const duration = closing ? overlayExitDurationMs() : parseCssDurationMs(style.getPropertyValue('--dur-entrance'));
    if (!Number.isFinite(duration) || duration <= 0) return;
    travel.current = frame.animate({ transform: closing ? [pose, small] : [small, 'none'] }, {
      duration,
      easing: style.getPropertyValue(closing ? '--ease-exit' : '--ease-out').trim(),
      fill: closing ? 'forwards' : 'none',
    });
  }, [frame, closing, reduced]);
}
