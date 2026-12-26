import { useId, useState } from 'react';
import { MOSS_MODES, MossOptionsSchema, MossPreviewSchema, type MossMode, type MossOptions, type MossPreview, type Ratio } from '@atelier/shared';
import { requestSseResult } from '../../api/sse';
import { useAbortableMutation } from '../../hooks/useAbortableMutation';
import { useExitTransition } from '../../hooks/useExitTransition';
import { describeError } from '../../lib/errorCopy';
import { useAtelierStore } from '../../store/atelier';
import buttons from '../../styles/buttons.module.css';
import dialog from '../../styles/dialog.module.css';
import { DialogShell } from '../DialogShell';
import { BoxEditor } from './BoxEditor';
import styles from './moss.module.css';
import { I } from '../icons/I';

const modes: Record<MossMode, [string, string]> = {
  auto: ['Auto', 'Choose detail and placement to suit the scene.'],
  original: ['Original', 'Use your wording without planning or rewriting.'],
  enhance: ['Enhance', 'Develop the description without adding boxes.'],
  preserve: ['Preserve', 'Keep your wording and plan placement where useful.'],
  layout: ['Layout', 'Plan separate boxes for people, objects and lettering.'],
  diptych: ['Front and back', 'Show the same subjects from opposite sides, front on the left and rear on the right.'],
};

interface Props {
  prompt: string;
  modelId: string;
  ratio: Ratio;
  disabled: boolean;
  chip: string | undefined;
  /** The Composer's chip chevron: this chip opens a sheet as the others do. */
  caretClassName: string | undefined;
}

export function Composition(props: Props) {
  const [open, setOpen] = useState(false);
  const stored = useAtelierStore((s) => s.draft.moss);
  const options = stored?.modelId === props.modelId && stored.ratio === props.ratio && stored.prompt === props.prompt
    ? stored.options : undefined;
  const label = options?.plan ? 'Boxes' : modes[options?.mode ?? 'auto'][0];
  return (
    <>
      <button type="button" className={props.chip} aria-haspopup="dialog" aria-expanded={open}
        disabled={props.disabled} onClick={() => { setOpen(true); }}><span>MOSS / {label}</span><I.caret className={props.caretClassName} /></button>
      {open && <CompositionDialog {...props} options={options} onClose={() => { setOpen(false); }} />}
    </>
  );
}

function CompositionDialog({ prompt, ratio, modelId, options, onClose, disabled }: Props & {
  options: MossOptions | undefined;
  onClose: () => void;
}) {
  const [mode, setMode] = useState<MossMode>(options?.mode ?? 'auto');
  const [preview, setPreview] = useState<MossPreview>();
  const [plan, setPlan] = useState(options?.plan);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const request = useAbortableMutation();
  const title = useId();
  const { closing, requestClose } = useExitTransition(onClose);
  const close = () => { request.abort('closed'); requestClose(); };
  const literal = prompt.trim() !== '' && !prompt.includes('{{');
  const valid = MossOptionsSchema.safeParse({ mode, plan }).success;
  const prepare = async () => {
    const signal = request.supersede();
    setBusy(true);
    setError('');
    try {
      const result = await requestSseResult('/moss/preview', { modelId, ratio, mode, prompt: prompt.trim() }, {
        signal,
        guard: (value): value is MossPreview => MossPreviewSchema.safeParse(value).success,
        noBodyMessage: 'Missing MOSS preview stream.',
        invalidPayloadMessage: 'Invalid MOSS preview response.',
        errorFallback: 'MOSS preview failed.',
        streamEndedMessage: 'The MOSS preview ended without a result.',
      });
      if (signal.aborted) return;
      setPreview(result);
      setPlan(result.plan);
    } catch (e) {
      if (!signal.aborted) setError(describeError(e, 'Could not preview the composition. Try again.'));
    } finally {
      if (!signal.aborted) setBusy(false);
    }
  };
  return (
    <DialogShell open labelledBy={title} onCancel={close} closing={closing} closeOnBackdrop={false}>
      <div className={`${dialog.dialog} ${styles.panel}`}>
        <div className={dialog.handle} aria-hidden="true" />
        <h2 className={dialog.title} id={title}>MOSS composition</h2>
        <div className={styles.row}>
          {MOSS_MODES.map((value) => (
            <button type="button" className={dialog.choiceChip} key={value}
              disabled={busy}
              aria-pressed={mode === value} onClick={() => {
                if (value === mode) return;
                setMode(value);
                setPreview(undefined);
                setPlan(value === options?.mode ? options.plan : undefined);
                setError('');
              }}>{modes[value][0]}</button>
          ))}
        </div>
        <p className={styles.note}>{modes[mode][1]}</p>
        <div className={styles.row}>
          <button type="button" className={buttons.secondary} disabled={!literal || disabled || busy || plan !== undefined}
            onClick={() => { void prepare(); }}>Preview prompt</button>
          {plan && <button className={buttons.secondary} type="button" onClick={() => {
            setPlan(undefined);
            setPreview(undefined);
          }}>Clear boxes</button>}
          {preview?.plan && plan !== preview.plan && <button type="button" className={buttons.secondary}
            onClick={() => { setPlan(preview.plan); }}>Reset edits</button>}
          <span className={styles.note} role="status">{busy ? 'Preparing preview…' : literal ? ratio : 'Preview needs a prompt with all template values filled in.'}</span>
        </div>
        {preview?.fallback && <p className={dialog.inlineNotice}>{preview.fallback}</p>}
        {preview && !plan && (
          <details open><summary>Preview</summary>
            <p className={styles.copy}>{preview.conditioning}</p>
            <p className={styles.note}>Generated wording may vary when you run this mode.</p>
          </details>
        )}
        {plan && <BoxEditor plan={plan} ratio={ratio} change={setPlan} />}
        {!valid && <p className={dialog.inlineError} role="alert">Check that descriptions are filled in, every box has positive width and height, and the total text fits.</p>}
        {error && <p className={dialog.inlineError} role="alert">{error}</p>}
        <div className={dialog.actions}>
          <button className={buttons.secondary} type="button" onClick={close}>Cancel</button>
          <div className={dialog.actionsRight}>
            <button className={buttons.primary} type="button" disabled={!valid || busy || disabled || closing} onClick={() => {
              useAtelierStore.getState().setDraft({ moss: { modelId, ratio, prompt, options: { mode, ...(plan ? { plan } : {}) } } });
              close();
            }}>{plan ? 'Apply layout' : 'Apply mode'}</button>
          </div>
        </div>
      </div>
    </DialogShell>
  );
}
