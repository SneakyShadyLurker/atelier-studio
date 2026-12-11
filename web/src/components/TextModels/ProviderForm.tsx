import { useDeferredValue, useId, useMemo, useState, ViewTransition, type ReactNode } from 'react';
import type { ConnectionReport, TextProtocol, TextTokenField } from '@atelier/shared';
import {
  BYOK_NOT_CONFIGURED_ERROR,
  TEXT_DISPLAY_NAME_MAX_CHARS,
  TEXT_PROVIDER_LIMITS,
  TEXT_TOKEN_FIELDS,
  validateTextProviderBaseUrl,
} from '@atelier/shared';
import { ApiError } from '../../api/client';
import { isRecord } from '../../lib/guards';
import { ApiKeyInput as SharedApiKeyInput } from '../ApiKeyInput';
import { Disclosure } from '../Disclosure';
import { I } from '../icons/I';
import { probeFailureCopy } from './TestReport';
import styles from './AddProviderDialog.module.css';

// The provider form shared by "Add a provider" and "Edit provider": name,
// base URL, key slot, the Advanced disclosure and the connection report.

export const BYOK_MISSING_COPY =
  'This server has no BYOK_ENCRYPTION_KEY, so keys cannot be stored. Providers without a key still work.';

const BUSY_COPY = 'Another test is running. Try again in a moment.';

export interface ProviderDraft {
  readonly name: string;
  readonly baseUrl: string;
  readonly protocol: TextProtocol;
  readonly tokenField: TextTokenField;
  readonly listModels: boolean;
  /** Only used by the connection test when listing is off; never stored. */
  readonly probeModelId: string;
  readonly maxConcurrency: string;
  readonly idleUnloadSeconds: string;
}

export type DraftErrors = Partial<
  Record<'name' | 'baseUrl' | 'probeModelId' | 'maxConcurrency' | 'idleUnloadSeconds', string>
>;

/**
 * Parses an optional whole number in `[min, max]`: empty returns `null`,
 * valid returns the integer, anything else returns `undefined`.
 */
export function parseWholeNumber(text: string, min: number, max: number): number | null | undefined {
  const trimmed = text.trim();
  if (trimmed === '') return null;
  if (!/^\d+$/.test(trimmed)) return undefined;
  const value = Number(trimmed);
  if (!Number.isSafeInteger(value) || value < min || value > max) return undefined;
  return value;
}

/** Field errors for `draft`; `forTest` skips fields the connection test does not send. */
export function draftErrors(draft: ProviderDraft, forTest: boolean): DraftErrors {
  const errors: { -readonly [K in keyof DraftErrors]: DraftErrors[K] } = {};
  if (!forTest && draft.name.trim() === '') errors.name = 'Give the provider a name.';
  const url = validateTextProviderBaseUrl(draft.baseUrl);
  if (!url.ok) errors.baseUrl = url.message;
  if (forTest && !draft.listModels && draft.probeModelId.trim() === '') {
    errors.probeModelId = 'Enter the model id to send the test request to.';
  }
  if (!forTest) {
    if (
      parseWholeNumber(
        draft.maxConcurrency,
        TEXT_PROVIDER_LIMITS.maxConcurrency.min,
        TEXT_PROVIDER_LIMITS.maxConcurrency.max,
      ) === undefined
    ) {
      errors.maxConcurrency = `Enter a whole number from ${TEXT_PROVIDER_LIMITS.maxConcurrency.min} to ${TEXT_PROVIDER_LIMITS.maxConcurrency.max}.`;
    }
    if (
      parseWholeNumber(
        draft.idleUnloadSeconds,
        TEXT_PROVIDER_LIMITS.idleUnloadSeconds.min,
        TEXT_PROVIDER_LIMITS.idleUnloadSeconds.max,
      ) === undefined
    ) {
      errors.idleUnloadSeconds = `Enter a whole number from ${TEXT_PROVIDER_LIMITS.idleUnloadSeconds.min} to ${TEXT_PROVIDER_LIMITS.idleUnloadSeconds.max}.`;
    }
  }
  return errors;
}

