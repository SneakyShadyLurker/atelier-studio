import styles from '../../styles/switch.module.css';

interface SwitchProps {
  readonly checked: boolean;
  readonly ariaLabel: string;
  readonly disabled?: boolean | undefined;
  readonly tip?: string | undefined;
  readonly onChange: (next: boolean) => void;
}

/** Accessible toggle switch shared across Text models and Prompt Library settings. */
export function Switch({ checked, ariaLabel, disabled = false, tip, onChange }: SwitchProps) {
  return (
    <button
      type="button"
      role="switch"
      className={styles.switch}
      aria-checked={checked}
      aria-label={ariaLabel}
      data-tip={tip}
      disabled={disabled}
      onClick={() => { onChange(!checked); }}
    >
      <span className={styles.switchThumb} aria-hidden="true" />
    </button>
  );
}
