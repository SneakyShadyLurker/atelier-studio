import { useRef } from 'react';
import { useRootClickRescue } from '../../components/Composer/useRootClickRescue';
import type { ComposerController } from '../../hooks/useComposerController';
import { useDeskPress } from './useDeskPress';
import styles from './Compose.module.css';

export function GenerateButton({ changing, lineup, controls, disabled }: { changing: boolean; lineup: boolean; controls: ComposerController; disabled: boolean }) {
  const { generateBaseLabel, generateWorking, submit, showRollCount, totalToFire, visibleCount } = controls;
  const press = useDeskPress(submit);
  // During a Line up transition, the browser can deliver a press to the
  // document root. Only Line up has this capture and a fixed draft.
  const button = useRef<HTMLButtonElement>(null);
  useRootClickRescue([{ ref: button, active: lineup && !disabled && controls.canSubmitNow, activate: submit }]);
  const prompts = String(totalToFire) + (totalToFire === 1 ? ' prompt' : ' prompts');
  return <button ref={button} type="button" inert={changing || undefined} className={styles.generate} data-generate="" data-unlit=""
    disabled={disabled} aria-disabled={controls.generateDisabled || undefined}
    aria-describedby={controls.generateDisabled ? controls.statusId : undefined}
    aria-busy={generateWorking || undefined}
    // The settings line already says the number of images to a screen reader.
    aria-label={showRollCount ? generateBaseLabel + ' ' + prompts : generateBaseLabel}
    onPointerMove={event => {
      if (event.pointerType === 'touch') return;
      const box = event.currentTarget.getBoundingClientRect();
      event.currentTarget.style.setProperty('--gx', String(event.clientX - box.left) + 'px');
      event.currentTarget.style.setProperty('--gy', String(event.clientY - box.top) + 'px');
    }}
    onMouseDown={event => {
      // Keep the text selection and keyboard through a press. Keyboard
      // navigation still reaches the button in the normal tab order.
      if (event.currentTarget.closest('[data-keyboard]')?.querySelector('textarea:focus')) event.preventDefault();
    }}
    {...press}>
    <span>{generateBaseLabel}</span>
    {showRollCount
      ? <span className={styles.count} data-prompts="">{totalToFire}<span> {totalToFire === 1 ? 'prompt' : 'prompts'}</span></span>
      : generateBaseLabel === 'Generate' && <span className={styles.count}>{visibleCount} {visibleCount === 1 ? 'image' : 'images'}</span>}
  </button>;
}
