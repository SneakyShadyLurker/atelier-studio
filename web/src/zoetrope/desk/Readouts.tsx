import { useState } from 'react';
import type { Studio } from '../../app/useStudio';
import InFlightIndicator from '../../components/Composer/InFlightIndicator';
import type { ComposerController } from '../../hooks/useComposerController';
import { runWhenReachable } from '../../lib/focus';
import type { Desk } from './useDesk';
import styles from './Compose.module.css';

// A new request ID on an otherwise identical server error should not
// interrupt the reader every time the inventory refreshes.
function explanation(error: string | null) {
  return error?.replace(/ \(req: req_[^)]+\)$/, '');
}

// Keep Retry focused through refetches. When it leaves, follow the current
// layout only if the reader has not already moved to another control.
function retryRef(button: HTMLButtonElement | null) {
  if (!button) return;
  return () => {
    if (document.activeElement !== button) return;
    const root = button.closest<HTMLElement>('[data-desk]');
    if (!root) return;
    runWhenReachable(() => {
      if (document.activeElement !== document.body) return;
      const target = root.hasAttribute('data-collapsed') ? '[data-fold]' : 'textarea, [data-edit-sentence], [aria-label="Expand composer"]';
      root.querySelector<HTMLElement>(target)?.focus({ preventScroll: true });
    }, root);
  };
}

export function Readouts({ studio, controls, desk }: { studio: Studio; controls: ComposerController; desk: Desk }) {
  const { refs, problem, model } = desk;
  const { models, modelById, modelsQuery, modelError } = studio;
  const missing = models.length === 0;
  // An automatic refresh clears the query error while it fetches. Keep the
  // last alert in place until the poll settles or the reader asks to retry.
  const [retrying, setRetrying] = useState(false);
  const [lastError, setLastError] = useState(modelError);
  if (!retrying && !modelsQuery.isPending && explanation(lastError) !== explanation(modelError)) {
    setLastError(modelError);
  }
  const loading = missing && (retrying || (modelsQuery.isPending && !modelsQuery.isFetched));
  const busy = retrying || modelsQuery.isFetching;
  const unavailable = missing && !loading;
  const warning = refs.error ? 'Could not check the references.' : refs.pending ? 'Checking references…' : problem;
  const progress = controls.isI2VMode && controls.resolving > 0 && controls.i2vSourceUploadId
    ? 'Composing motion…' : null;
  const script = model?.promptFormat === 'h3-motion' && desk.draft.forkMotionScript;
  const motion = script ? (controls.isI2VMode ? desk.draft.motionPrompt : desk.shown.sentence.text) === script
    ? 'Sent as shown' : 'Formatted before sending' : null;
  const message = loading ? 'Loading models…' : unavailable ? lastError ?? 'Models unavailable'
    : warning ?? progress ?? (motion && !controls.dangerTint && !controls.generateDisabled
      ? [controls.statusMessage, motion].filter(Boolean).join('. ') : controls.statusMessage);
  const danger = missing ? unavailable : controls.dangerTint || !!warning;
  return <div className={styles.readouts} data-runs-out="" data-inventory={missing || undefined}>
    <span id={controls.statusId} role={unavailable ? 'alert' : 'status'} data-tone={loading ? 'info' : danger ? 'danger' : controls.statusTone}
      data-danger={danger || undefined}>{message}</span>
    {missing && (unavailable || modelsQuery.isFetched) && <button type="button" ref={retryRef} aria-label="Retry loading models"
      aria-disabled={busy || undefined} onClick={event => {
        event.currentTarget.focus({ preventScroll: true });
        if (busy) return;
        setLastError(null);
        setRetrying(true);
        void modelsQuery.refetch().finally(() => { setRetrying(false); });
      }}>Retry</button>}
    {refs.error && <button type="button" onClick={refs.retry}>Check again</button>}
    {model && <InFlightIndicator plain pool={model.pool} cap={model.concurrencyCapPerUser}
      modelById={modelById} preparing={controls.preparing} aiFillActive={controls.aiFillActive}
      labelById={controls.aiFillLabelById} />}
  </div>;
}
