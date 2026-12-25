import type { ReactNode } from 'react';
import type { ChipValue } from '../../lib/textModelPick';
import { SettingsRow } from '../Settings/parts';
import styles from './index.module.css';

interface FeatureRowProps {
  readonly label: string;
  readonly description?: ReactNode;
  /** A line under the description (offline pick, own pick). */
  readonly note?: ReactNode;
  /** The model chip. */
  readonly model: ReactNode;
  /** The effort slot: a chip, the fixed-effort text, a hidden reserve or nothing. */
  readonly effort?: ReactNode;
  /** Under the controls (a writer's mode choice). */
  readonly below?: ReactNode;
}

/**
 * A settings row with two fixed slots (model chip, effort), so Shared setup
 * and Your picks read as two layers of one table: the chips align down the
 * column of every row. Each section passes its own options and eligibility.
 */
export function FeatureRow({ label, description, note, model, effort, below }: FeatureRowProps) {
  return (
    <SettingsRow label={label} description={description} note={note} controlsClassName={styles.featureControls} stack>
      <div className={styles.slot}>{model}</div>
      <div className={styles.slot}>{effort}</div>
      {below}
    </SettingsRow>
  );
}

/** A chip value: quiet when inherited or unset; the ↳ is decorative. */
export function ChipText({ value }: { readonly value: ChipValue }) {
  if (!value.quiet) return value.text;
  return (
    <span className={styles.unsetValue}>
      {value.inherited && <span aria-hidden="true">↳ </span>}
      {value.text}
    </span>
  );
}
