import { useRef } from 'react';
import { useRootClickRescue } from '../../components/Composer/useRootClickRescue';
import type { ComposerController } from '../../hooks/useComposerController';
import { takePress, type DeskPress } from './deskSource';
import styles from './Compose.module.css';

export function GenerateButton({ changing, lineup, controls, disabled }: { changing: boolean; lineup: boolean; controls: ComposerController; disabled: boolean }) {
  // A new front can arrive while a finger is down. Keep the action of
  // the painted button for this pointer, never take the replacement's.
  const held = useRef<(DeskPress<() => void> & { tapped?: boolean }) | null>(null);
  const { generateBaseLabel, generateWorking, submit, showRollCount, totalToFire } = controls;
  // During a Line up transition, the browser can deliver a press to the
  // document root. Only Line up has this capture and a fixed draft.
  const button = useRef<HTMLButtonElement>(null);
  useRootClickRescue([{ ref: button, active: lineup && !disabled && controls.canSubmitNow, activate: submit }]);
  return <button ref={button} type="button" inert={changing || undefined} className={styles.generate} data-generate=""
    disabled={disabled} aria-disabled={controls.generateDisabled || undefined}
    aria-describedby={controls.generateDisabled ? controls.statusId : undefined}
    aria-busy={generateWorking || undefined}
    onPointerDown={event => {
      if (event.isPrimary && event.button === 0) held.current = { pointer: event.pointerId, value: submit };
    }}
    onPointerUp={event => {
      // WebKit can deliver a touch as a compatibility mouse click with
      // a different pointer id. Only pair it with a completed tap here.
      if (event.pointerType === 'touch' && held.current?.pointer === event.pointerId) held.current.tapped = true;
    }}
    onPointerCancel={() => { held.current = null; }}
    onClick={event => {
      const native = event.nativeEvent;
      const compatibility = held.current?.tapped && 'pointerType' in native && native.pointerType === 'mouse';
      const pointer = event.detail === 0 ? null
        : compatibility ? held.current?.pointer ?? null
        : 'pointerId' in native && typeof native.pointerId === 'number' ? native.pointerId : held.current?.pointer ?? null;
      const fire = takePress(held.current, pointer, submit);
      held.current = null;
      fire?.();
    }}>
    <span>{generateBaseLabel}</span>
    {showRollCount && <span className={styles.count}>{totalToFire} {totalToFire === 1 ? 'prompt' : 'prompts'}</span>}
  </button>;
}
