import { useRef } from 'react';
import { useRootClickRescue } from '../../components/Composer/useRootClickRescue';
import type { ComposerController } from '../../hooks/useComposerController';
import { useDeskPress } from './useDeskPress';
import styles from './Compose.module.css';

export function GenerateButton({ changing, lineup, controls, disabled }: { changing: boolean; lineup: boolean; controls: ComposerController; disabled: boolean }) {
  const { generateBaseLabel, generateWorking, submit, showRollCount, totalToFire } = controls;
  const press = useDeskPress(submit);
  // During a Line up transition, the browser can deliver a press to the
  // document root. Only Line up has this capture and a fixed draft.
  const button = useRef<HTMLButtonElement>(null);
  useRootClickRescue([{ ref: button, active: lineup && !disabled && controls.canSubmitNow, activate: submit }]);
  return <button ref={button} type="button" inert={changing || undefined} className={styles.generate} data-generate=""
    disabled={disabled} aria-disabled={controls.generateDisabled || undefined}
    aria-describedby={controls.generateDisabled ? controls.statusId : undefined}
    aria-busy={generateWorking || undefined}
    {...press}>
    <span>{generateBaseLabel}</span>
    {showRollCount && <span className={styles.count}>{totalToFire} {totalToFire === 1 ? 'prompt' : 'prompts'}</span>}
  </button>;
}
