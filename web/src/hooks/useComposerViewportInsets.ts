import { useEffect } from 'react';
import type { RefObject } from 'react';
import { isPhoneViewport, isTouchViewport } from './useIsPhone';

// A keyboard pan can finish several frames after the last viewport event.
const KEYBOARD_SETTLE_MS = 500;

function setPropertyIfChanged(element: HTMLElement, name: string, value: string): void {
  if (element.style.getPropertyValue(name) !== value) element.style.setProperty(name, value);
}

export function useComposerViewportInsets(wrapRef: RefObject<HTMLElement | null>): void {
  useEffect(() => {
    const wrapEl = wrapRef.current;
    if (!wrapEl) return;
    const vv = window.visualViewport;
    const root = document.documentElement;
    let frame = 0;
    let settleUntil = 0;
    let feedPress: number | null = null;
    // Include the keyboard pan so the fixed dock and the feed reserve
    // both use layout viewport coordinates, like getBoundingClientRect.
    const visualBottom = () => vv ? vv.height + vv.offsetTop : window.innerHeight;
    const updateReserve = () => {
      if (feedPress !== null) return;
      const fromBottom = Math.max(0, visualBottom() - wrapEl.getBoundingClientRect().top);
      setPropertyIfChanged(root, '--composer-top', `${fromBottom}px`);
    };
    const update = () => {
      if (vv) {
        setPropertyIfChanged(root, '--keyboard-available-height', `calc(${vv.height}px - env(safe-area-inset-top))`);
        // The dock and portalled sheets resolve 100% against their fixed
        // containing block. innerHeight can shrink ahead of that block.
        setPropertyIfChanged(root, '--keyboard-inset', `max(0px, 100% - ${visualBottom()}px)`);
      }
      updateReserve();
    };
    const tick = () => {
      update();
      frame = performance.now() < settleUntil ? window.requestAnimationFrame(tick) : 0;
    };
    const scheduleUpdate = () => {
      // A landscape phone can use the wide composer but still open a keyboard over a sheet.
      if (vv && (isPhoneViewport() || isTouchViewport())) settleUntil = performance.now() + KEYBOARD_SETTLE_MS;
      if (frame === 0) frame = window.requestAnimationFrame(tick);
    };
    // The desktop dock yields on pointerdown. Shrinking the feed's bottom
    // padding in the same press can scroll the button out from under the
    // pointer before release. Keep its space until hit testing is complete.
    const release = (event: PointerEvent | FocusEvent) => {
      if (feedPress === null || ('pointerId' in event && event.pointerId !== feedPress)) return;
      feedPress = null;
      scheduleUpdate();
    };
    const press = (event: PointerEvent) => {
      if (!event.isPrimary || event.button !== 0 || isPhoneViewport()) return;
      if (event.target instanceof Element && event.target.closest('[data-virtualized="canvas"] button, [data-feed-fallback] button')) {
        feedPress = event.pointerId;
      }
    };
    // Sheet inputs live in portals outside the composer. A focus change
    // can move the keyboard without any corresponding viewport event.
    const onFieldFocus = (event: FocusEvent) => {
      if (event.target instanceof HTMLInputElement || event.target instanceof HTMLTextAreaElement) scheduleUpdate();
    };
    update();
    // The height limit can resize the dock itself. Only measure it here.
    const ro = new ResizeObserver(updateReserve);
    ro.observe(wrapEl);
    window.addEventListener('pointerdown', press, true);
    window.addEventListener('pointerup', release, true);
    window.addEventListener('pointercancel', release, true);
    window.addEventListener('blur', release);
    window.addEventListener('resize', scheduleUpdate);
    window.addEventListener('scroll', scheduleUpdate);
    document.addEventListener('focusin', onFieldFocus, true);
    document.addEventListener('focusout', onFieldFocus, true);
    vv?.addEventListener('resize', scheduleUpdate);
    vv?.addEventListener('scroll', scheduleUpdate);
    return () => {
      if (frame !== 0) window.cancelAnimationFrame(frame);
      ro.disconnect();
      window.removeEventListener('pointerdown', press, true);
      window.removeEventListener('pointerup', release, true);
      window.removeEventListener('pointercancel', release, true);
      window.removeEventListener('blur', release);
      window.removeEventListener('resize', scheduleUpdate);
      window.removeEventListener('scroll', scheduleUpdate);
      document.removeEventListener('focusin', onFieldFocus, true);
      document.removeEventListener('focusout', onFieldFocus, true);
      vv?.removeEventListener('resize', scheduleUpdate);
      vv?.removeEventListener('scroll', scheduleUpdate);
      root.style.removeProperty('--keyboard-available-height');
      root.style.removeProperty('--keyboard-inset');
      root.style.removeProperty('--composer-top');
    };
  }, [wrapRef]);
}
