import { memo, type Ref } from 'react';
import { I } from '../icons/I';
import buttons from '../../styles/buttons.module.css';
import styles from './EnhanceControl.module.css';

export interface EnhanceUndo {
  /** The Composer holds a rewrite with a prompt of the person's behind it. */
  readonly available: boolean;
  readonly onUndo: () => void;
}

interface EnhanceControlProps {
  /** An Enhance press is still being rewritten. */
  working: boolean;
  /** The latest press put its rewrite in the Composer: announced once it is there. */
  landed?: boolean;
  /** The composer-level gate (empty prompt, refs, and offline when it generates). */
  disabled: boolean;
  /** The rewrite goes in the Composer instead of to the image model (Settings, Text models). */
  inComposer?: boolean;
  /** Undo at the button's side. Present and dimmed before there is anything to undo, so nothing moves when there is. */
  undo?: EnhanceUndo | undefined;
  needsTextModel?: boolean;
  /** Sparkle only, same accessible name (the phone collapsed bar). */
  iconOnly?: boolean;
  onEnhance: () => void;
  /** The Enhance button, which anchors the no-text-model note. */
  enhanceRef?: Ref<HTMLButtonElement> | undefined;
}

/**
 * Enhance, as set in Settings. By default every press rewrites the prompt as
 * it stands (tokens resolved with a fresh roll) and generates from the
 * rewrite; the prompt itself is never changed, and repeated presses are the
 * point, so the button never blocks on its own work. With `inComposer` the
 * rewrite replaces the prompt and Undo brings it back. Neither button is ever
 * natively disabled: a closed gate is `aria-disabled` with a click guard,
 * keeping focus.
 */
function EnhanceControl({
  working, landed = false, disabled, inComposer = false, undo, needsTextModel = false, iconOnly = false, onEnhance, enhanceRef,
}: EnhanceControlProps) {
  const enhance = (
    <button
      ref={enhanceRef}
      type="button"
      className={`${buttons.secondary} ${styles.enhance}`}
      aria-label={inComposer ? 'Enhance prompt' : 'Enhance and generate'}
      aria-disabled={disabled || undefined}
      aria-busy={working || undefined}
      data-icon-only={iconOnly ? '' : undefined}
      data-tip={needsTextModel ? 'Needs a text model' : inComposer ? 'Rewrite the prompt' : 'Rewrite and generate'}
      onClick={() => {
        if (disabled) return;
        onEnhance();
      }}
    >
      <span className={styles.glyph} aria-hidden="true">
        {working ? <span className={styles.spinner} /> : <I.sparkle aria-hidden="true" />}
      </span>
      {iconOnly ? null : <span className={styles.label}>Enhance</span>}
    </button>
  );
  return (
    <>
      <span className="srOnly" role="status" aria-live="polite" aria-atomic="true">
        {working ? 'Enhancing prompt…' : landed ? 'Prompt enhanced.' : ''}
      </span>
      {undo ? (
        <div className={styles.pair}>
          {enhance}
          <button
            type="button"
            className={`${buttons.secondary} ${styles.undo}`}
            aria-label="Undo Enhance"
            aria-disabled={!undo.available || undefined}
            data-tip="Bring back your prompt"
            onClick={() => { if (undo.available) undo.onUndo(); }}
          >
            <I.undo aria-hidden="true" />
          </button>
        </div>
      ) : enhance}
    </>
  );
}

export default memo(EnhanceControl);
