import type { RefObject } from 'react';
import { useEffect, useEffectEvent } from 'react';

interface OutsidePointerOptions {
  event?: 'pointerdown' | 'mousedown' | 'click';
  enabled?: boolean;
}

/**
 * Shared outside-pointer dismissal for popovers and nested floating surfaces.
 * Include every surface that should count as inside for the current layer; for
 * stacked surfaces, parents should also include child portal refs so a child
 * interaction does not dismiss the parent.
 *
 * TOUCH RULE — a surface that renders its own full-screen backdrop (every
 * popover's phone/sheet form does) MUST pass `enabled: false` in that mode and
 * let the backdrop's CLICK dismiss it. This fires on `pointerdown`, which on a
 * tap precedes `click`: dismissing here unmounts the backdrop mid-tap, and the
 * click then lands on whatever is underneath. Chromium retargets that click to
 * the removed node's nearest surviving ancestor and it usually dies quietly;
 * WebKit dispatches it on the element now under the finger, so the tap bleeds
 * into the layer below — dismissing a parent sheet, collapsing the composer, or
 * opening a tile. The backdrop already covers every outside pixel, so nothing
 * is lost by turning this off wherever one exists.
 */
export function useOutsidePointer(
  refs: readonly RefObject<Element | null>[],
  onOutside: (event: Event) => void,
  options: OutsidePointerOptions = {},
): void {
  const eventName = options.event ?? 'pointerdown';
  const enabled = options.enabled ?? true;
  // The listener reads the latest callback and refs without re-binding on
  // every render that passes a fresh closure or array.
  const isOutside = useEffectEvent((event: Event) => {
    const target = event.target;
    return target instanceof Node && !refs.some((ref) => ref.current?.contains(target));
  });
  const onPointer = useEffectEvent((event: Event) => {
    if (isOutside(event)) onOutside(event);
  });

  useEffect(() => {
    if (!enabled) return;
    const controller = new AbortController();
    const { signal } = controller;
    if (eventName === 'click') {
      // Dragging a selection across an edge can send the click to a common
      // ancestor. Check both endpoints before a click can replace the panel.
      const capture = { signal, capture: true };
      let outside = false;
      document.addEventListener('pointerdown', event => { outside = isOutside(event); }, capture);
      document.addEventListener('pointerup', event => { outside = outside && isOutside(event); }, capture);
      document.addEventListener('pointercancel', () => { outside = false; }, capture);
      document.addEventListener('click', event => {
        if (outside || event.detail === 0) onPointer(event);
        outside = false;
      }, capture);
    } else {
      document.addEventListener(eventName, onPointer, { signal });
    }
    return () => { controller.abort(); };
  }, [enabled, eventName]);
}
