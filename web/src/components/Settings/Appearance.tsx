import { useId } from 'react';
import type { Theme, ThemeMode } from '../../hooks/useTheme';
import { SettingsPanel } from './parts';
import styles from './Appearance.module.css';

const MODES: readonly { readonly mode: ThemeMode; readonly label: string; readonly shows: readonly Theme[] }[] = [
  { mode: 'system', label: 'System', shows: ['light', 'dark'] },
  { mode: 'light', label: 'Light', shows: ['light'] },
  { mode: 'dark', label: 'Dark', shows: ['dark'] },
];

/** The app in a few shapes: the rail with its slip, two pictures, the composer with Generate. */
function Preview({ theme }: { readonly theme: Theme }) {
  return (
    <span className={styles.preview} data-preview={theme}>
      <span className={styles.rail}><span /><span /><span /></span>
      <span className={styles.feed}><span /><span /></span>
      <span className={styles.composer}><span /></span>
    </span>
  );
}

interface AppearanceProps {
  readonly mode: ThemeMode;
  readonly onMode: (mode: ThemeMode) => void;
}

/** The theme of this browser. The rail's sun and moon button changes the same setting. */
export default function Appearance({ mode, onMode }: AppearanceProps) {
  const name = useId();
  return (
    <SettingsPanel label="Theme" note="System follows your device. The choice is kept in this browser.">
      <div className={styles.modes} role="radiogroup" aria-label="Theme">
        {MODES.map((option) => (
          <label key={option.mode} className={styles.mode}>
            <input
              type="radio"
              className="srOnly"
              name={name}
              value={option.mode}
              checked={mode === option.mode}
              onChange={() => { onMode(option.mode); }}
            />
            <span className={styles.frame} aria-hidden="true">
              {option.shows.map((theme) => <Preview key={theme} theme={theme} />)}
            </span>
            <span>{option.label}</span>
          </label>
        ))}
      </div>
    </SettingsPanel>
  );
}
