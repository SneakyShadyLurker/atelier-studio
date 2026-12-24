import type { useBatchActions } from '../../hooks/useBatchActions';
import { Review } from '../Moss/Review';
import BatchOverflowMenu from '../BatchOverflowMenu';
import MovePopover from '../MovePopover';

interface Props {
  actions: ReturnType<typeof useBatchActions>;
  readOnlyActions: boolean;
}

export function BatchPanels({ actions, readOnlyActions }: Props) {
  const {
    batch, activeView, q, promptsEnabled, directActions, onBatchAction, batchModel,
    moveOpen, setMoveOpen, moveBtnRef, moveAnchorRef,
    reviewOpen, setReviewOpen, mossReview, ideogramReview,
    moreOpen, setMoreOpen, hasMoreItems, moreBtnRef, onOverflowSelect,
    promptTruncated, i2vAvailable,
  } = actions;
  return (
    <>
      {moreOpen && (
        <BatchOverflowMenu
          batch={batch}
          directActions={directActions}
          anchorRef={moreBtnRef}
          open={hasMoreItems}
          promptsEnabled={promptsEnabled}
          readOnlyActions={readOnlyActions}
          i2vAvailable={i2vAvailable}
          promptTruncated={promptTruncated}
          mossReview={mossReview}
          ideogramReview={ideogramReview}
          onSelect={onOverflowSelect}
          onClose={() => { setMoreOpen(false); }}
        />
      )}
      {reviewOpen && mossReview && !readOnlyActions && (
        <Review key={JSON.stringify(batch.tiles.map((tile) => tile.id))} batch={batch} trigger={moreBtnRef}
          ideogram={ideogramReview}
          requiresReference={batchModel?.requiresReferenceImages === true || !!batch.ideogram?.referenceMode}
          onClose={() => { setReviewOpen(false); }} onReroll={(selected) => { onBatchAction('reroll', selected); }} />
      )}
      {moveOpen && !readOnlyActions && (
        <MovePopover
          batch={batch}
          anchorRef={moveAnchorRef}
          returnFocusFallbackRef={moveBtnRef}
          open
          view={activeView}
          q={q}
          onClose={() => { setMoveOpen(false); }}
        />
      )}
    </>
  );
}
