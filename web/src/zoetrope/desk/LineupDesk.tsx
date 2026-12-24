import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import type { Studio } from '../../app/useStudio';
import { useComposerViewportInsets } from '../../hooks/useComposerViewportInsets';
import { useAtelierStore } from '../../store/atelier';
import { Desk } from './Desk';
import styles from './Compose.module.css';

function focusFeed() {
  document.querySelector<HTMLElement>('[data-testid="canvas-scroller"]')?.focus({ preventScroll: true });
}

export function LineupDesk({ studio }: { studio: Studio }) {
  const bed = useRef<HTMLDivElement>(null);
  const [collapsed, setCollapsed] = useState(studio.isPhone);
  const expanded = useAtelierStore(state => state.composerExpanded);
  const open = useCallback(() => { setCollapsed(false); }, []);
  const focus = useRef(false);
  useComposerViewportInsets(bed);

  useLayoutEffect(() => {
    if (expanded) focus.current = true;
    if (collapsed || !focus.current) return;
    focus.current = false;
    bed.current?.querySelector('textarea')?.focus({ preventScroll: true });
  }, [expanded, collapsed]);

  // Keep the mounted field and its selection. The shared reserve holds the
  // row in place until pointerup, even at the bottom of a short feed.
  useEffect(() => {
    if (collapsed) return;
    const fold = (event: PointerEvent) => {
      if (!event.isPrimary || event.button !== 0 || !(event.target instanceof Element)) return;
      if (!event.target.closest('[data-feed-tile]')) return;
      const { draft, pickerOpen } = useAtelierStore.getState();
      if (pickerOpen || draft.prompt.trim() || draft.motionPrompt?.trim() || draft.i2vSourceUploadId || draft.refImages.length) return;
      setCollapsed(true);
    };
    document.addEventListener('pointerdown', fold, true);
    return () => { document.removeEventListener('pointerdown', fold, true); };
  }, [collapsed]);

  const toggle = () => {
    focus.current = collapsed;
    setCollapsed(!collapsed);
  };
  return <div ref={bed} className={styles.bed}>
    <Desk studio={studio} picture={undefined} first={false} moving={false} source="draft"
      intent={open} returnFocus={focusFeed} lineup={{ collapsed, toggle }}>{null}</Desk>
  </div>;
}
