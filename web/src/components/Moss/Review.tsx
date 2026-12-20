import { useId, useState, type RefObject } from 'react';
import { type Batch, type DoneTile } from '@atelier/shared';
import { requestSseResult } from '../../api/sse';
import { useAbortableMutation } from '../../hooks/useAbortableMutation';
import { useCachedMedia } from '../../hooks/useCachedMedia';
import { useExitTransition } from '../../hooks/useExitTransition';
import { describeError } from '../../lib/errorCopy';
import { isRecord } from '../../lib/guards';
import buttons from '../../styles/buttons.module.css';
import dialog from '../../styles/dialog.module.css';
import { DialogShell } from '../DialogShell';
import styles from './moss.module.css';

const criteria = {
  manual: 'Manual',
  balanced: 'Balanced',
  photorealism: 'Photorealism',
  fidelity: 'Prompt fidelity',
  composition: 'Composition',
  identity: 'Identity',
  diptych: 'Diptych continuity',
} as const;

interface Rating {
  tileId: string;
  score: number;
  issues: string[];
  reason: string;
}

export function matchesBatch(response: unknown, ids: readonly string[]): response is { results: Rating[] } {
  const remaining = new Set(ids);
  if (!isRecord(response) || !Array.isArray(response.results) || response.results.length !== ids.length) return false;
  return response.results.every((entry: unknown) =>
    isRecord(entry) && typeof entry.tileId === 'string' && remaining.delete(entry.tileId)
    && typeof entry.score === 'number' && entry.score >= 0 && entry.score <= 100
    && typeof entry.reason === 'string'
    && Array.isArray(entry.issues) && entry.issues.every((issue: unknown) => typeof issue === 'string'));
}

function Candidate({ tile }: { tile: DoneTile }) {
  const thumb = useCachedMedia(tile.thumbUrl);
  return <img alt="" src={thumb.src ?? (thumb.status === 'error' || !tile.thumbUrl ? tile.url : undefined)} className={styles.image} />;
}

interface Props {
  batch: Batch;
  trigger: RefObject<HTMLButtonElement | null>;
  onClose: () => void;
  ideogram?: boolean;
  requiresReference: boolean;
  onReroll: (batch: Batch) => void;
}