/** The normalized address (trailing slash stripped), or the raw text when invalid. */
export function normalizedUrl(baseUrl: string): string {
  const url = validateTextProviderBaseUrl(baseUrl);
  return url.ok ? url.normalized : baseUrl.trim();
}

/** A 503 `byok-not-configured`: the server cannot store keys. */
export function isByokRefusal(error: unknown): boolean {
  if (!(error instanceof ApiError) || error.status !== 503) return false;
  const body = error.body;
  return error.message === BYOK_NOT_CONFIGURED_ERROR
    || (isRecord(body) && body.error === BYOK_NOT_CONFIGURED_ERROR);
}

export type ConnectionState =
  | { readonly kind: 'idle' }
  | { readonly kind: 'running' }
  | { readonly kind: 'report'; readonly report: ConnectionReport; readonly signature: string }
  | { readonly kind: 'error'; readonly message: string; readonly signature: string };

export function connectionFailure(error: unknown, signature: string): ConnectionState {
  return { kind: 'error', message: probeFailureCopy(error, 'The test could not run. Try again.', BUSY_COPY), signature };
}

/** Last four characters of a stored key fingerprint, masked for display. */
export function maskFingerprint(fingerprint: string | null | undefined): string {
  return `••••${(fingerprint ?? '').slice(-4)}`;
}

function plural(count: number, word: string): string {
  return `${count} ${word}${count === 1 ? '' : 's'}`;
}

const NO_RESULT: ConnectionState = { kind: 'idle' };

type ProbeState<R> =
  | { readonly kind: 'idle' }
  | { readonly kind: 'running' }
  | { readonly kind: 'error'; readonly message: string }
  | { readonly kind: 'report'; readonly report: R };

/**
 * A re-test keeps the last settled result on screen, marked busy, until the
 * next one lands: the report's shell stays mounted (no exit and re-entry, no
 * height collapse) and only its content changes. A first run, with nothing
 * settled yet, shows `state` itself; going idle (stale) drops the result.
 */
export function useHeldWhileRunning<S extends ProbeState<unknown>>(state: S): { readonly shown: S; readonly busy: boolean } {
  const [held, setHeld] = useState<S | null>(null);
  // Compared by content: owners may rebuild the state object every render.
  const same = (a: S | null, b: S) => a !== null && a.kind === b.kind
    && (a.kind === 'report' ? b.kind === 'report' && a.report === b.report
      : a.kind === 'error' ? b.kind === 'error' && a.message === b.message : true);
  if ((state.kind === 'report' || state.kind === 'error') && !same(held, state)) setHeld(state);
  if (state.kind === 'idle' && held !== null) setHeld(null);
  return state.kind === 'running' && held !== null ? { shown: held, busy: true } : { shown: state, busy: false };
}

/**
 * The test report in sentences: `role="status"` for a pass, `role="alert"` for
 * a failure. It renders from a deferred snapshot inside a part boundary, so a
 * result drops in when a test settles and lifts out when it goes stale; a
 * re-test keeps it in place, busy (useHeldWhileRunning).
 */
export function ConnectionResult({ state }: { state: ConnectionState }) {
  const { shown: live, busy: liveBusy } = useHeldWhileRunning(state);
  const liveSnapshot = useMemo(
    () => ({ shown: live.kind === 'running' ? NO_RESULT : live, busy: liveBusy }),
    [live, liveBusy],
  );
  const { shown, busy } = useDeferredValue(liveSnapshot);
  const body = connectionBody(shown, busy);
  return body === null ? null : (
    <ViewTransition default="none" enter="part-enter" exit="part-exit">{body}</ViewTransition>
  );
}

