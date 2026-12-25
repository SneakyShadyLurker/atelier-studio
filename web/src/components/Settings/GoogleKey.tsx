import { ApiError } from '../../api/client';
import { useKeyStatus } from '../../hooks/useKeyStatus';
import { joinWords } from '../../lib/joinWords';
import { useAtelierStore } from '../../store/atelier';
import btn from '../../styles/buttons.module.css';
import { maskFingerprint } from '../TextModels/ProviderForm';
import { SettingsPanel } from './parts';
import parts from './parts.module.css';
import styles from './ImageModels.module.css';

interface GoogleKeyProps {
  /** Names of the image models the key unlocks; empty while the model list is unknown. */
  readonly models: readonly string[];
}

/**
 * The person's own Google key: whether one is stored, and the way into the
 * dialog that adds, replaces or removes it. Choosing a locked model in the
 * Composer opens the same dialog.
 */
export default function GoogleKey({ models }: GoogleKeyProps) {
  const status = useKeyStatus('google');
  const openByok = useAtelierStore((state) => state.openByok);
  // A 503 is lasting: the server has no BYOK_ENCRYPTION_KEY to store keys with.
  const unsupported = status.data === undefined && status.error instanceof ApiError && status.error.status === 503;
  const failed = status.data === undefined && status.isError && !unsupported;
  const note = (
    <>
      {`Unlocks ${models.length === 0 ? 'Google’s image models' : joinWords(models)}. Stored encrypted, for your account only.`}
      {unsupported && ' This server can’t store keys yet: ask whoever runs it to set BYOK_ENCRYPTION_KEY.'}
      {failed && (
        <>
          {' Couldn’t check your key. '}
          <button type="button" className={parts.textAction} onClick={() => { void status.refetch(); }}>Retry</button>
        </>
      )}
    </>
  );
  return (
    <SettingsPanel
      label="Google API key"
      note={note}
      {...(unsupported || failed ? {} : {
        action: (
          // The slot is held while the status loads, so the note never reflows.
          <span className={styles.key} style={{ visibility: status.data === undefined ? 'hidden' : undefined }}>
            {status.data?.present === true && <span className={styles.fingerprint}>{maskFingerprint(status.data.fingerprint)}</span>}
            <button type="button" className={btn.secondary} onClick={openByok}>
              {status.data?.present === true ? 'Change key' : 'Add key'}
            </button>
          </span>
        ),
      })}
    />
  );
}
