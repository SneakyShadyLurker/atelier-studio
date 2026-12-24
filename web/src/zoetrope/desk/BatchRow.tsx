import { useLayoutEffect, useRef, useState } from 'react';
import type { Studio } from '../../app/useStudio';
import BatchPrompt from '../../components/Batch/BatchPrompt';
import { BatchPanels } from '../../components/Batch/BatchPanels';
import { RelativeTime } from '../../components/Batch/RelativeTime';
import { I } from '../../components/icons/I';
import { stopFollowing } from '../strip/useStripFollow';
import { useBatchControls } from '../../hooks/useBatchActions';
import { batchPromptLabel, queueLabel } from '../../lib/queueLabel';
import { sequenceChipLabel, storyChipLabel } from '../../lib/videoSequences';
import type { Picture } from '../strip/useStripItems';
import { DraftSentence, type SentenceEdit } from './Sentence';
import styles from './Desk.module.css';

interface Props {
  studio: Studio;
  picture: Picture;
  returnFocus: () => void;
  first: boolean;
  moving: boolean;
  editing: boolean;
  edit: SentenceEdit;
  draftPrompt: string | undefined;
}

export function BatchRow({ studio, picture, returnFocus, first, edit, moving, editing, draftPrompt }: Props) {
  const { batch } = picture;
  const { view, debouncedQ, promptsEnabled, modelById, handleBatchAction: act, collectionsQuery } = studio;
  const actions = useBatchControls({
    batch, activeView: view, q: debouncedQ, promptsEnabled, modelById, onBatchAction: act, directActions: true,
  }, studio.stripExtension);
  const {
    moveBtnRef, moveOpen, openMove, moreOpen, setMoreOpen, moreBtnRef, hasMoreItems, togglePin,
    promptTruncated, setPromptTruncated, promptOpen, setPromptOpen, batchModel,
  } = actions;
  // A panel owns this batch until dismissed, including a Review opened
  // from More. A later receipt must not unmount it or steal its focus.
  useLayoutEffect(() => {
    if (moveOpen || moreOpen || promptOpen) stopFollowing();
  }, [moveOpen, moreOpen, promptOpen]);
  const full = useRef<HTMLButtonElement>(null);
  const [fromFull, setFromFull] = useState(false);
  const pin = batch.pinned ? 'Unpin batch' : 'Pin batch';
  const collection = collectionsQuery.data?.items.find(item => item.id === batch.collectionId);
  const ready = batch.tiles.filter(item => item.status === 'done').length;
  const progress = batch.status === 'queued' ? queueLabel(batch.queueLengthAhead)
    : batch.status === 'running' ? String(ready) + ' of ' + String(batch.tiles.length) + ' ready' : null;
  const sequence = sequenceChipLabel(batch);
  const story = storyChipLabel(batch);
  return <>
    <div className={styles.controls} role="group" aria-label="Batch actions" inert={moving || undefined}
      onFocusCapture={stopFollowing} onPointerDownCapture={stopFollowing}>
      <button type="button" aria-label="Copy prompt" data-tip="Copy prompt" disabled={!batch.prompt} onClick={() => { act('copy', batch); }}>
        <I.copy /><span>Copy</span>
      </button>
      <button type="button" aria-label="Re-roll" data-tip="Re-roll" onClick={() => { act('reroll', batch); }}>
        <I.reroll /><span>Re-roll</span>
      </button>
      <button type="button" aria-label={pin} data-tip={pin} aria-pressed={batch.pinned} onClick={() => {
        if (view.kind === 'pinned' && batch.pinned) returnFocus();
        togglePin.mutate({ batchId: batch.id, pinned: !batch.pinned });
      }}><I.star /><span>{batch.pinned ? 'Unpin' : 'Pin'}</span></button>
      <button ref={moveBtnRef} type="button" aria-label="Move to collection" data-tip="Move to collection"
        aria-haspopup="dialog" aria-expanded={moveOpen} onClick={event => { openMove(event.currentTarget); }}>
        <I.folderPlus /><span>Move</span>
      </button>
      <button type="button" aria-label="Archive batch" data-tip="Archive batch" onClick={() => { returnFocus(); act('delete', batch); }}>
        <I.archive /><span>Archive</span>
      </button>
      <button ref={moreBtnRef} type="button" aria-label="More actions" data-tip="More actions" aria-haspopup="menu"
        disabled={!hasMoreItems} aria-expanded={moreOpen} onClick={event => {
          event.currentTarget.focus({ preventScroll: true });
          setFromFull(false);
          setMoreOpen(!moreOpen);
        }}><I.more /><span>More</span></button>
    </div>
    {!editing && <DraftSentence edit={edit} prompt={draftPrompt ?? batchPromptLabel(batch)}
      pictureCard={draftPrompt === undefined ? {
        open: promptOpen, onClose: () => { setPromptOpen(false); },
        onTruncatedChange: setPromptTruncated, returnFocusRef: fromFull ? full : moreBtnRef,
      } : undefined} />}
    <div className={styles.facts} inert={moving || undefined}>
      {draftPrompt !== undefined && batch.prompt && <BatchPrompt prompt={'Picture ' + String(picture.index + 1) + ' of ' + String(batch.tiles.length)}
        storedPrompt={batch.prompt} open={promptOpen} onClose={() => { setPromptOpen(false); }}
        onTruncatedChange={setPromptTruncated} returnFocusRef={fromFull ? full : moreBtnRef} />}
      {(draftPrompt === undefined || editing) && batch.prompt && promptTruncated && <button type="button" ref={full} onClick={() => {
        setFromFull(true);
        setPromptOpen(true);
      }}>Show full prompt</button>}
      <div>
        {progress && <span>{progress}</span>}
        <span>{batchModel?.name ?? batch.modelLabel}</span>
        <span>{batch.ratio}</span>
        <span><RelativeTime timestamp={batch.createdAt} /></span>
        {collection && <span>{collection.name}</span>}
        {batch.provenance && <span>Rolled from {batch.provenance.templateName ?? 'template'}, seed {batch.provenance.rollSeed}</span>}
        {sequence && <span>{sequence}</span>}
        {story && <span>{story}</span>}
        {first && <span>Start, {studio.batches.length} {studio.batches.length === 1 ? 'batch' : 'batches'}</span>}
      </div>
    </div>
    <BatchPanels actions={actions} readOnlyActions={false} />
  </>;
}
