/**
 * The feed following new work, eased.
 *
 * A batch entering at the newest end makes the feed follow it: the scroller
 * moves down by the batch's height and every row on screen jumps up by as
 * much. That commit runs outside a Transition (lib/feedMotion), so no view
 * transition interpolates the rows. The jump is eased here instead: the
 * row window is offset back by the distance it just travelled and released to rest
 * on the view tokens, a transform on one element, on the compositor, with
 * nothing captured and no input suspended.
 *
 * Offsets add up (`composite: 'add'`), so a second follow scroll arriving
 * while the first still eases continues the same motion instead of
 * restarting it. That includes the corrections the virtualizer makes in
 * either direction as the new row measures against its estimate: each is
 * offset by its own distance, so the rows never jump back.
 */

import { parseCssDurationMs } from './overlayDuration';

/** Longer than any single follow: past this the list would fly in from off screen. */
const MAX_EASED_DISTANCE_PX = 1600;

let viewTokensCache = new WeakMap<HTMLElement, { readonly duration: number; readonly easing: string }>();

if (typeof window !== 'undefined' && typeof window.matchMedia === 'function') {
  const reducedMotionQuery = window.matchMedia('(prefers-reduced-motion: reduce)');
  reducedMotionQuery.addEventListener('change', () => {
    viewTokensCache = new WeakMap();
  });
}

function readViewTokens(list: HTMLElement): { readonly duration: number; readonly easing: string } {
  const cached = viewTokensCache.get(list);
  if (cached) return cached;
  const style = getComputedStyle(list);
  const duration = parseCssDurationMs(style.getPropertyValue('--dur-view'));
  const rawEasing = style.getPropertyValue('--ease-view').trim();
  const tokens = { duration, easing: rawEasing === '' ? 'ease-out' : rawEasing };
  viewTokensCache.set(list, tokens);
  return tokens;
}

/** Ease `list` over the `distance` its scroller just moved (down is positive). */
export function easeFeedFollow(list: HTMLElement | null, distance: number): void {
  if (!list || typeof list.animate !== 'function' || Math.abs(distance) < 1 || Math.abs(distance) > MAX_EASED_DISTANCE_PX) return;
  const { duration, easing } = readViewTokens(list);
  if (!(duration > 0)) return;
  // Firefox places anchored popovers without ancestor transforms, so while this
  // animation runs an open anchored surface in the feed sits offset by the
  // animated distance and corrects when the animation ends. Keep transform
  // because animating top would run layout every frame.
  const frames = [{ transform: `translateY(${String(distance)}px)` }, { transform: 'translateY(0px)' }];
  try {
    list.animate(frames, { duration, easing, composite: 'add' });
  } catch {
    // An easing the engine cannot parse: the row jump is the fallback.
  }
}
