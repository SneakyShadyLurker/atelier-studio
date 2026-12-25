/** Reads a duration token as set on the root, in ms (0 when missing). */
function tokenMs(name: string): number {
  const value = getComputedStyle(document.documentElement).getPropertyValue(name).trim();
  const amount = Number.parseFloat(value);
  if (!Number.isFinite(amount)) return 0;
  return value.endsWith('ms') ? amount : amount * 1000;
}

/**
 * Lets the viewer's frame grow out of the feed tile it was opened from, so the
 * eye never loses the picture. The two share one aspect ratio, so this is one
 * translate and one uniform scale on the compositor. It does nothing under
 * reduced motion, when the tile is not on screen, or where the engine has no
 * element animations; the frame then keeps its ordinary entrance.
 */
export function openFromTile(frame: HTMLElement, tileId: string): void {
  if (typeof frame.animate !== 'function' || matchMedia('(prefers-reduced-motion: reduce)').matches) return;
  const tile = document.querySelector<HTMLElement>(`[data-feed-tile="${CSS.escape(tileId)}"], [data-archive-tile="${CSS.escape(tileId)}"]`);
  if (!tile || frame.offsetWidth === 0) return;
  const from = tile.getBoundingClientRect();
  if (from.width === 0 || from.bottom < 0 || from.top > window.innerHeight) return;
  const to = frame.getBoundingClientRect();
  const dx = from.left + from.width / 2 - (to.left + to.width / 2);
  const dy = from.top + from.height / 2 - (to.top + to.height / 2);
  // offsetWidth ignores the entrance scale the frame may already carry.
  const scale = from.width / frame.offsetWidth;
  frame.animate(
    [{ transform: `translate(${String(dx)}px, ${String(dy)}px) scale(${String(scale)})`, opacity: 1 }, { transform: 'none', opacity: 1 }],
    { duration: tokenMs('--dur-entrance'), easing: 'cubic-bezier(.22, 1, .36, 1)' },
  );
}
