import { useEffect, useId, useRef, useState, type ReactNode } from 'react';
import { runWhenReachable } from '../../lib/focus';
import { isImeComposing } from '../../lib/ime';
import { useExitTransition } from '../../hooks/useExitTransition';
import { DialogShell } from '../DialogShell';
import { I } from '../icons/I';
import btn from '../../styles/buttons.module.css';
import styles from '../../styles/dialog.module.css';
import local from './index.module.css';

export interface DescribeDialogProps {
  title: string;
  /** The clarify question, or what a submit sends out of the app. A title is
   *  never explained under itself. */
  body?: string;
  fieldLabel: string;
  placeholder: string;
  maxLength: number;
  submitLabel: string;
  busyLabel?: string;
  busy: boolean;
  error?: string | null;
  /** A neutral note about the last answer (it changed nothing); `error` wins. */
  notice?: string | null;
  /** The field may be left blank; submitting then passes ''. */
  optional?: boolean;
  /** Text the field starts with (on mount only). */
  initialText?: string;
  /** The field clears and refocuses when this changes; defaults to `body`.
   *  A stable key keeps typed text through any change. */
  resetKey?: string;
  /** Extra controls rendered above the field. */
  children?: ReactNode;
  onSubmit: (description: string) => void;
  onCancel: () => void;
}

// Shared scaffold for the "describe X for the AI" prompt dialogs (list seed,
// template seed/clarify, character-card steering). Owns focus-on-mount, the trimmed canSubmit gate,
// Cmd/Ctrl+Enter submit, the optional polite inline error, and the DialogShell
// skeleton. Callers supply only the copy + limits.
export function DescribeDialog({
  title,
  body,
  fieldLabel,
  placeholder,
  maxLength,
  submitLabel,
  busyLabel = 'Generating…',
  busy,
  error = null,
  notice = null,
  optional = false,
  initialText = '',
  resetKey,
  children,
  onSubmit,
  onCancel,
}: DescribeDialogProps) {
  // Dismissals play the shared exit before the parent unmounts the dialog.
  const { closing, requestClose } = useExitTransition(onCancel);
  const titleId = useId();
  const bodyId = useId();
  const labelId = useId();
  const errorId = useId();
  const noticeId = useId();
  const hintId = useId();
  const areaRef = useRef<HTMLTextAreaElement | null>(null);
  const [text, setText] = useState(initialText);
  // Reset the field when the reset key (by default `body`, the clarify
  // question) changes to a NEW value: the dialog stays mounted across
  // submits (so its inline error shows), so without this the previous answer
  // would linger under the next clarify question. A submit FAILURE leaves the
  // key unchanged, so the user's answer is preserved for retry. Render-time
  // reset (React's "adjust state on prop change" pattern) rather than an effect.
  const fieldKey = resetKey ?? body;
  const [prevKey, setPrevKey] = useState(fieldKey);
  if (fieldKey !== prevKey) {
    setPrevKey(fieldKey);
    setText('');
  }
  // One inline message at a time: a failure outranks the neutral note.
  const shownNotice = error ? null : notice;
  const canSubmit = (optional || text.trim().length > 0) && !busy;

  // Focus the field on mount and whenever a new question swaps in.
  useEffect(() => {
    const target = areaRef.current;
    runWhenReachable(() => { target?.focus(); }, target);
    return undefined;
  }, [fieldKey]);

  const submit = () => {
    // Escape then Cmd/Ctrl+Enter during the exit fade must not start a draft.
    if (closing || !canSubmit) return;
    onSubmit(text.trim());
  };

  return (
    <DialogShell open onCancel={() => { if (!busy) requestClose(); }} closing={closing} busy={busy} labelledBy={titleId} {...(body === undefined ? {} : { describedBy: bodyId })}>
      <div className={styles.dialog}>
        <div className={styles.handle} aria-hidden="true" />
        <h2 id={titleId} className={styles.title}>{title}</h2>
        {body !== undefined && <p id={bodyId} className={styles.body}>{body}</p>}

        {children}

        <div className={`${styles.field} ${styles.fieldWell}`}>
          <label className="srOnly" id={labelId} htmlFor={`${labelId}-area`}>
            {fieldLabel}
          </label>
          <textarea
            ref={areaRef}
            id={`${labelId}-area`}
            className={styles.fieldTextarea}
            aria-invalid={error ? true : undefined}
            aria-describedby={error ? `${hintId} ${errorId}` : shownNotice ? `${hintId} ${noticeId}` : hintId}
            autoComplete="off"
            spellCheck={false}
            placeholder={placeholder}
            value={text}
            maxLength={maxLength}
            disabled={busy}
            onChange={(event) => { setText(event.target.value); }}
            onKeyDown={(event) => {
              if (event.key === 'Enter' && (event.metaKey || event.ctrlKey) && !isImeComposing(event)) {
                event.preventDefault();
                submit();
              }
            }}
          />
        </div>

        {error && (
          // Draft generation can be retried from the same field, so keep it polite.
          <div id={errorId} role="status" aria-live="polite" className={styles.inlineError}>{error}</div>
        )}
        {shownNotice && (
          <div id={noticeId} role="status" aria-live="polite" className={styles.inlineNotice}>{shownNotice}</div>
        )}

        <div className={styles.actions}>
          <span id={hintId} className={local.hint}>Press ⌘/Ctrl + Enter to submit</span>
          <div className={styles.actionsRight}>
            <button type="button" className={btn.secondary} onClick={() => { if (!busy) requestClose(); }} disabled={busy}>
              Cancel
            </button>
            {/* Every describe variant asks the AI to write, so the submit is the
                AI action (docs/web-conventions.md): btn.ai with the sparkle. */}
            <button type="button" className={btn.ai} onClick={submit} disabled={!canSubmit}>
              <I.sparkle aria-hidden="true" />
              {busy ? busyLabel : submitLabel}
            </button>
          </div>
        </div>

        {busy && <div className={styles.progressBar} aria-hidden="true" />}
      </div>
    </DialogShell>
  );
}
