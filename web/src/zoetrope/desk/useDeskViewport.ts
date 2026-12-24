import { useEffectEvent, useLayoutEffect, type RefObject } from 'react';

/** A phone can pan the layout viewport after a field has already been
 * focused. Follow the visible bottom without replacing the field, and
 * leave pinch zoom and hardware keyboards to the browser. */
export function useDeskViewport(
  root: RefObject<HTMLElement | null>, activeView: boolean, owner: 'lineup' | 'strip' | 'library' | 'search',
  fold?: () => void,
) {
  const foldForSearch = useEffectEvent(() => { fold?.(); });
  useLayoutEffect(() => {
    const field = root.current;
    const viewport = window.visualViewport;
    if (!field || !viewport || !activeView) return;
    const search = owner === 'search';
    const node = search ? document.documentElement : field;
    const attribute = search ? 'data-search-keyboard' : 'data-keyboard';
    // Line up already reserves space for the dock and portalled sheets via
    // useComposerViewportInsets. On the strip only the editing desk owns it.
    const sheet = owner === 'strip' ? document.documentElement : null;
    let active = false;
    let frame = 0;
    let settleUntil = 0;
    const reset = () => {
      if (!active) return;
      active = false;
      node.removeAttribute(attribute);
      node.style.removeProperty('--visible-bottom');
      node.style.removeProperty('--visible-height');
      sheet?.style.removeProperty('--keyboard-inset');
      sheet?.style.removeProperty('--keyboard-available-height');
    };
    const measure = () => {
      // A late keyboard pan can finish without a second viewport event.
      frame = performance.now() < settleUntil ? requestAnimationFrame(measure) : 0;
      const hidden = Math.max(document.documentElement.clientHeight, window.innerHeight) - viewport.height;
      if (viewport.scale !== 1) return;
      const tiny = owner !== 'library' && viewport.height < 212;
      if (!tiny && hidden < (active ? 56 : 96)) {
        reset();
        return;
      }
      // Changing fields does not necessarily resize the keyboard. Keep
      // the desk pinned for its own portalled settings and word menus.
      const focused = document.activeElement;
      const searching = focused instanceof HTMLInputElement && !!focused.closest('[data-zoetrope-bar]');
      if (search ? focused !== field : searching) {
        reset();
        if (owner === 'lineup' && searching) foldForSearch();
        return;
      }
      const kind = viewport.height < 240 ? 'short' : 'open';
      const opening = !active || node.getAttribute(attribute) !== kind;
      active = true;
      if (opening) node.setAttribute(attribute, kind);
      const bottom = String(viewport.offsetTop + viewport.height) + 'px';
      const height = String(viewport.height) + 'px';
      if (node.style.getPropertyValue('--visible-bottom') !== bottom) {
        node.style.setProperty('--visible-bottom', bottom);
        sheet?.style.setProperty('--keyboard-inset', 'max(0px, 100% - ' + bottom + ')');
      }
      if (node.style.getPropertyValue('--visible-height') !== height) {
        node.style.setProperty('--visible-height', height);
        sheet?.style.setProperty('--keyboard-available-height', 'calc(' + height + ' - env(safe-area-inset-top))');
      }
      if (opening && owner === 'library' && node.contains(document.activeElement)) {
        // Scroll the heading away on entry. Keep the header reachable by
        // scrolling back, and never take over subsequent user scrolling.
        node.scrollTop = node.scrollHeight;
        if (document.activeElement instanceof HTMLElement) {
          document.activeElement.scrollIntoView({ block: 'nearest', inline: 'nearest' });
        }
      }
    };
    const schedule = () => {
      settleUntil = performance.now() + 500;
      if (!frame) frame = requestAnimationFrame(measure);
    };
    schedule();
    document.addEventListener('focusin', schedule);
    document.addEventListener('focusout', schedule);
    viewport.addEventListener('resize', schedule);
    viewport.addEventListener('scroll', schedule);
    window.addEventListener('resize', schedule);
    return () => {
      cancelAnimationFrame(frame);
      document.removeEventListener('focusin', schedule);
      document.removeEventListener('focusout', schedule);
      viewport.removeEventListener('resize', schedule);
      viewport.removeEventListener('scroll', schedule);
      window.removeEventListener('resize', schedule);
      reset();
    };
  }, [root, activeView, owner]);
}
