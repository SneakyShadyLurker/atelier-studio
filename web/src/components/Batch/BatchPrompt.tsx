import { memo, useEffect, useEffectEvent, useId, useLayoutEffect, useRef, useState, type CSSProperties, type ReactNode, type RefObject } from 'react';
import { createPortal } from 'react-dom';
import { useExitTransition } from '../../hooks/useExitTransition';
import { useOutsidePointer } from '../../hooks/useOutsidePointer';
import { behindModal } from '../../hooks/useTooltipDismiss';
import { runWhenReachable } from '../../lib/focus';
import { batchSuccessor, focusSuccessor } from '../../lib/focusSuccessor';
import { isImeComposing } from '../../lib/ime';
import styles from './index.module.css';

// One shared ResizeObserver for every mounted BatchPrompt instance so mounting
// or scrolling virtual rows never allocates dozens of observers and sidebar
// resize reads all prompt geometries in one layout pass before any state write.
const promptResizeListeners = new Map<Element, (truncated: boolean) => void>();
let sharedPromptResizeObserver: ResizeObserver | null = null;
let sharedPromptResizeObserverCtor: typeof ResizeObserver | null = null;

function isPromptTruncated(element: Element): boolean {
  return element.scrollWidth > element.clientWidth || element.scrollHeight > element.clientHeight;
}

function observePromptResize(element: Element, callback: (truncated: boolean) => void): () => void {
  if (typeof ResizeObserver === 'undefined') {
    const onWindowResize = () => { callback(isPromptTruncated(element)); };
    window.addEventListener('resize', onWindowResize);
    return () => { window.removeEventListener('resize', onWindowResize); };
  }
  if (sharedPromptResizeObserver === null || sharedPromptResizeObserverCtor !== ResizeObserver) {
    sharedPromptResizeObserver?.disconnect();
    sharedPromptResizeObserverCtor = ResizeObserver;
    sharedPromptResizeObserver = new ResizeObserver((entries) => {
      const targets = Array.isArray(entries)
        ? entries.map((entry) => entry.target)
        : Array.from(promptResizeListeners.keys());
      const results: [((truncated: boolean) => void), boolean][] = [];
      for (const target of targets) {
        const listener = promptResizeListeners.get(target);
        if (listener) results.push([listener, isPromptTruncated(target)]);
      }
      for (const [listener, truncated] of results) listener(truncated);
    });
    for (const existing of promptResizeListeners.keys()) {
      sharedPromptResizeObserver.observe(existing);
    }
  }
  const observer = sharedPromptResizeObserver;
  promptResizeListeners.set(element, callback);
  observer.observe(element);
  return () => {
    promptResizeListeners.delete(element);
    observer.unobserve(element);
  };
}

interface BatchPromptProps {
  prompt: string;
  /** A caption can be both short enough to fit and different from the source. */
  storedPrompt?: string;
  children?: ReactNode;
  className?: string;
  /**
   * The full-prompt card is open (the batch More menu's "Show full prompt").
   * An owner without that menu (the Archive tile) leaves it closed.
   */
  open?: boolean;
  /** The card asks to close: Escape, a press outside it, its prompt scrolled out of view. */
  onClose?: () => void;
  /** Whether the one-line prompt is cut off (only then does the menu offer the card). */
  onTruncatedChange?: (truncated: boolean) => void;
  /** Where focus returns when the card closes: the More button that opened it. */
  returnFocusRef?: RefObject<HTMLElement | null>;
}

