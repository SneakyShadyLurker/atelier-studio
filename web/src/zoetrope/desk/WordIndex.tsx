import { useEffect, useRef, type RefObject } from 'react';
import { createPortal } from 'react-dom';
import { useFocusTrap } from '../../hooks/useFocusTrap';
import { useModalToastHost } from '../../hooks/useModalChrome';
import { useAnchoredPopover } from '../../hooks/useNativeAnchor';
import { useNestedDialogEscape } from '../../hooks/useNestedDialogEscape';
import { useOutsidePointer } from '../../hooks/useOutsidePointer';
import { useRovingTabIndex } from '../../hooks/useRovingTabIndex';
import { runWhenReachable } from '../../lib/focus';
import type { WordPart } from '../../lib/sentence';
import styles from './Word.module.css';

export interface WordCursor {
  index: number;
  query: string;
}

interface Props {
  anchor: RefObject<HTMLElement | null>;
  words: readonly WordPart[];
  label: string;
  cursor: WordCursor;
  filter: (query: string) => void;
  select: (word: WordPart) => void;
  close: () => void;
}

// Only one panel owns focus at a time. Return to this occurrence, including
// when several words have the same list, value or both.
export function WordIndex({ anchor, words, label, cursor, filter, select, close }: Props) {
  const panel = useRef<HTMLDivElement>(null);
  const input = useRef<HTMLInputElement>(null);
  const needle = cursor.query.trim().toLowerCase();
  const matches = words.filter(word => (word.list.name + ' ' + word.text).toLowerCase().includes(needle));
  const position = matches.findIndex(word => word.address.index === cursor.index);
  const { setRowRef, onKeyDown, focusAt } = useRovingTabIndex<HTMLButtonElement>(matches.length, Math.max(0, position));
  const bindHost = useModalToastHost({ active: true, toastHostRef: panel });
  useFocusTrap(panel, { active: true, returnFocusTo: anchor });
  useOutsidePointer([panel, anchor], close, { enabled: true });
  useNestedDialogEscape(true, close);
  const popover = useAnchoredPopover(panel, anchor, { active: true, onNativeClose: close });
  useEffect(() => {
    const row = panel.current?.querySelector<HTMLElement>('[data-current-word]') ?? input.current;
    runWhenReachable(() => { row?.focus(); }, row);
  }, []);
  return createPortal(
    <div ref={bindHost} role="dialog" aria-modal="true" aria-label={label} data-axis-menu="" {...popover}
      className={styles.index} onKeyDown={event => {
        if (event.nativeEvent.isComposing) return;
        const arrow = event.key === 'ArrowDown' || event.key === 'ArrowUp';
        if (arrow && event.target === input.current) {
          event.preventDefault();
          focusAt(event.key === 'ArrowDown' ? 0 : matches.length - 1);
        } else onKeyDown(event);
        if (arrow) event.stopPropagation();
      }}>
      <div className={styles.tools}>
        <strong>{label}</strong>
        <button type="button" onClick={close}>Done</button>
      </div>
      <input ref={input} aria-label="Filter words" placeholder="Filter words" value={cursor.query}
        onChange={event => { filter(event.target.value); }} />
      <ul>
        {matches.map((word, i) => <li key={word.address.index}>
          <button type="button" ref={setRowRef(i)} data-current-word={position === i || undefined}
            onClick={() => { select(word); }}>
            <span>{word.text}</span>
            <span>{word.list.name}{word.locked ? ' · Locked' : ''}</span>
          </button>
        </li>)}
      </ul>
      {!matches.length && <span role="status">No matching words</span>}
    </div>, document.body);
}