function connectionBody(state: ConnectionState, busy: boolean): ReactNode {
  if (state.kind === 'idle' || state.kind === 'running') return null;
  const ariaBusy = busy || undefined;
  if (state.kind === 'error') {
    return <div role="alert" aria-busy={ariaBusy} className={`${styles.report} ${styles.reportFail}`}><p className={styles.reportLine}>{state.message}</p></div>;
  }
  const { report } = state;
  const lines = report.checks.map((check) => (
    <li key={check.id} className={check.status === 'fail' ? styles.checkFail : styles.check}>{check.message}</li>
  ));
  if (report.ok) {
    return (
      <div role="status" aria-live="polite" aria-busy={ariaBusy} className={styles.report}>
        <p className={styles.reportHead}>
          Connection works.
          {report.listedCount !== undefined && ` ${plural(report.listedCount, 'model')} listed.`}
        </p>
        <ul className={styles.checks}>{lines}</ul>
      </div>
    );
  }
  return (
    <div role="alert" aria-busy={ariaBusy} className={`${styles.report} ${styles.reportFail}`}>
      <p className={styles.reportHead}>The connection test failed.</p>
      <ul className={styles.checks}>{lines}</ul>
      {report.listUnsupported === true && (
        <p className={styles.reportLine}>
          If the address is right, you can save the provider anyway and enter model ids yourself.
        </p>
      )}
    </div>
  );
}

interface ApiKeyInputProps {
  readonly id: string;
  readonly value: string;
  readonly disabled: boolean;
  readonly describedBy: string | undefined;
  readonly onChange: (value: string) => void;
}

/** Key entry, as ByokDialog: masked with show/hide, kept out of password managers. */
export function ApiKeyInput({ id, value, disabled, describedBy, onChange }: ApiKeyInputProps) {
  return (
    <SharedApiKeyInput
      id={id}
      value={value}
      disabled={disabled}
      describedBy={describedBy}
      onChange={onChange}
      boxClassName={styles.inputBox}
      inputClassName={styles.machineInput}
      toggleClassName={styles.linkBtn}
    />
  );
}

interface AdvancedSectionProps {
  readonly open: boolean;
  readonly onToggle: (open: boolean) => void;
  readonly children: ReactNode;
}

/** Shared collapsible "Advanced" disclosure for provider and model dialogs. */
export function AdvancedSection({ open, onToggle, children }: AdvancedSectionProps) {
  return (
    <details
      className={styles.advanced}
      open={open}
      onToggle={(event) => { onToggle(event.currentTarget.open); }}
    >
      <summary className={styles.advancedSummary}>
        <span>Advanced</span>
        <I.caret className={styles.advancedCaret} aria-hidden="true" />
      </summary>
      <div className={styles.advancedBody}>{children}</div>
    </details>
  );
}

/** Ids joined for aria-describedby, or undefined when none apply. */
export function describedBy(...ids: readonly (string | false | null | undefined)[]): string | undefined {
  const present = ids.filter((id): id is string => typeof id === 'string' && id !== '');
  return present.length === 0 ? undefined : present.join(' ');
}

interface ProviderFieldsProps {
  readonly draft: ProviderDraft;
  readonly errors: DraftErrors;
  /** One plain line under the address (the preset's hint). */
  readonly urlHint?: string | undefined;
  /**
   * Every hint `urlHint` can switch between. Each gets its own disclosure, so
   * a switch closes one while the next opens and the height interpolates
   * between the two texts instead of snapping inside one open panel.
   */
  readonly urlHints?: readonly string[] | undefined;
  /** The key row: entry on Add, saved-key controls on Edit. */
  readonly keySlot: ReactNode;
  readonly disabled: boolean;
  readonly onChange: (patch: Partial<ProviderDraft>) => void;
  readonly onBlurUrl: () => void;
}

export const PROTOCOL_LABEL: Record<TextProtocol, string> = {
  'openai-compatible': 'OpenAI-compatible',
  anthropic: 'Anthropic',
};

const PROTOCOLS: readonly { readonly value: TextProtocol; readonly label: string }[] = [
  { value: 'openai-compatible', label: PROTOCOL_LABEL['openai-compatible'] },
  { value: 'anthropic', label: PROTOCOL_LABEL.anthropic },
];

