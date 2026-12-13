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
    // Include the keyboard pan so the fixed dock and the feed reserve
    // both use layout viewport coordinates, like getBoundingClientRect.
    const visualBottom = () => vv ? vv.height + vv.offsetTop : window.innerHeight;
    const updateReserve = () => {
      const fromBottom = Math.max(0, visualBottom() - wrapEl.getBoundingClientRect().top);
      setPropertyIfChanged(root, '--composer-top', `${fromBottom}px`);
    };
    const update = () => {
      if (vv) {
        setPropertyIfChanged(wrapEl, '--composer-visual-height', `${vv.height}px`);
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
    update();
    // The height limit can resize the dock itself. Only measure it here.
    const ro = new ResizeObserver(updateReserve);
    ro.observe(wrapEl);
    window.addEventListener('resize', scheduleUpdate);
    window.addEventListener('scroll', scheduleUpdate);
    wrapEl.addEventListener('focusin', scheduleUpdate);
    wrapEl.addEventListener('focusout', scheduleUpdate);
    vv?.addEventListener('resize', scheduleUpdate);
    vv?.addEventListener('scroll', scheduleUpdate);
    return () => {
      if (frame !== 0) window.cancelAnimationFrame(frame);
      ro.disconnect();
      window.removeEventListener('resize', scheduleUpdate);
      window.removeEventListener('scroll', scheduleUpdate);
      wrapEl.removeEventListener('focusin', scheduleUpdate);
      wrapEl.removeEventListener('focusout', scheduleUpdate);
      vv?.removeEventListener('resize', scheduleUpdate);
      vv?.removeEventListener('scroll', scheduleUpdate);
      wrapEl.style.removeProperty('--composer-visual-height');
      root.style.removeProperty('--keyboard-inset');
      root.style.removeProperty('--composer-top');
    };
  }, [wrapRef]);
}
