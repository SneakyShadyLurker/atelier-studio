import { useId, useState } from 'react';
import {
  IDEOGRAM_MODES, IDEOGRAM_PROFILES, IDEOGRAM_ROLES, IdeogramOptionsSchema, ideogramSettings,
  type IdeogramOptions, type IdeogramPlan, type IdeogramScene, type Ratio,
} from '@atelier/shared';
import { previewIdeogram } from '../../api/ideogram';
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

const names = { auto: 'Auto', original: 'Original', layout: 'Layout', diptych: 'Front and back' };
const fields = ['background', 'aesthetics', 'lighting', 'medium', 'treatment'] as const;
const display = (value: string) => value === 'auto' ? 'Automatic' : value.charAt(0).toUpperCase() + value.slice(1);

interface Props {
  prompt: string;
  modelId: string;
  ratio: Ratio;
  references: string[];
  disabled: boolean;
  chip: string | undefined;
  /** The Composer's chip chevron: this chip opens a sheet as the others do. */
  caretClassName: string | undefined;
}

export function IdeogramComposition(props: Props) {
  const [open, setOpen] = useState(false);
  const stored = useAtelierStore((s) => s.draft.ideogram);
  const options = stored?.modelId === props.modelId && stored.ratio === props.ratio && stored.prompt === props.prompt
    && JSON.stringify(stored.references) === JSON.stringify(props.references) ? stored.options : undefined;
  const label = options?.referenceMode === 'compose' ? 'Compose' : options?.boxes ? 'Boxes' : names[options?.mode ?? 'auto'];
  return <>
    <button className={props.chip} type="button" aria-haspopup="dialog" aria-expanded={open}
      disabled={props.disabled} onClick={() => { setOpen(true); }}><span>Ideogram / {label}</span><I.caret className={props.caretClassName} /></button>
    {open && <Editor {...props} options={options} onClose={() => { setOpen(false); }} />}
  </>;
}

