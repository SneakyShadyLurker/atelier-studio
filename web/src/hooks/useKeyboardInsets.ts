import { useEffect } from 'react';
import { TEXT_ENTRY } from '../lib/focus';
import { isIosWebKit } from '../lib/iosWebKit';
import { isPhoneViewport, isTouchViewport } from './useIsPhone';

// A keyboard pan can finish several frames after the last viewport event.
const KEYBOARD_SETTLE_MS = 500;

export function setPropertyIfChanged(element: HTMLElement, name: string, value: string): void {
  if (element.style.getPropertyValue(name) !== value) element.style.setProperty(name, value);
}

/**
 * The bottom of what the reader sees, in layout viewport coordinates like
 * getBoundingClientRect: it includes the keyboard's pan.
 */
export function visualBottom(): number {
  const vv = window.visualViewport;
  return vv ? vv.height + vv.offsetTop : window.innerHeight;
}

/** Phone surfaces that stand on the keyboard themselves: the Composer, sheets, dialogs and the drawer. */
const PHONE_LIFTED = '#atelier-composer, dialog, [data-mobile="true"], #atelier-sidebar';
/** The picker is a sheet in a short window of any width. */
const LIFTED = '[data-sheet="true"]';

/** On a tablet, or a phone on its side, a dialog is a card in the middle and needs the scroll. */
function onLiftedSurface(field: Element): boolean {
  return field.closest(LIFTED) !== null || (isPhoneViewport() && field.closest(PHONE_LIFTED) !== null);
}

/**
 * iOS scrolls the window to bring a focused field above the keyboard, though
 * the shell is exactly as tall as the window and never scrolls. Under a sheet
 * that has already made way this shifts the whole page, sheet included, and
 * uncovers a strip above the keys; and what it scrolled it does not always
 * scroll back. A field in the page itself keeps the help while it has focus.
 */
function undoWindowScroll(): void {
  if (window.scrollY === 0) return;
  const field = document.activeElement;
  const typing = field instanceof HTMLInputElement || field instanceof HTMLTextAreaElement;
  if (typing && !onLiftedSurface(field)) return;
  window.scrollTo(0, 0);
}

/** A touch that moved further, or stayed longer, was not a tap. */
const TAP_SLOP_PX = 10;
const TAP_MAX_MS = 500;

/**
 * Focuses a tapped field on a lifted surface before iOS does, without the
 * scroll: undone after the fact, that scroll still showed as a jolt. The tap
 * goes on to place the caret as usual.
 */
function focusWithoutScroll(): () => void {
  let start: { x: number; y: number; at: number } | null = null;
  const onStart = (event: TouchEvent) => {
    const touch = event.touches[0];
    start = event.touches.length === 1 && touch ? { x: touch.clientX, y: touch.clientY, at: performance.now() } : null;
  };
  const onEnd = (event: TouchEvent) => {
    const touch = event.changedTouches[0];
    const began = start;
    start = null;
    if (!began || !touch || performance.now() - began.at > TAP_MAX_MS) return;
    if (Math.hypot(touch.clientX - began.x, touch.clientY - began.y) > TAP_SLOP_PX) return;
    const field = event.target instanceof Element ? event.target.closest<HTMLElement>(TEXT_ENTRY) : null;
    if (!field || field === document.activeElement || field.matches('select, :disabled') || !onLiftedSurface(field)) return;
    field.focus({ preventScroll: true });
  };
  document.addEventListener('touchstart', onStart, { capture: true, passive: true });
  document.addEventListener('touchend', onEnd, { capture: true, passive: true });
  return () => {
    document.removeEventListener('touchstart', onStart, { capture: true });
    document.removeEventListener('touchend', onEnd, { capture: true });
  };
}

/**
 * iPhone zooms into a focused field whose text is under 16px and stays zoomed
 * when it is left. The wide layout, which a phone on its side has, sets fields
 * smaller than that. The limit stands only while a field has focus, so a pinch
 * is free at any other time.
 */
