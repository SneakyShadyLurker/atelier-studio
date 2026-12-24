import { useLayoutEffect, useRef, type KeyboardEvent as ReactKeyboardEvent, type MouseEvent, type PointerEvent } from 'react';
import { useKeyboardScopeActive, useKeyboardScoped } from '../../hooks/useKeyboard';
import { tapTarget } from './plan';
import type { StripDriver } from './driver';
import { DRAFT } from './useStripItems';

interface Press {
  pointer: number;
  start: number;
  y: number;
  time: number;
  dragging: boolean;
  edge: boolean;
  activation: string | number | null;
  front: string;
}

interface Options {
  driver: StripDriver;
  enabled: boolean;
  manual: () => void;
  open: (id: string) => void;
  move: (id: string, beginMove?: () => void) => void;
  returnFocus: () => void;
}

function hit(target: EventTarget) {
  return target instanceof Element ? target.closest<HTMLElement>('[data-tile]') : null;
}

function onControl(target: EventTarget) {
  return target instanceof Element && target.closest('button, a, input, [data-actions-for]');
}

/** Keep pointer intent tied to the press even when an arrival changes the
 * slits before release. Controls inside the open frame own their gestures. */
export function useStripInput({ driver, enabled, manual, open, move, returnFocus }: Options) {
  const stage = useRef<HTMLDivElement>(null);
  const press = useRef<Press | null>(null);
  const draftTap = useRef(false);
  const dwell = useRef<number | null>(null);

  function cancelDwell() {
    if (dwell.current !== null) window.clearTimeout(dwell.current);
    dwell.current = null;
  }

  useLayoutEffect(() => {
    const node = stage.current;
    if (!node || !enabled) return;
    function wheel(event: WheelEvent) {
      if (event.ctrlKey || event.metaKey || event.defaultPrevented || press.current) return;
      const { deltaX, deltaY, deltaMode } = event;
      const delta = Math.abs(deltaX) > Math.abs(deltaY) ? deltaX : deltaY;
      if (!delta) return;
      event.preventDefault();
      cancelDwell();
      if (document.activeElement?.closest('[data-desk]')) returnFocus();
      manual();
      driver.wheel(delta * (deltaMode === 1 ? 40 : deltaMode === 2 ? innerWidth : 1), event.timeStamp);
    }
    node.addEventListener('wheel', wheel, { passive: false });
    return () => {
      node.removeEventListener('wheel', wheel);
      cancelDwell();
    };
  }, [enabled, driver, manual, returnFocus]);

  useLayoutEffect(() => {
    press.current = null;
    draftTap.current = false;
    if (!enabled) driver.release(performance.now(), true);
  }, [driver, enabled]);

  function onPointerDown(event: PointerEvent<HTMLDivElement>) {
    draftTap.current = false;
    if (!enabled || press.current || event.button !== 0) return;
    // A portal such as the text model note is a React child only.
    if (!(event.target instanceof Node) || !event.currentTarget.contains(event.target)) return;
    const touch = event.pointerType === 'touch';
    event.currentTarget.toggleAttribute('data-touch', touch);
    const control = onControl(event.target);
    if (control) {
      if (!touch || !control.closest('[data-actions-for]')) return;
      // On a hybrid device the first tap can land on a previously hovered
      // action. Give it to the same three touch areas as every other tap.
      if (event.isTrusted) event.currentTarget.setPointerCapture(event.pointerId);
    }
    // A viewer opened on pointerup must not receive the compatibility
    // mousedown and mouseup over its backdrop from that same touch.
    if (touch) event.preventDefault();
    cancelDwell();
    const box = driver.frontBox();
    if (!box) return;
    const x = event.clientX - event.currentTarget.getBoundingClientRect().left;
    press.current = {
      pointer: event.pointerId, start: event.clientX, y: event.clientY,
      edge: touch && (event.clientX < 24 || event.clientX > window.innerWidth - 24),
      time: event.timeStamp, dragging: false, front: box.tileId,
      activation: tapTarget(event.pointerType, x, box, hit(event.target)?.dataset.tile ?? null),
    };
    // A touch in motion stops the glide. It must not also open a viewer.
    if (!driver.atRest) {
      press.current.activation = null;
      driver.begin(event.clientX, event.timeStamp);
    }
  }

  // A mouse or hovering pen can be attached even when the primary input
  // cannot hover. Tie the additional affordance to actual pointer travel.
  function onPointerOver(event: PointerEvent<HTMLDivElement>) {
    if (!enabled || event.pointerType === 'touch' || event.buttons || !driver.atRest) return;
    const node = event.currentTarget;
    const bar = node.querySelector('[data-actions-for]');
    if (!bar || !(event.target instanceof Node) || !node.contains(event.target)) return;
    node.removeAttribute('data-touch');
    const over = bar.contains(event.target) || hit(event.target)?.hasAttribute('data-front') === true;
    bar.toggleAttribute('data-pointing', over);
    if (!over) bar.removeAttribute('data-dismissed');
  }

  function onPointerMove(event: PointerEvent<HTMLDivElement>) {
    if (!enabled) return;
    const down = press.current;
    if (down) {
      if (down.pointer !== event.pointerId) return;
      if (!down.dragging) {
        if (Math.abs(event.clientX - down.start) < 6) return;
        // An edge tap still steps. Edge swipes belong to the browser.
        if (down.edge) {
          press.current = null;
          driver.release(event.timeStamp, true);
          return;
        }
        if (event.isTrusted) event.currentTarget.setPointerCapture(event.pointerId);
        down.dragging = true;
        if (event.pointerType !== 'touch') returnFocus();
        manual();
        driver.begin(down.start, down.time);
      }
      driver.dragTo(event.clientX, event.timeStamp);
      return;
    }
    const sibling = hit(event.target);
    if (event.pointerType !== 'touch') event.currentTarget.removeAttribute('data-touch');
    const id = sibling?.dataset.tile;
    if (!id || !sibling.hasAttribute('data-open') || sibling.hasAttribute('data-front')
        || event.pointerType === 'touch' || event.buttons || !driver.atRest) {
      cancelDwell();
      return;
    }
    cancelDwell();
    dwell.current = window.setTimeout(() => {
      dwell.current = null;
      // A pointer parked over another picture must not dismiss a field
      // or unmount the controls that currently hold keyboard focus.
      if (document.querySelector('#atelier-composer textarea:focus, #atelier-composer input:focus, [aria-haspopup][aria-expanded="true"]')
          || document.activeElement?.matches('[data-actions-for] :focus-visible')
          || document.activeElement?.matches('[data-desk-batch] :focus-visible')) return;
      if (driver.atRest && sibling.isConnected && sibling.hasAttribute('data-open') && sibling.matches(':hover')) {
        move(id);
      }
    }, 120);
  }

  function finish(event: PointerEvent<HTMLDivElement>, cancelled: boolean) {
    const down = press.current;
    if (down?.pointer !== event.pointerId) return;
    press.current = null;
    driver.release(event.timeStamp, cancelled || !down.dragging);
    if (!enabled || cancelled || down.dragging || Math.abs(down.y - event.clientY) >= 6
        || Math.abs(down.start - event.clientX) >= 6) return;
    const target = down.activation;
    if (target === null || driver.position?.tileId !== down.front) return;
    // On a phone, expanding the draft covers this point with a dismiss
    // button. Wait for the tap's click so it cannot close its own editor.
    if (target === DRAFT && target === down.front && event.pointerType === 'touch') draftTap.current = true;
    else if (target === down.front) open(target);
    else {
      if (event.pointerType !== 'touch') returnFocus();
      if (typeof target === 'number') {
        manual();
        driver.step(target);
      } else {
        // The pressed slit can disappear before release. Mark the desk
        // as moving only once the destination has been found.
        move(target, manual);
      }
    }
  }

  // The target handles its own events synchronously. When a page has
  // just opened, let the first arrow find it without requiring a mouse.
  // Never borrow a key from a field, button, menu, dialog or selection.
  const background = (event: KeyboardEvent) => {
    if (event.target !== document.body && event.target !== document.getElementById('atelier-content')) return;
    if (event.defaultPrevented || event.isComposing || event.shiftKey || event.altKey || event.ctrlKey || event.metaKey) return;
    if (window.getSelection()?.isCollapsed === false || document.querySelector('[aria-modal="true"], [role="menu"], dialog[open]')) return;
    const target = stage.current?.querySelector<HTMLButtonElement>('[data-strip-target]');
    if (!target || target.closest('[inert]')) return;
    target.focus({ preventScroll: true });
    if (document.activeElement === target) onKeyDown(event);
  };
  useKeyboardScopeActive('strip', enabled);
  useKeyboardScoped('strip', 'ArrowLeft', background, enabled);
  useKeyboardScoped('strip', 'ArrowRight', background, enabled);
  useKeyboardScoped('strip', 'Home', background, enabled);
  useKeyboardScoped('strip', 'End', background, enabled);

  function onKeyDown(event: ReactKeyboardEvent<HTMLButtonElement> | KeyboardEvent) {
    if (!enabled || event.defaultPrevented || event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return;
    const key = event.key;
    if (key === 'ArrowDown') {
      const bar = stage.current?.querySelector('[data-actions-for]');
      const first = bar?.querySelector<HTMLButtonElement>('button:enabled');
      if (!bar || !first || !driver.atRest) return;
      event.preventDefault();
      event.stopPropagation();
      cancelDwell();
      stage.current?.removeAttribute('data-touch');
      bar.removeAttribute('data-dismissed');
      first.focus({ preventScroll: true });
      return;
    }
    if (key !== 'ArrowLeft' && key !== 'ArrowRight' && key !== 'Home' && key !== 'End') return;
    event.preventDefault();
    event.stopPropagation();
    cancelDwell();
    manual();
    if (key === 'ArrowLeft' || key === 'ArrowRight') driver.step(key === 'ArrowLeft' ? -1 : 1);
    else {
      const end = driver.edge(key);
      if (end) move(end);
    }
  }

  return {
    stage,
    gestures: {
      onPointerDown, onPointerOver, onPointerMove,
      onClickCapture: (event: MouseEvent<HTMLDivElement>) => {
        if (!draftTap.current) return;
        draftTap.current = false;
        if (!event.detail || !enabled) return;
        event.stopPropagation();
        open(DRAFT);
      },
      onPointerUp: (event: PointerEvent<HTMLDivElement>) => { finish(event, false); },
      onPointerCancel: (event: PointerEvent<HTMLDivElement>) => { finish(event, true); },
      onLostPointerCapture: (event: PointerEvent<HTMLDivElement>) => { finish(event, true); },
      onPointerLeave: (event: PointerEvent<HTMLDivElement>) => {
        cancelDwell();
        const bar = event.currentTarget.querySelector('[data-actions-for]');
        bar?.removeAttribute('data-pointing');
        bar?.removeAttribute('data-dismissed');
        if (!event.currentTarget.hasPointerCapture(event.pointerId)) finish(event, true);
      },
    },
    onKeyDown,
  };
}
