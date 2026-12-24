import { useLayoutEffect, type RefObject } from 'react';
import { useAtelierStore } from '../../store/atelier';

/** The toast is after the whole desk in Tab order. A keyboard archive puts
 * focus on the next picture. Keep Undo available while the reader tabs to
 * it, until another action, a new archive or leaving this reader. */
export function useArchiveUndoReach(target: RefObject<HTMLButtonElement | null>, enabled: boolean) {
  const toast = useAtelierStore(state => state.toasts.findLast(item => item.action?.archiveUndo));
  useLayoutEffect(() => {
    if (!enabled || !toast || toast.leaving || !target.current?.matches(':focus-visible')) return;
    const { pauseToast, resumeToast } = useAtelierStore.getState();
    pauseToast(toast.id, 'strip');
    const release = () => { resumeToast(toast.id, 'strip'); };
    const key = (event: KeyboardEvent) => {
      // A modifier alone does not choose another action. In particular,
      // Option+Tab includes buttons in WebKit keyboard navigation.
      if (event.key !== 'Tab' && event.key !== 'Shift' && event.key !== 'Alt') release();
    };
    document.addEventListener('pointerdown', release, true);
    document.addEventListener('keydown', key, true);
    return () => {
      document.removeEventListener('pointerdown', release, true);
      document.removeEventListener('keydown', key, true);
      release();
    };
  }, [enabled, target, toast]);
}
