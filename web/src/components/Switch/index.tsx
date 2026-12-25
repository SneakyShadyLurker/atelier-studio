import styles from '../../styles/switch.module.css';

interface SwitchProps {
  readonly checked: boolean;
  readonly ariaLabel: string;
  /** Its save is in flight: presses wait. Never `disabled`, which would drop
   *  keyboard focus from the switch just pressed to <body>. */
  readonly busy?: boolean | undefined;
  readonly tip?: string | undefined;
  readonly onChange: (next: boolean) => void;
}

/** Accessible toggle switch shared by the Settings sections. */
export function Switch({ checked, ariaLabel, busy = false, tip, onChange }: SwitchProps) {
  return (
    <button
      type="button"
      role="switch"
      className={styles.switch}
      aria-checked={checked}
      aria-label={ariaLabel}
      aria-disabled={busy || undefined}
      aria-busy={busy || undefined}
      data-tip={tip}
      onClick={() => { if (!busy) onChange(!checked); }}
    >
      <span className={styles.switchThumb} aria-hidden="true" />
    </button>
  );
}