function Editor({ prompt, ratio, modelId, references, options, onClose, disabled }: Props & {
  options: IdeogramOptions | undefined;
  onClose: () => void;
}) {
  const editing = references.length > 0;
  const [choice, setChoice] = useState<IdeogramOptions>(options ?? (editing ? { mode: 'auto', referenceMode: 'edit' } : { mode: 'auto' }));
  const [preview, setPreview] = useState<IdeogramScene>();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const request = useAbortableMutation();
  const title = useId();
  const { closing, requestClose } = useExitTransition(onClose);
  const close = () => { request.abort('closed'); requestClose(); };
  const literal = prompt.trim() !== '' && !prompt.includes('{{');
  const valid = IdeogramOptionsSchema.safeParse(choice).success;
  const { mode, plan } = choice;
  const roles = references.map((_, i) => choice.roles?.[i] ?? 'auto');

  const change = (next: IdeogramOptions) => {
    setChoice(next);
    setPreview(undefined);
    setError('');
  };
  const edit = (next: IdeogramPlan) => { change({ ...choice, plan: next }); };
  const prepare = async (apply: boolean) => {
    const signal = request.supersede();
    setBusy(true);
    setError('');
    try {
      let next = choice;
      if (!apply || (plan && !preview)) {
        const result = await previewIdeogram(prompt.trim(), modelId, ratio, choice, references, signal);
        if (signal.aborted) return;
        next = { ...choice, mode: result.mode };
        if (result.plan) next.plan = result.plan;
        else if (result.conditioning && result.conditioning !== prompt.trim() && result.mode !== 'original') next.caption = result.conditioning;
        setPreview(result);
        setChoice(next);
      }
      if (apply) {
        useAtelierStore.getState().setDraft({ ideogram: { modelId, ratio, prompt, references, options: next } });
        close();
      }
    } catch (e) {
      if (!signal.aborted) setError(describeError(e, 'Check the descriptions, panel positions and total length.'));
    } finally {
      if (!signal.aborted) setBusy(false);
    }
  };

  return <DialogShell open labelledBy={title} onCancel={close} closing={closing} closeOnBackdrop={false}>
    <div className={[dialog.dialog, styles.panel].join(' ')}>
      <div className={dialog.handle} aria-hidden="true" />
      <h2 className={dialog.title} id={title}>Ideogram composition</h2>
      <fieldset disabled={busy} className={styles.settings}>
        <div className={styles.row}>
          {IDEOGRAM_MODES.filter((value) => !editing || value === 'auto' || value === 'original').map((value) => (
            <button type="button" className={dialog.choiceChip} key={value} aria-pressed={mode === value}
              onClick={() => {
                if (value === mode) return;
                change({ ...ideogramSettings(choice), mode: value, boxes: value === 'layout' });
              }}>{names[value]}</button>
          ))}
        </div>
        {mode === 'original' ? <p className={styles.note}>Generate uses your original wording. Enhance still requests a rewrite.</p> : <>
          <label className={styles.label}>Photographic treatment
            <select className={styles.control} value={choice.profile ?? 'auto'} disabled={!!(plan ?? choice.caption)}
              onChange={(e) => { change({ ...ideogramSettings(choice), profile: IDEOGRAM_PROFILES[e.target.selectedIndex] }); }}>
              {IDEOGRAM_PROFILES.map((profile) => <option key={profile} value={profile}>{display(profile)}</option>)}
            </select>
          </label>
          {!editing && <>
            <label className={styles.row}>
              <input type="checkbox" checked={!!choice.boxes}
                onChange={(e) => { change({ ...choice, boxes: e.target.checked, caption: undefined }); }} />
              Send box coordinates
            </label>
            <p className={styles.note}>{mode === 'diptych' ? 'Front on the left, rear on the right. Each identity appears in both panels. ' : ''}
              {choice.boxes ? 'Experimental. Leave room for gestures and overlap where people touch.' : 'The model receives positions in words.'}</p>
          </>}
        </>}
        {editing && <>
          <div className={styles.row}>
            {(['edit', 'compose'] as const).map((value) => <button type="button" key={value} className={dialog.choiceChip}
              aria-pressed={(choice.referenceMode ?? 'edit') === value}
              onClick={() => { change({ ...ideogramSettings(choice), referenceMode: value }); }}>
              {value === 'edit' ? 'Edit first picture' : 'Compose new image'}
            </button>)}
          </div>
          <p className={styles.note}>{choice.referenceMode === 'compose' ? 'Use the pictures without restoring pixels from the first.' : 'Restore unchanged areas when the output matches the first picture’s size.'}</p>
          {mode !== 'original' && references.map((id, i) => <label key={id} className={styles.label}>Image {i + 1} role
            <select className={styles.control} value={roles[i]} onChange={(e) => {
              const role = IDEOGRAM_ROLES[e.target.selectedIndex] ?? 'auto';
              change({ ...ideogramSettings(choice), roles: roles.map((prev, n) => n === i ? role : prev) });
            }}>
              {IDEOGRAM_ROLES.map((role) => <option key={role} value={role}>{display(role)}</option>)}
            </select>
          </label>)}
          {mode !== 'original' && <p className={styles.note}>Preview sends the pictures to the caption writer, which may be external.</p>}
        </>}
        <div className={styles.row}>
          <button type="button" className={buttons.secondary} disabled={!literal || disabled || !valid}
            onClick={() => { void prepare(false); }}>Preview prompt</button>
          {(plan ?? choice.caption) && <button type="button" className={buttons.secondary}
            onClick={() => { change(ideogramSettings(choice)); }}>Clear preview</button>}
          <span className={styles.note} role="status">{busy ? 'Preparing preview…' : literal ? ratio : 'Fill in all prompt values to preview.'}</span>
        </div>
        {preview?.fallback && <p className={dialog.inlineNotice}>{preview.fallback}</p>}
        {preview?.conditioning && <details open={!plan}>
          <summary>Model input {preview.estimatedTokens ? '(about ' + String(preview.estimatedTokens) + ' tokens)' : ''}</summary>
          <p className={styles.copy}>{preview.conditioning}</p>
        </details>}
        {plan && <>
          <BoxEditor plan={plan.scene} ratio={ratio} change={(scene) => { edit({ ...plan, scene }); }} />
          <details>
            <summary>Environment and style</summary>
            {fields.map((key) => <label key={key} className={styles.label}>{display(key)}
              <textarea rows={2} className={styles.control} value={plan[key]} onChange={(e) => { edit({ ...plan, [key]: e.target.value }); }} />
            </label>)}
          </details>
        </>}
      </fieldset>
      {!valid && <p role="alert" className={dialog.inlineError}>Check box dimensions, descriptions and total length.</p>}
      {error && <p role="alert" className={dialog.inlineError}>{error}</p>}
      <div className={dialog.actions}>
        <button type="button" className={buttons.secondary} onClick={close}>Cancel</button>
        <div className={dialog.actionsRight}>
          <button type="button" className={buttons.primary} disabled={!valid || busy || disabled || closing}
            onClick={() => { void prepare(true); }}>{plan ? 'Apply layout' : 'Apply mode'}</button>
        </div>
      </div>
    </div>
  </DialogShell>;
}
