import type { ReactNode } from 'react';
import { useRef, useState } from 'react';
import { useVerticalDragReorder } from '../../hooks/useVerticalDragReorder';
import { holdSubmissionUploads, useAtelierStore } from '../../store/atelier';
import type { QueuedRoll } from '../../store/atelier';
import { I } from '../icons/I';
import styles from './index.module.css';

function rollLabel(roll: QueuedRoll): string {
  if (roll.heldForRetry) return 'Not sent. ' + roll.text;
  return roll.text || 'Retry AI Fill prompt';
}

interface RollQueueListProps {
  rolls: readonly QueuedRoll[];
  /**
   * The live queue when `rolls` is a deferred render snapshot (Composer).
   * Clear snapshots it for Undo, and a reorder runs only while the rendered
   * rows match it, since the indexes come from the rendered order.
   */
  liveRolls?: readonly QueuedRoll[];
  onRemove: (id: string) => void;
  onRetry?: (id: string) => void;
  retryDisabled?: boolean;
  onReorder: (fromIdx: number, toIdx: number) => void;
  onClear: () => void;
  pinnedHeaderRow?: ReactNode;
  targetContextLine?: ReactNode;
  destinationFor?: (roll: QueuedRoll) => string;
  variant: 'inline' | 'panel';
  ariaLabel?: string;
}

export default function RollQueueList({
  rolls,
  liveRolls = rolls,
  onRemove,
  onRetry,
  retryDisabled,
  onReorder,
  onClear,
  pinnedHeaderRow,
  targetContextLine,
  destinationFor,
  variant,
  ariaLabel,
}: RollQueueListProps) {
  const addToast = useAtelierStore((state) => state.addToast);
  const restoreRollQueue = useAtelierStore((state) => state.restoreRollQueue);
  const queueRowRefs = useRef<Map<string, HTMLLIElement>>(new Map());
  const [moveMessage, setMoveMessage] = useState('');
  const queueIds = rolls.map((roll) => roll.id);
  const queueReorder = useVerticalDragReorder<string>({
    ids: queueIds,
    onReorder: (nextIds, movedId) => {
      if (liveRolls.length !== rolls.length || liveRolls.some((roll, index) => roll.id !== rolls[index]?.id)) return;
      const fromIdx = rolls.findIndex((roll) => roll.id === movedId);
      const toIdx = nextIds.indexOf(movedId);
      if (fromIdx < 0 || toIdx < 0 || fromIdx === toIdx) return;
      onReorder(fromIdx, toIdx);
    },
    getRowElement: (id) => queueRowRefs.current.get(id) ?? null,
    onAnnounce: setMoveMessage,
    thresholdPx: 4,
    dropIndicator: true,
    allowKeyboard: true,
  });
  const clear = () => {
    const snapshot = [...liveRolls];
    // Hold the snapshot's media before the queue lets go of it, until Undo
    // restores it or the toast leaves (its lifetime respects pause).
    const release = holdSubmissionUploads(snapshot.map((roll) => roll.submission));
    onClear();
    addToast('Queue cleared', 'soft', 5000, {
      label: 'Undo',
      onClick: () => {
        restoreRollQueue(snapshot);
        release();
      },
    }, release);
  };
  function describe(roll: QueuedRoll) {
    const destination = destinationFor?.(roll);
    return destination ? destination + ', ' + rollLabel(roll) : rollLabel(roll);
  }
  const statusText = `${rolls.length} roll${rolls.length === 1 ? '' : 's'} queued`;

  return (
    <section
      className={`${styles.block} ${variant === 'panel' ? styles.panel : styles.inline}`}
      role="region"
      aria-label={ariaLabel ?? `Roll queue, ${rolls.length} ${rolls.length === 1 ? 'roll' : 'rolls'}`}
    >
      <span className="srOnly" role="status" aria-live="polite">{statusText}</span>
      <span className="srOnly" aria-live="polite">{moveMessage}</span>
      <div className={styles.meta}>
        <span>Queue, {rolls.length}</span>
        <button
          type="button"
          className={styles.clear}
          data-tip="Clear queued rolls"
          onClick={clear}
        >
          Clear
        </button>
      </div>
      {targetContextLine ? <div className={styles.target}>{targetContextLine}</div> : null}
      {pinnedHeaderRow ? <div className={styles.pinned}>{pinnedHeaderRow}</div> : null}
      <ul className={styles.list} role="list">
        {rolls.map((roll, index) => (
          <li
            key={roll.id}
            className={styles.row}
            ref={(el) => { if (el) queueRowRefs.current.set(roll.id, el); else queueRowRefs.current.delete(roll.id); }}
            tabIndex={0}
            aria-roledescription="Draggable queued roll"
            aria-label={`Queued roll ${index + 1} of ${rolls.length}: ${describe(roll)}`}
            aria-keyshortcuts="Alt+ArrowUp Alt+ArrowDown"
            {...queueReorder.pointerHandlers(roll.id)}
            {...(queueReorder.keyboardHandlers(roll.id) ?? {})}
          >
            <span className={styles.drag} aria-hidden="true"><I.grip /></span>
            <span className={styles.prompt}>{describe(roll)}</span>
            {roll.heldForRetry && onRetry
              ? <button type="button" className={styles.clear} disabled={retryDisabled}
                  aria-label={'Try again, ' + roll.text.slice(0, 32)}
                  onPointerDown={event => { event.stopPropagation(); }}
                  onClick={() => { onRetry(roll.id); }}>Try again</button>
              : <span className={styles.seed}>Seed {roll.seed}</span>}
            <button
              type="button"
              className={styles.remove}
              aria-label={`Remove queued roll: ${rollLabel(roll).slice(0, 32)}`}
              data-tip="Remove from queue"
              // The surrounding drag handle captures its pointer on press.
              // A removal needs the release and click on the button itself.
              onPointerDown={event => { event.stopPropagation(); }}
              onClick={() => { onRemove(roll.id); }}
            >
              <I.close />
            </button>
          </li>
        ))}
        {queueReorder.dropIndicatorTop !== null ? (
          <li
            aria-hidden="true"
            className={styles.dropIndicator}
            style={{ transform: `translateY(${queueReorder.dropIndicatorTop}px)` }}
          />
        ) : null}
      </ul>
    </section>
  );
}
