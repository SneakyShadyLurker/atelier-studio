import { useMemo, type ReactNode, type RefObject } from 'react';
import { weightStyle } from '../optionWeight';
import type { ListChange } from '@atelier/shared';
import type { UnplacedListReason } from '@atelier/shared/list-draft';
import { I } from '../../icons/I';
import { segmentList, type ListBaseRow, type ListReview as Review, type ListRow } from '../listReview';
import { Mark, NoteRow, ReviewHead, ReviewHint, UnplacedList, useReviewController, WordRuns } from '../reviewParts';
import shared from '../TemplateReview/index.module.css';
import styles from './index.module.css';

/*
 * The review of a variable-list draft (spec list-draft-review R5): the options
 * as a sheet of rows, the base rows in order and then the added ones, each
 * proposed change marked in its row and followed by its note with its reason
 * and decision. The template review's chrome and marks; decisions only
 * repaint, so no row moves when a change flips. Model text reaches the DOM
 * only as React text nodes.
 */

const CAUSES: Record<UnplacedListReason, string> = {
  missing: 'The option it names is not in the list',
  ambiguous: 'The option it names appears more than once',
  overlap: 'Another change already covers that option',
  duplicate: 'Another option already has that value',
};

/** "weight 3", or nothing at the default weight of 1. */
function Weight({ weight }: { weight: number }) {
  return weight === 1 ? null : <span className={styles.weight}>{`weight ${String(weight)}`}</span>;
}

/** A reweight, "weight 1 to 5": the old weight struck, the new one marked, both repainting with the decision. */
function WeightChange({ from, to }: { from: number; to: number }) {
  return (
    <span className={styles.weight}>
      {'weight '}
      <span className={shared.del}>{String(from)}</span>
      {' to '}
      <span className={shared.ins}>{String(to)}</span>
    </span>
  );
}

function Line({ value, weight, odds }: { value: ReactNode; weight: ReactNode; odds: number }) {
  return (
    <div className={styles.line}>
      <span className={styles.value} style={weightStyle(odds)}>{value}</span>
      {weight}
    </div>
  );
}

function SameRow({ row }: { row: ListBaseRow }) {
  return (
    <div className={styles.row}>
      <Line odds={row.weight} value={row.value} weight={<Weight weight={row.weight} />} />
    </div>
  );
}

interface ListReviewProps {
  review: Review;
  onChange: (next: Review) => void;
  /** Writes the accepted changes; called only while at least one is accepted. */
  onApply: () => void;
  /** The editor: J, K, A, R and Cmd/Ctrl+Enter work while focus is inside it. */
  scopeRef: RefObject<HTMLElement | null>;
  /** False while a dialog is open over the editor: its keys are its own. */
  shortcutsEnabled: boolean;
}