export function Review({ ideogram, batch, trigger, onClose, requiresReference, onReroll }: Props) {
  const title = useId();
  const { closing, requestClose } = useExitTransition(onClose);
  const request = useAbortableMutation();
  const [mode, setMode] = useState('manual');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [ratings, setRatings] = useState<Rating[]>([]);
  const [selection, setSelection] = useState<string[]>([]);
  const tiles = batch.tiles.filter((tile): tile is DoneTile => tile.status === 'done');
  const ids = tiles.map((tile) => tile.id);
  const selected = tiles.filter((tile) => selection.includes(tile.id));
  const missingRefs = requiresReference && selected.some((tile) => !tile.refImageIds?.length);
  const mixedRefs = selected.some((tile) => JSON.stringify(tile.refImageIds) !== JSON.stringify(selected[0]?.refImageIds));
  const canRank = ids.length > 0 && ids.length <= 4 && batch.status === 'done';
  const review = async () => {
    const signal = request.supersede();
    setBusy(true);
    setError('');
    try {
      const result = await requestSseResult(ideogram ? '/ideogram/curate' : '/moss/curate', { batchId: batch.id, mode }, {
        signal,
        guard: (value): value is { results: Rating[] } => matchesBatch(value, ids),
        noBodyMessage: 'Missing image review stream.',
        invalidPayloadMessage: 'Invalid image review response.',
        errorFallback: 'image review failed.',
        streamEndedMessage: 'The image review ended without a result.',
      });
      if (!signal.aborted) setRatings(result.results.toSorted((a, b) => b.score - a.score));
    } catch (e) {
      if (!signal.aborted) setError(describeError(e, 'Review failed. You can still select images manually.'));
    } finally {
      if (!signal.aborted) setBusy(false);
    }
  };
  const cancel = () => { request.abort('closed'); requestClose(); };
  const ranked = ratings.length
    ? ratings.flatMap((rating) => tiles.filter((tile) => tile.id === rating.tileId))
    : tiles;
  const flagged = ratings.filter((r) => r.issues.length > 0);
  return (
    <DialogShell open labelledBy={title} onCancel={cancel} closing={closing} restoreFocus={() => () => trigger.current}>
      <div className={`${dialog.dialog} ${styles.panel}`}>
        <div className={dialog.handle} aria-hidden="true" />
        <h2 className={dialog.title} id={title}>Review {ideogram ? 'Ideogram' : 'MOSS'} images</h2>
        <details>
          <summary>Prompt and generation details</summary>
          <p className={styles.copy}>{batch.prompt}</p>
          {batch.ideogram?.conditioning && <>
            <strong>Model input {batch.ideogram.estimatedTokens ? '(about ' + String(batch.ideogram.estimatedTokens) + ' tokens)' : ''}</strong>
            <p className={styles.copy}>{batch.ideogram.conditioning}</p>
          </>}
          {batch.moss?.prose && batch.moss.prose !== batch.prompt && <><strong>Prepared prompt</strong><p className={styles.copy}>{batch.moss.prose}</p></>}
          {batch.moss?.conditioning && <><strong>Model input</strong><p className={styles.copy}>{batch.moss.conditioning}</p></>}
        </details>
        {batch.ideogram?.fallback && <p className={dialog.inlineNotice}>{batch.ideogram.fallback}</p>}
        {batch.moss?.fallback && <p className={dialog.inlineNotice}>{batch.moss.fallback}</p>}
        {canRank && (
          <>
            <label className={styles.label}>Review criteria
              <select className={styles.control} disabled={busy} value={mode} onChange={(e) => {
                setMode(e.target.value);
                setError('');
                setRatings([]);
              }}>
                {Object.entries(criteria).map(([id, label]) => <option key={id} value={id}>{label}</option>)}
              </select>
            </label>
            {mode !== 'manual' && (
              <div className={styles.row}>
                <p className={styles.note}>Review sends this prompt and all finished images to the configured vision model. The provider may be external. Scores are estimates.</p>
                <button className={buttons.secondary} type="button" disabled={busy || closing}
                  onClick={() => { void review(); }}>{busy ? 'Reviewing…' : 'Send for review'}</button>
              </div>
            )}
          </>
        )}
        {error && <p role="alert" className={dialog.inlineError}>{error}</p>}
        {flagged.length > 0 && <button className={buttons.secondary} type="button"
          onClick={() => { setSelection(flagged.map((r) => r.tileId)); }}>Select flagged images ({flagged.length})</button>}
        <div className={styles.grid}>
          {ranked.map((tile, position) => {
            const rating = ratings.find((r) => r.tileId === tile.id);
            return (
              <label className={styles.candidate} key={tile.id}>
                <Candidate tile={tile} />
                <span className={styles.row}>
                  <input type="checkbox" checked={selection.includes(tile.id)} onChange={(e) => {
                    setSelection(e.target.checked ? [...selection, tile.id] : selection.filter((id) => id !== tile.id));
                  }} />
                  Image {batch.tiles.indexOf(tile) + 1}
                  {rating && <strong>#{position + 1} ({rating.score}/100)</strong>}
                </span>
                {rating && <span>{rating.reason}</span>}
                {rating && rating.issues.length > 0 && <span className={styles.note}>{rating.issues.join(', ')}</span>}
              </label>
            );
          })}
        </div>
        {mixedRefs ? <p role="alert" className={dialog.inlineError}>These images use different references. Select images with the same references to try again.</p> : missingRefs
          ? <p role="alert" className={dialog.inlineError}>Original references are unavailable. Copy the prompt and attach replacement images in the composer.</p>
          : <p className={styles.note}>Select images to try again. A new batch uses the same prompt and settings with fresh seeds. All originals stay in history.</p>}
        <div className={dialog.actions}>
          <button type="button" className={buttons.secondary} onClick={cancel}>Close</button>
          <div className={dialog.actionsRight}>
            <button type="button" className={buttons.primary} disabled={busy || closing || !selected.length || missingRefs || mixedRefs}
              onClick={() => {
                cancel();
                onReroll({ ...batch, tiles: selected });
              }}>Generate {selected.length || ''} again</button>
          </div>
        </div>
      </div>
    </DialogShell>
  );
}
