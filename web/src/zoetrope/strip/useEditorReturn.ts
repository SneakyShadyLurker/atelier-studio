import { useCallback, useLayoutEffect, useRef } from 'react';
import { useAtelierStore } from '../../store/atelier';
import { stripScope } from './useStripItems';

interface Caret {
  scope: string;
  start: number;
  end: number;
  direction: HTMLTextAreaElement['selectionDirection'];
}

export type EditorReturn = (root: HTMLElement | null, edit: (active: boolean) => void) => void;

// A local press can clear a search and change scope after preparation.
// Capture the live selection or control before React makes the old reader inert.
// Only the replacement reader may restore it, and only while following.
export function useEditorReturn(scope: string): EditorReturn {
  const saved = useRef<Caret | { scope: string; control: string } | null>(null);
  useLayoutEffect(() => useAtelierStore.subscribe((state, previous) => {
    if (!state.followingSubmissions) {
      saved.current = null;
      return;
    }
    if (state.view === previous.view && state.q === previous.q) return;
    const field = document.activeElement;
    const destination = stripScope(state.view, state.q);
    if (!field?.closest('[data-desk]')) {
      saved.current = null;
    } else if (field instanceof HTMLTextAreaElement) {
      saved.current = {
        scope: destination, start: field.selectionStart,
        end: field.selectionEnd, direction: field.selectionDirection,
      };
    } else {
      const word = field.getAttribute('data-word');
      const control = word !== null && /^\d+$/.test(word) ? '[data-word="' + word + '"]'
        : field.matches('[data-enhance]') ? '[data-enhance]' : '[data-generate]';
      saved.current = { scope: destination, control };
    }
  }), []);

  return useCallback((root, edit) => {
    const caret = saved.current;
    if (!root || caret?.scope !== scope) return;
    const field = root.querySelector('textarea');
    if (document.activeElement !== document.body && document.activeElement !== field) {
      saved.current = null;
      return;
    }
    if ('control' in caret) {
      saved.current = null;
      root.querySelector<HTMLElement>(caret.control)?.focus({ preventScroll: true });
      if (document.activeElement === document.body) root.querySelector<HTMLElement>('[data-generate]')?.focus({ preventScroll: true });
      return;
    }
    if (!field) {
      edit(true);
      return;
    }
    saved.current = null;
    field.focus({ preventScroll: true });
    field.setSelectionRange(caret.start, caret.end, caret.direction);
  }, [scope]);
}