// The batch header prompt truncates to one line (two on a phone). Nothing
// about the prompt itself opens the full text: no hover, focus or tap. The
// batch More menu offers "Show full prompt" while the prompt is truncated,
// which this leaf measures and reports up. Isolated into a memo'd leaf keyed
// on the (post-creation-immutable) prompt string so the card never
// re-renders on the SSE tile hot path that churns the parent BatchView's
// `batch` ref.
//
// The card is a non-modal dialog named "Full prompt", portalled to <body>,
// out of the feed's clip, and kept in the page's z-index layer under the
// global toast stack, so it can never cover an Undo. CSS anchors it to the
// prompt by this instance's own name, declared only while the card is shown
// (index.module.css .promptTip). It takes focus on open and closes on Escape,
// on a press outside it, when its prompt scrolls out of view and when the
// row unmounts. Closing returns focus to the More button, or along the feed's
// focus-successor chain when that is gone. Every close plays the overlay
// fade: the card composes surface.fade and stays mounted, closed for
// assistive tech, through useExitTransition's beat.
function BatchPromptImpl({ prompt, storedPrompt = prompt, children, className, open = false, onClose, onTruncatedChange, returnFocusRef }: BatchPromptProps) {
  const tipId = useId();
  // Per instance, so repeated headers cannot cross-bind.
  const anchor = { '--prompt-anchor': `--prompt-${tipId.replace(/[^\w-]/g, '')}` } as CSSProperties;
  const anchorRef = useRef<HTMLDivElement | null>(null);
  const textRef = useRef<HTMLSpanElement | null>(null);
  const cardRef = useRef<HTMLDivElement | null>(null);
  // The row's successor, recorded at open: the More button leaves with the
  // row, and so does this prompt.
  const successorRef = useRef<HTMLElement | null>(null);
  const [truncated, setTruncated] = useState(false);
  const visible = open && truncated;
  // Kept through the exit, so the card and its anchor stay put while it fades.
  const [shown, setShown] = useState(false);
  if (visible && !shown) setShown(true);
  const { closing, requestClose, cancelClose } = useExitTransition(() => { setShown(false); });
  useLayoutEffect(() => {
    if (visible) cancelClose();
    else if (shown) requestClose();
  }, [cancelClose, requestClose, shown, visible]);

  const lastReportedRef = useRef<boolean | null>(null);
  const reportTruncated = useEffectEvent((clipped: boolean) => {
    const next = clipped || storedPrompt !== prompt;
    if (lastReportedRef.current !== next) {
      lastReportedRef.current = next;
      setTruncated(next);
      onTruncatedChange?.(next);
    }
    // The prompt fits again (a resize, a rotation): the card has nothing to
    // show, so the owner closes it. Left open, it would come back by itself,
    // and take focus, the next time the prompt truncated.
    if (!next && open) onClose?.();
  });
  useLayoutEffect(() => {
    const text = textRef.current;
    if (!text) return;
    if (!text.children.length) {
      reportTruncated(isPromptTruncated(text));
      return observePromptResize(text, reportTruncated);
    }
    // Display type can paint below the last line box. Compare the lead
    // and continuation with their unclamped heights at this exact width.
    // The caption is already different from the source. It always needs
    // the full-prompt action, irrespective of how much space it occupies.
    if (storedPrompt !== prompt) {
      reportTruncated(true);
      return;
    }
    let active = true;
    let frame = 0;
    const slot = text.closest('[data-sentence]');
    const measure = () => {
      frame = 0;
      if (!active || !text.isConnected) return;
      const copy = text.cloneNode(true) as HTMLElement;
      copy.style.cssText = 'position:absolute;visibility:hidden;width:100%;height:auto';
      const blocks = (node: HTMLElement) => (node.querySelector('[data-words]') ?? node).children;
      for (const child of blocks(copy)) {
        if (child instanceof HTMLElement) {
          child.style.webkitLineClamp = 'unset';
          child.style.height = 'auto';
        }
      }
      text.after(copy);
      const lost = [...blocks(copy)].some((block, index) => {
        const original = blocks(text)[index];
        return original && block.clientHeight > original.clientHeight;
      });
      copy.remove();
      // A fixed desk can clip a whole block even when neither child
      // reaches its own line limit.
      reportTruncated(lost || (!!slot && text.clientHeight > slot.clientHeight));
    };
    // A picture change, its first resize observation and font readiness
    // can all arrive together. Measure the settled text once, after React
    // has finished inserting the picture actions and the desk.
    const schedule = () => {
      if (active && !frame) frame = requestAnimationFrame(measure);
    };
    const stop = observePromptResize(text, schedule);
    const stopSlot = slot && observePromptResize(slot, schedule);
    if (typeof ResizeObserver === 'undefined') schedule();
    // Reading fonts.ready here can force the very layout we are batching.
    document.fonts.addEventListener('loadingdone', schedule);
    return () => {
      active = false;
      document.fonts.removeEventListener('loadingdone', schedule);
      if (frame) cancelAnimationFrame(frame);
      stop();
      stopSlot?.();
    };
  }, [prompt, storedPrompt]);

  const requestCardClose = useEffectEvent(() => { onClose?.(); });

  // Focus moves into the card on open; the row's successor is recorded now,
  // while the row is still there to read.
  useEffect(() => {
    if (!visible) return undefined;
    const source = anchorRef.current;
    successorRef.current = source ? batchSuccessor(source) : null;
    const card = cardRef.current;
    // Read at close, not now: the More button can remount while the card is open.
    const readReturnTarget = () => returnFocusRef?.current ?? null;
    runWhenReachable(() => { card?.focus({ preventScroll: true }); }, card);
    return () => {
      // Hand focus on only when the card held it (an outside press already
      // moved it where the reader pressed) or it fell to <body>.
      const active = document.activeElement;
      if (active !== null && active !== document.body && !card?.contains(active)) return;
      const back = readReturnTarget();
      const successor = successorRef.current;
      queueMicrotask(() => {
        const current = document.activeElement;
        if (current !== null && current !== document.body && !card?.contains(current)) return;
        if (back?.isConnected) runWhenReachable(() => { back.focus({ preventScroll: true }); }, back);
        else focusSuccessor(successor);
      });
    };
  }, [returnFocusRef, visible]);

  // Escape closes the card wherever focus is: window capture, ahead of every
  // overlay and the global keyboard registry. A card whose prompt a modal
  // opened since has made unreachable leaves the key to it.
  useEffect(() => {
    if (!visible) return undefined;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== 'Escape' || event.defaultPrevented || isImeComposing(event)) return;
      const source = anchorRef.current;
      if (source && behindModal(source)) return;
      event.preventDefault();
      event.stopPropagation();
      requestCardClose();
    };
    window.addEventListener('keydown', onKeyDown, true);
    return () => { window.removeEventListener('keydown', onKeyDown, true); };
  }, [visible]);

  // A press anywhere outside the card closes it (light dismiss). The card has
  // no backdrop, so the shared hook's pointerdown is the right moment.
  useOutsidePointer([cardRef], () => { onClose?.(); }, { enabled: visible });

  // A prompt scrolled wholly out of its clip has its card hidden by CSS
  // (position-visibility: var(--anchor-visibility)), and a hidden card must
  // not keep owning focus and Escape: close it. Interaction liveness, not
  // placement: only whether the prompt intersects is read, and only while the
  // card is open.
  useEffect(() => {
    const source = anchorRef.current;
    if (!visible || !source || typeof IntersectionObserver === 'undefined') return undefined;
    let active = true;
    const observer = new IntersectionObserver((entries) => {
      if (!active) return;
      const latest = entries[entries.length - 1];
      if (!latest || latest.isIntersecting) return;
      requestCardClose();
    });
    observer.observe(source);
    return () => {
      active = false;
      observer.disconnect();
    };
  }, [visible]);

  return (
    <div
      ref={anchorRef}
      className={className ? `${styles.prompt} ${className}` : styles.prompt}
      style={shown ? anchor : undefined}
    >
      <span ref={textRef} className={styles.promptText}>{children ?? prompt}</span>
      {shown && createPortal(
        <div
          ref={cardRef}
          id={tipId}
          className={styles.promptTip}
          style={anchor}
          data-anchored="name"
          data-closing={closing ? 'true' : undefined}
          role="dialog"
          aria-modal="false"
          aria-label="Full prompt"
          aria-hidden={visible ? undefined : 'true'}
          inert={!visible || undefined}
          tabIndex={-1}
        >
          {storedPrompt}
        </div>,
        document.body,
      )}
    </div>
  );
}

export default memo(BatchPromptImpl);
