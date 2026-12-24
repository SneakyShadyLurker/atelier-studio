import type { Studio } from '../../app/useStudio';
import InFlightIndicator from '../../components/Composer/InFlightIndicator';
import type { ComposerController } from '../../hooks/useComposerController';
import type { Desk } from './useDesk';
import styles from './Compose.module.css';

export function Readouts({ studio, controls, desk }: { studio: Studio; controls: ComposerController; desk: Desk }) {
  const { refs, problem, model } = desk;
  const { models, modelById, modelsQuery, modelError, onRetryModels } = studio;
  const inventory = !models.length && !modelsQuery.isPending;
  const warning = refs.error ? 'Could not check the references.' : refs.pending ? 'Checking references…' : problem;
  const progress = controls.isI2VMode && controls.resolving > 0 && controls.i2vSourceUploadId
    ? 'Composing motion…' : null;
  const script = model?.promptFormat === 'h3-motion' && desk.draft.forkMotionScript;
  const motion = script ? (controls.isI2VMode ? desk.draft.motionPrompt : desk.shown.sentence.text) === script
    ? 'Sent as shown' : 'Formatted before sending' : null;
  const message = modelError ?? (inventory ? 'Models unavailable'
    : warning ?? progress ?? (motion && !controls.dangerTint && !controls.generateDisabled
      ? [controls.statusMessage, motion].filter(Boolean).join('. ') : controls.statusMessage));
  const danger = controls.dangerTint || !!modelError || !!warning;
  return <div className={styles.readouts}>
    <span id={controls.statusId} role="status" data-tone={danger ? 'danger' : controls.statusTone}
      data-danger={danger || undefined}>{modelsQuery.isPending && !models.length ? 'Loading models…' : message}</span>
    {(inventory || modelError) && <button type="button" aria-label="Retry loading models" onClick={onRetryModels}>Retry</button>}
    {refs.error && <button type="button" onClick={refs.retry}>Check again</button>}
    {model && <InFlightIndicator plain pool={model.pool} cap={model.concurrencyCapPerUser}
      modelById={modelById} preparing={controls.preparing} aiFillActive={controls.aiFillActive}
      labelById={controls.aiFillLabelById} />}
  </div>;
}