export default function ListReview({ review, onChange, onApply, scopeRef, shortcutsEnabled }: ListReviewProps) {
  // Segmentation reads only the base and the changes, never the decisions.
  const segments = useMemo(
    () => segmentList({ base: review.base, changes: review.changes }),
    [review.base, review.changes],
  );
  const {
    rejected,
    total,
    acceptedCount,
    current,
    setCurrent,
    openFolds,
    announcement,
    sheetRef,
    acceptAllRef,
    rejectAllRef,
    reasonId,
    currentId,
    navigate,
    decide,
    decideAll,
    revealFold,
  } = useReviewController({ review, onChange, onApply, scopeRef, shortcutsEnabled });

  const changeRow = (line: ReactNode, change: ListChange) => {
    const accepted = !rejected.has(change.id);
    const index = review.changes.indexOf(change);
    return (
      <div
        key={`change-${String(change.id)}`}
        className={`${shared.change} ${styles.row}`}
        role="group"
        tabIndex={-1}
        aria-label={`Change ${String(change.id + 1)} of ${String(total)}`}
        aria-describedby={reasonId(change.id)}
        data-change-id={change.id}
        data-decision={accepted ? 'accepted' : 'rejected'}
        data-current={change.id === currentId ? 'true' : undefined}
      >
        {line}
        <NoteRow
          change={change}
          accepted={accepted}
          current={change.id === currentId}
          reasonId={reasonId(change.id)}
          onToggle={() => {
            setCurrent(index);
            decide(change.id, accepted ? 'rejected' : 'accepted');
          }}
        />
      </div>
    );
  };

  const renderRow = (row: ListRow) => {
    switch (row.kind) {
      case 'same':
        return <SameRow key={`same-${String(row.index)}`} row={row.row} />;
      case 'edit': {
        const accepted = !rejected.has(row.change.id);
        const weight = row.change.weight === row.row.weight
          ? <Weight weight={row.row.weight} />
          : <WeightChange from={row.row.weight} to={row.change.weight} />;
        const value = row.runs === null ? row.row.value : <WordRuns runs={row.runs} accepted={accepted} />;
        return changeRow(<Line odds={accepted ? row.change.weight : row.row.weight} value={value} weight={weight} />, row.change);
      }
      case 'remove': {
        const accepted = !rejected.has(row.change.id);
        return changeRow(<Line odds={row.row.weight} value={<Mark kind="del" accepted={accepted} text={row.row.value} />} weight={<Weight weight={row.row.weight} />} />, row.change);
      }
      case 'add': {
        const accepted = !rejected.has(row.change.id);
        return changeRow(<Line odds={row.change.weight} value={<Mark kind="ins" accepted={accepted} text={row.change.value} />} weight={<Weight weight={row.change.weight} />} />, row.change);
      }
    }
  };

  return (
    <div className={shared.review}>
      <ReviewHead
        summary={review.summary}
        total={total}
        acceptedCount={acceptedCount}
        current={current}
        onAcceptAll={() => { decideAll('accepted'); }}
        onRejectAll={() => { decideAll('rejected'); }}
        onPrevious={() => { navigate(current - 1); }}
        onNext={() => { navigate(current + 1); }}
        acceptAllRef={acceptAllRef}
        rejectAllRef={rejectAllRef}
      />

      <div ref={sheetRef} role="group" aria-label="Options, under review" className={`${shared.sheet} ${styles.sheet}`}>
        <div className={styles.rows}>
          {segments.map((segment) => {
            if (segment.kind !== 'fold') return renderRow(segment);
            return openFolds.has(segment.start) ? (
              <div key={`fold-${String(segment.start)}`} tabIndex={-1} data-fold-start={segment.start} className={`${shared.revealed} ${styles.revealed}`}>
                {segment.rows.map(renderRow)}
              </div>
            ) : (
              <button key={`fold-${String(segment.start)}`} type="button" className={shared.fold} onClick={() => { revealFold(segment.start); }}>
                <I.chevronRight />
                {`Show ${String(segment.rows.length)} unchanged options`}
              </button>
            );
          })}
        </div>
      </div>

      <UnplacedList count={review.unplaced.length}>
        {review.unplaced.map((item, index) => (
          <li key={index} className={shared.unplacedItem}>
            {item.why !== '' && <p className={shared.unplacedWhy}>{item.why}</p>}
            {/* What it proposed, in the sheet's marks: the option it names
                struck, and an edit's new value and weight beside it. */}
            <p className={styles.proposed}>
              {item.op === 'remove' || item.value !== null ? <span className={shared.del}>{item.find}</span> : item.find}
              {item.value !== null && <>{' '}<span className={shared.ins}>{item.value}</span></>}
              {item.weight !== null && <span className={styles.weight}>{`weight ${String(item.weight)}`}</span>}
            </p>
            <p className={shared.cause}>{CAUSES[item.reason]}</p>
          </li>
        ))}
      </UnplacedList>

      <ReviewHint />

      <div role="status" aria-live="polite" aria-atomic="true" className="srOnly">{announcement}</div>
    </div>
  );
}
