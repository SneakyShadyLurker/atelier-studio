import { isReducedMotionPreferred } from '../../hooks/useReducedMotion';

/** The building's few set pieces. They only decorate: none holds a value,
 * delays an action or outlives the press that caused it. */
function token(name: string, fallback: number) {
  return parseFloat(getComputedStyle(document.documentElement).getPropertyValue(name)) || fallback;
}

const EASE = 'cubic-bezier(.22,1,.36,1)';
let risen = false;

/** Once per page load the sun comes round, the openings light up and
 * Generate switches on last. The first press or key ends it at once. */
export function sunrise() {
  if (risen) return;
  risen = true;
  if (isReducedMotionPreferred()) return;
  const root = document.documentElement;
  root.dataset.sunrise = '';
  const stop = new AbortController();
  const end = () => {
    delete root.dataset.sunrise;
    clearTimeout(timer);
    stop.abort();
  };
  const timer = setTimeout(end, 1600);
  for (const event of ['pointerdown', 'keydown', 'wheel'] as const) {
    window.addEventListener(event, end, { capture: true, passive: true, signal: stop.signal });
  }
}

/** Generate shuts like a shutter and lets go; the light it held runs to
 * the place where the picture will appear. */
export function release(desk: HTMLElement | null) {
  if (isReducedMotionPreferred()) return;
  desk?.querySelector('[data-generate]')?.animate([
    { clipPath: 'inset(-130px)' },
    { clipPath: 'inset(48% -4px)', offset: 0.3 },
    { clipPath: 'inset(-130px)' },
  ], { duration: token('--dur-reveal', 500), easing: EASE });
  document.querySelector('[data-pulse]')?.animate([
    { opacity: 0, translate: '-60% 0' },
    { opacity: 1, offset: 0.25 },
    { opacity: 0, translate: '130% 0' },
  ], { duration: token('--dur-reveal', 500) * 1.8, delay: token('--dur-hover', 120), easing: 'cubic-bezier(.4,0,.2,1)' });
}

const wipe = 'linear-gradient(102deg, #000 34%, transparent 64%)';

/** Another picture's words arrive with the light, from left to right. */
export function sweep(node: Element | null | undefined) {
  if (!node || isReducedMotionPreferred()) return;
  const mask = { maskImage: wipe, maskRepeat: 'no-repeat', maskSize: '300% 160%' };
  node.animate([{ ...mask, maskPosition: '100% 50%' }, { ...mask, maskPosition: '0% 50%' }], {
    duration: token('--dur-rise', 420) * 1.35, easing: EASE,
  });
}
