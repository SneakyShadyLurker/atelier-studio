import { useId, type ReactNode } from 'react';
import styles from './parts.module.css';

// Presentation shared by every Settings section, so image models, text models
// and appearance read as one table: a sheet, groups in it, rows in those.

interface SettingsPanelProps {
  readonly label: string;
  /** What is wrong or still loading. A label is never explained under itself. */
  readonly note?: ReactNode;
  /** A control for the panel as a whole, across from its label. */
  readonly action?: ReactNode;
  readonly children?: ReactNode;
}

/** A `--bg-elev` sheet: a sentence-case label head, then the rows. */
export function SettingsPanel({ label, note, action, children }: SettingsPanelProps) {
  const headingId = useId();
  return (
    <section className={styles.panel} aria-labelledby={headingId}>
      <div className={styles.head} data-alone={children === undefined ? 'true' : undefined}>
        <div className={styles.headText}>
          <h3 id={headingId} className={styles.panelLabel}>{label}</h3>
          {note !== undefined && <p className={styles.panelNote}>{note}</p>}
        </div>
        {action !== undefined && <div className={styles.controls}>{action}</div>}
      </div>
      {children !== undefined && <div className={styles.panelBody}>{children}</div>}
    </section>
  );
}

interface SettingsGroupProps {
  readonly label: string;
  readonly children: ReactNode;
}

/** Group name inside a panel body: a sentence-case label with space above, no hairline. */
export function SettingsGroup({ label, children }: SettingsGroupProps) {
  const labelId = useId();
  return (
    <div className={styles.group} role="group" aria-labelledby={labelId}>
      <h4 id={labelId} className={styles.groupLabel}>{label}</h4>
      {children}
    </div>
  );
}

interface SettingsRowProps {
  readonly label: string;
  /** A consequence the control does not show; most rows have none. */
  readonly description?: ReactNode;
  /** A line under the description (offline pick, own pick). */
  readonly note?: ReactNode;
  /** The control column, right of the label. */
  readonly children: ReactNode;
  /** Replaces the control column's own layout (the text-model rows' two slots). */
  readonly controlsClassName?: string | undefined;
  /** Stacks the controls under the label in a narrow column. */
  readonly stack?: boolean;
}

/** One setting: label, description and note on the left, its control on the right. */
export function SettingsRow({ label, description, note, children, controlsClassName, stack = false }: SettingsRowProps) {
  return (
    <div className={styles.row} data-stack={stack ? 'true' : undefined}>
      <div className={styles.main}>
        <p className={styles.label}>{label}</p>
        {description !== undefined && <p className={styles.description}>{description}</p>}
        {note}
      </div>
      <div className={controlsClassName ?? styles.controls}>{children}</div>
    </div>
  );
}