function holdZoomWhileTyping(): () => void {
  const viewport = document.querySelector<HTMLMetaElement>('meta[name="viewport"]');
  if (!viewport || !isIosWebKit()) return () => undefined;
  const free = viewport.content;
  const onFocus = (event: FocusEvent) => {
    if (event.target instanceof Element && event.target.matches(TEXT_ENTRY)) viewport.content = `${free}, maximum-scale=1`;
  };
  const onBlur = () => { viewport.content = free; };
  document.addEventListener('focusin', onFocus, true);
  document.addEventListener('focusout', onBlur, true);
  return () => {
    onBlur();
    document.removeEventListener('focusin', onFocus, true);
    document.removeEventListener('focusout', onBlur, true);
  };
}

/** Publishes the keyboard's footprint on the root for every sheet and dialog. */
export function writeKeyboardInsets(): void {
  const vv = window.visualViewport;
  if (!vv) return;
  undoWindowScroll();
  const root = document.documentElement;
  setPropertyIfChanged(root, '--keyboard-available-height', `calc(${vv.height}px - env(safe-area-inset-top))`);
  // Against the root's own height, the block every fixed sheet stands in:
  // innerHeight can shrink ahead of it.
  setPropertyIfChanged(root, '--keyboard-inset', `${Math.max(0, root.clientHeight - visualBottom())}px`);
}

export interface ViewportFollower {
  /** Run the update on the coming frames, as after a viewport event. */
  readonly schedule: () => void;
  readonly stop: () => void;
}

/** Calls `update` each frame while the visual viewport may still be moving. */
export function followViewport(update: () => void): ViewportFollower {
  const vv = window.visualViewport;
  let frame = 0;
  let settleUntil = 0;
  const tick = () => {
    update();
    frame = performance.now() < settleUntil ? window.requestAnimationFrame(tick) : 0;
  };
  const schedule = () => {
    // A landscape phone can use the wide layout but still open a keyboard over a sheet.
    if (vv && (isPhoneViewport() || isTouchViewport())) settleUntil = performance.now() + KEYBOARD_SETTLE_MS;
    if (frame === 0) frame = window.requestAnimationFrame(tick);
  };
  // A focus change can move the keyboard without any viewport event.
  const onFieldFocus = (event: FocusEvent) => {
    if (event.target instanceof HTMLInputElement || event.target instanceof HTMLTextAreaElement) schedule();
  };
  window.addEventListener('resize', schedule);
  window.addEventListener('scroll', schedule);
  document.addEventListener('focusin', onFieldFocus, true);
  document.addEventListener('focusout', onFieldFocus, true);
  vv?.addEventListener('resize', schedule);
  vv?.addEventListener('scroll', schedule);
  return {
    schedule,
    stop: () => {
      if (frame !== 0) window.cancelAnimationFrame(frame);
      window.removeEventListener('resize', schedule);
      window.removeEventListener('scroll', schedule);
      document.removeEventListener('focusin', onFieldFocus, true);
      document.removeEventListener('focusout', onFieldFocus, true);
      vv?.removeEventListener('resize', schedule);
      vv?.removeEventListener('scroll', schedule);
    },
  };
}

/**
 * Mounted once by the app shell, not by the Composer: Settings and the Prompt
 * Library have no Composer, and their dialogs opened behind the keyboard.
 */
export function useKeyboardInsets(): void {
  useEffect(() => {
    writeKeyboardInsets();
    const follower = followViewport(writeKeyboardInsets);
    const releaseFocus = focusWithoutScroll();
    const releaseZoom = holdZoomWhileTyping();
    return () => {
      follower.stop();
      releaseFocus();
      releaseZoom();
      document.documentElement.style.removeProperty('--keyboard-available-height');
      document.documentElement.style.removeProperty('--keyboard-inset');
    };
  }, []);
}
