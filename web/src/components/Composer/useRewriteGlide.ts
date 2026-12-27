import { useEffect, useLayoutEffect, useRef, type RefObject } from 'react';
import { motionDurationMs } from '../../lib/overlayDuration';
import { useAtelierStore } from '../../store/atelier';

/**
 * A rewrite, and the prompt its Undo puts back, arrive whole: the field glides
 * to the new text's height instead of cutting to it, and shows it from its
 * first line. Typing never glides. A field sized by its content has no height
 * CSS could transition, so the two heights are measured around the commit.
 */
export function useRewriteGlide(fieldRef: RefObject<HTMLTextAreaElement | null>): void {
  const enhanced = useAtelierStore((state) => state.draft.enhanced);
  const fromRef = useRef<number | null>(null);
  const glideRef = useRef<Animation | null>(null);

  // The store tells its listeners before React commits the new text.
  useEffect(() => useAtelierStore.subscribe(({ draft }, { draft: previous }) => {
    if (draft.enhanced !== previous.enhanced) fromRef.current = fieldRef.current?.offsetHeight ?? null;
  }), [fieldRef]);

  useLayoutEffect(() => {
    const field = fieldRef.current;
    const from = fromRef.current;
    fromRef.current = null;
    if (!field || from === null) return;
    glideRef.current?.cancel();
    field.scrollTop = 0;
    const to = field.offsetHeight;
    if (from === to) return;
    // The original's lower height limit applies at once and would cut the way down.
    const maxHeight = `${String(Math.max(from, to))}px`;
    glideRef.current = field.animate(
      [{ height: `${String(from)}px`, maxHeight }, { height: `${String(to)}px`, maxHeight }],
      { duration: motionDurationMs('--dur-sheet', 300), easing: 'cubic-bezier(.2, .8, .2, 1)' },
    );
  }, [enhanced, fieldRef]);
}
