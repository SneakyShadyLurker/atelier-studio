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
// Capture the live selection before React makes the old reader inert.
// Only the replacement reader may restore it, and only while following.
export function useEditorReturn(scope: string): EditorReturn {
  const saved = useRef<Caret | null>(null);
  useLayoutEffect(() => useAtelierStore.subscribe((state, previous) => {
    if (!state.followingSubmissions) {
      saved.current = null;
      return;
    }
    if (state.view === previous.view && state.q === previous.q) return;
    const field = document.activeElement;
    if (field instanceof HTMLTextAreaElement && field.closest('[data-desk]')) {
      saved.current = {
        scope: stripScope(state.view, state.q), start: field.selectionStart,
        end: field.selectionEnd, direction: field.selectionDirection,
      };
    } else saved.current = null;
  }), []);

  return useCallback((root, edit) => {
    const caret = saved.current;
    if (!root || caret?.scope !== scope) return;
    const field = root.querySelector('textarea');
    if (document.activeElement !== document.body && document.activeElement !== field) {
      saved.current = null;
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
