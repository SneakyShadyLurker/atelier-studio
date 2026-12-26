import { useEffect, useEffectEvent } from 'react';
import type { RefObject } from 'react';
import { TEXT_ENTRY } from '../lib/focus';
import { motionDurationMs } from '../lib/overlayDuration';

/** Which way the panel leaves: a bottom sheet down, the phone drawer left. */
export type DismissEdge = 'down' | 'left';

interface DragDismissOptions {
  readonly enabled: boolean;
  readonly edge?: DismissEdge | undefined;
  /** The panel to move when the listener's element only surrounds it. */
  readonly panel?: ((root: HTMLElement) => HTMLElement | null) | undefined;
  /**
   * The drag passed the threshold. The owner plays its usual exit; one that
   * declines (a busy dialog) leaves the panel to settle back.
   */
  readonly onDismiss: () => void;
}

/** Travel before a touch is read as a drag or as something else. */
const SLOP_PX = 8;
const DISTANCE_FRACTION = 0.35;
const DISTANCE_MAX_PX = 160;
/** A flick: px per ms over the last moves. */
const FLICK_VELOCITY = 0.5;
const VELOCITY_WINDOW_MS = 80;

/** A control that turned the browser's own gestures off has its own: a layout box being moved or resized. */
function ownsGesture(target: Element, panel: HTMLElement): boolean {
  for (let node: Element | null = target; node && node !== panel; node = node.parentElement) {
    if (getComputedStyle(node).touchAction === 'none') return true;
  }
  return false;
}

/** True while anything between the touch and the panel can still scroll towards the drag. */
function scrollsFirst(target: Element, panel: HTMLElement, edge: DismissEdge): boolean {
  let node: Element | null = target;
  while (node) {
    if (node instanceof HTMLElement) {
      const vertical = edge === 'down';
      const room = vertical ? node.scrollHeight - node.clientHeight : node.scrollWidth - node.clientWidth;
      if (room > 1) {
        const style = getComputedStyle(node);
        const overflow = vertical ? style.overflowY : style.overflowX;
        if (overflow === 'auto' || overflow === 'scroll') {
          if (vertical ? node.scrollTop > 0 : node.scrollLeft < room - 1) return true;
        }
      }
    }
    if (node === panel) return false;
    node = node.parentElement;
  }
  return false;
}

/**
 * A panel that follows the finger towards the edge it came from and leaves
 * past a third of its size or on a flick, as system sheets do. It never takes
 * a scroll: the drag starts only where nothing under the finger can scroll
 * that way, and a touch that turns out to go elsewhere is left alone.
 */
export function useDragDismiss(ref: RefObject<HTMLElement | null>, { enabled, edge = 'down', panel, onDismiss }: DragDismissOptions): void {
  const dismiss = useEffectEvent(() => { onDismiss(); });
  const resolvePanel = useEffectEvent((root: HTMLElement) => (panel ? panel(root) : root));

  useEffect(() => {
    const root = ref.current;
    if (!enabled || !root) return undefined;

    let start: { id: number; x: number; y: number; panel: HTMLElement; target: Element } | null = null;
    let dragging = false;
    let offset = 0;
    let trail: { at: number; offset: number }[] = [];

    const pose = (value: number) => (edge === 'down' ? `translateY(${String(value)}px)` : `translateX(${String(-value)}px)`);

    const settle = (moved: HTMLElement, from: number) => {
      const eases = getComputedStyle(moved).transitionProperty.split(',').some((name) => ['transform', 'all'].includes(name.trim()));
      moved.style.removeProperty('transition');
      const animated = moved.style.transform !== '';
      moved.style.removeProperty('transform');
      // A surface eases back (or out) through its own transition; a panel
      // without one is eased here.
      if (!eases && animated && typeof moved.animate === 'function') {
        moved.animate([{ transform: pose(from) }, { transform: 'none' }], { duration: motionDurationMs('--dur-overlay', 160), easing: 'ease-out' });
      }
    };

    const finish = (leave: boolean) => {
      const moved = start?.panel;
      const wasDragging = dragging;
      const from = offset;
      start = null;
      dragging = false;
      offset = 0;
      trail = [];
      if (!moved || !wasDragging) return;
      if (leave) dismiss();
      // The owner's closing state commits first, so its exit runs on from
      // where the finger let go.
      requestAnimationFrame(() => { settle(moved, from); });
    };

    const onStart = (event: TouchEvent) => {
      const touch = event.touches[0];
      if (event.touches.length !== 1 || !touch) {
        finish(false);
        return;
      }
      const target = event.target;
      if (!(target instanceof Element)) return;
      const field = target.closest(TEXT_ENTRY);
      // A focused field keeps its caret and selection gestures.
      if (field && field === document.activeElement) return;
      const moved = resolvePanel(root);
      if (!moved?.contains(target) || ownsGesture(target, moved)) return;
      start = { id: touch.identifier, x: touch.clientX, y: touch.clientY, panel: moved, target };
    };

    const onMove = (event: TouchEvent) => {
      if (!start) return;
      const id = start.id;
      const touch = Array.from(event.touches).find((item) => item.identifier === id);
      if (!touch) return;
      const along = edge === 'down' ? touch.clientY - start.y : start.x - touch.clientX;
      const across = edge === 'down' ? touch.clientX - start.x : touch.clientY - start.y;
      if (!dragging) {
        if (Math.hypot(along, across) < SLOP_PX) return;
        if (along <= Math.abs(across) || !event.cancelable || scrollsFirst(start.target, start.panel, edge)) {
          start = null;
          return;
        }
        dragging = true;
        start.panel.style.transition = 'none';
      }
      event.preventDefault();
      offset = Math.max(0, along - SLOP_PX);
      start.panel.style.transform = pose(offset);
      const now = performance.now();
      trail = [...trail.filter((point) => now - point.at < VELOCITY_WINDOW_MS), { at: now, offset }];
    };

    const onEnd = () => {
      if (!start) return;
      const size = edge === 'down' ? start.panel.offsetHeight : start.panel.offsetWidth;
      const first = trail[0];
      const last = trail.at(-1);
      const velocity = first && last && last.at > first.at && performance.now() - last.at < VELOCITY_WINDOW_MS
        ? (last.offset - first.offset) / (last.at - first.at)
        : 0;
      finish(dragging && (offset > Math.min(DISTANCE_MAX_PX, size * DISTANCE_FRACTION) || velocity > FLICK_VELOCITY));
    };
    const onCancel = () => { finish(false); };

    root.addEventListener('touchstart', onStart, { passive: true });
    root.addEventListener('touchmove', onMove, { passive: false });
    root.addEventListener('touchend', onEnd);
    root.addEventListener('touchcancel', onCancel);
    return () => {
      finish(false);
      root.removeEventListener('touchstart', onStart);
      root.removeEventListener('touchmove', onMove);
      root.removeEventListener('touchend', onEnd);
      root.removeEventListener('touchcancel', onCancel);
    };
  }, [edge, enabled, ref]);
}