export function ProviderFields({ draft, errors, urlHint, urlHints, keySlot, disabled, onChange, onBlurUrl }: ProviderFieldsProps) {
  const nameId = useId();
  const nameErrorId = useId();
  const urlId = useId();
  const urlHintId = useId();
  const urlErrorId = useId();
  const listId = useId();
  const listHintId = useId();
  const probeId = useId();
  const probeErrorId = useId();
  const tokenHintId = useId();
  const maxConcurrencyId = useId();
  const maxConcurrencyHintId = useId();
  const maxConcurrencyErrorId = useId();
  const idleUnloadId = useId();
  const idleUnloadHintId = useId();
  const idleUnloadErrorId = useId();
  // Starts open when listing is off, so "Model to test with" is in view.
  const [advancedOpen, setAdvancedOpen] = useState(!draft.listModels);

  return (
    <>
      <div className={styles.field}>
        <label htmlFor={nameId} className={styles.fieldLabel}>Name</label>
        <div className={styles.inputBox}>
          <input
            id={nameId}
            className={styles.textInput}
            maxLength={TEXT_DISPLAY_NAME_MAX_CHARS}
            autoComplete="off"
            value={draft.name}
            disabled={disabled}
            aria-invalid={errors.name !== undefined ? true : undefined}
            aria-describedby={describedBy(errors.name !== undefined && nameErrorId)}
            onChange={(event) => { onChange({ name: event.target.value }); }}
          />
        </div>
        {errors.name !== undefined && <p id={nameErrorId} className={styles.fieldError}>{errors.name}</p>}
      </div>

      <div className={styles.field}>
        <label htmlFor={urlId} className={styles.fieldLabel}>Base URL</label>
        <div className={styles.inputBox}>
          <input
            id={urlId}
            className={styles.machineInput}
            type="url"
            inputMode="url"
            autoComplete="off"
            autoCapitalize="none"
            autoCorrect="off"
            spellCheck={false}
            value={draft.baseUrl}
            disabled={disabled}
            aria-invalid={errors.baseUrl !== undefined ? true : undefined}
            aria-describedby={describedBy(urlHint !== undefined && urlHintId, errors.baseUrl !== undefined && urlErrorId)}
            onChange={(event) => { onChange({ baseUrl: event.target.value }); }}
            onBlur={onBlurUrl}
          />
        </div>
        {errors.baseUrl !== undefined && <p id={urlErrorId} className={styles.fieldError}>{errors.baseUrl}</p>}
        {/* The preset's hint reveals in place (disclosure owner), so the
            centred Add dialog grows and re-centres continuously. One panel
            per hint: switching presets closes the old text's panel while the
            new one opens (both on the same track transition), so the field
            interpolates between their heights. */}
        {(urlHints ?? (urlHint === undefined ? [] : [urlHint])).map((hint) => (
          <Disclosure key={hint} open={hint === urlHint}>
            <p id={hint === urlHint ? urlHintId : undefined} className={styles.fieldHint}>{hint}</p>
          </Disclosure>
        ))}
      </div>

      {keySlot}

      <AdvancedSection open={advancedOpen} onToggle={setAdvancedOpen}>
        <fieldset className={styles.choiceGroup} disabled={disabled}>
            <legend className={styles.fieldLabel}>Protocol</legend>
            <div className={styles.choices}>
              {PROTOCOLS.map(({ value, label }) => (
                <label key={value} className={styles.choice}>
                  <input
                    type="radio"
                    name={`${urlId}-protocol`}
                    checked={draft.protocol === value}
                    onChange={() => { onChange({ protocol: value }); }}
                  />
                  <span>{label}</span>
                </label>
              ))}
            </div>
          </fieldset>

          {draft.protocol === 'openai-compatible' && (
            <fieldset className={styles.choiceGroup} disabled={disabled} aria-describedby={tokenHintId}>
              <legend className={styles.fieldLabel}>Output limit field</legend>
              <div className={styles.choices}>
                {TEXT_TOKEN_FIELDS.map((value) => (
                  <label key={value} className={styles.choice}>
                    <input
                      type="radio"
                      name={`${urlId}-token-field`}
                      checked={draft.tokenField === value}
                      onChange={() => { onChange({ tokenField: value }); }}
                    />
                    <span className={styles.machineLabel}>{value}</span>
                  </label>
                ))}
              </div>
              <p id={tokenHintId} className={styles.fieldHint}>
                OpenAI uses max_completion_tokens. Most local and older servers expect max_tokens.
              </p>
            </fieldset>
          )}

          <div className={styles.field}>
            <label className={styles.choice} htmlFor={listId}>
              <input
                id={listId}
                type="checkbox"
                checked={draft.listModels}
                disabled={disabled}
                aria-describedby={listHintId}
                onChange={(event) => { onChange({ listModels: event.target.checked }); }}
              />
              <span>Check the model list</span>
            </label>
            <p id={listHintId} className={styles.fieldHint}>
              Atelier reads the server’s model list to test the connection and to show which models are online.
            </p>
          </div>

          {!draft.listModels && (
            <div className={styles.field}>
              <label htmlFor={probeId} className={styles.fieldLabel}>Model to test with</label>
              <div className={styles.inputBox}>
                <input
                  id={probeId}
                  className={styles.machineInput}
                  autoComplete="off"
                  autoCapitalize="none"
                  autoCorrect="off"
                  spellCheck={false}
                  value={draft.probeModelId}
                  disabled={disabled}
                  aria-invalid={errors.probeModelId !== undefined ? true : undefined}
                  aria-describedby={describedBy(errors.probeModelId !== undefined && probeErrorId)}
                  onChange={(event) => { onChange({ probeModelId: event.target.value }); }}
                />
              </div>
              {errors.probeModelId !== undefined && <p id={probeErrorId} className={styles.fieldError}>{errors.probeModelId}</p>}
            </div>
          )}

          <div className={styles.field}>
            <label htmlFor={maxConcurrencyId} className={styles.fieldLabel}>Requests at once</label>
            <div className={styles.inputBox}>
              <input
                id={maxConcurrencyId}
                className={styles.textInput}
                inputMode="numeric"
                autoComplete="off"
                value={draft.maxConcurrency}
                disabled={disabled}
                aria-invalid={errors.maxConcurrency !== undefined ? true : undefined}
                aria-describedby={describedBy(maxConcurrencyHintId, errors.maxConcurrency !== undefined && maxConcurrencyErrorId)}
                onChange={(event) => { onChange({ maxConcurrency: event.target.value }); }}
              />
            </div>
            {errors.maxConcurrency !== undefined && (
              <p id={maxConcurrencyErrorId} className={styles.fieldError}>{errors.maxConcurrency}</p>
            )}
            <p id={maxConcurrencyHintId} className={styles.fieldHint}>
              The most requests Atelier sends this server at the same time. Short prompt rewrites go first. Leave empty for no limit.
            </p>
          </div>

          <div className={styles.field}>
            <label htmlFor={idleUnloadId} className={styles.fieldLabel}>Unloads after idle seconds</label>
            <div className={styles.inputBox}>
              <input
                id={idleUnloadId}
                className={styles.textInput}
                inputMode="numeric"
                autoComplete="off"
                value={draft.idleUnloadSeconds}
                disabled={disabled}
                aria-invalid={errors.idleUnloadSeconds !== undefined ? true : undefined}
                aria-describedby={describedBy(idleUnloadHintId, errors.idleUnloadSeconds !== undefined && idleUnloadErrorId)}
                onChange={(event) => { onChange({ idleUnloadSeconds: event.target.value }); }}
              />
            </div>
            {errors.idleUnloadSeconds !== undefined && (
              <p id={idleUnloadErrorId} className={styles.fieldError}>{errors.idleUnloadSeconds}</p>
            )}
            <p id={idleUnloadHintId} className={styles.fieldHint}>
              If the server unloads its model after this long without a request, Atelier wakes it while someone writes a prompt. Leave empty if the model stays loaded.
            </p>
          </div>
      </AdvancedSection>
    </>
  );
}
