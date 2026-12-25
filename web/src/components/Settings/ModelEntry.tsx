import { useId, useRef, useState, type KeyboardEvent, type ReactNode, type Ref } from 'react';
import type { ModelResolutionPutRequest, ModelResolutionSetting, ModelStepsSetting, RenderResolution } from '@atelier/shared';
import { isImeComposing } from '../../lib/ime';
import ChipSelect from '../Composer/ChipSelect';
import { Switch } from '../Switch';
import { sizeTuned, stepsTuned, type ModelSettings } from './modelSettings';
import parts from './parts.module.css';
import styles from './ImageModels.module.css';

const SIZE_LABELS: Readonly<Record<RenderResolution, string>> = {
  '4mp': '4 MP',
  '8mp': '8 MP',
  '16mp': '16 MP',
};

/** "2K" for a 2048 px long edge, else the pixel count. */
function longEdgeLabel(pixels: number): string {
  return pixels === 2048 ? '2K' : `${pixels} px`;
}

function sizeLabel(value: RenderResolution, fallback: RenderResolution): string {
  return value === fallback ? `${SIZE_LABELS[value]} (default)` : SIZE_LABELS[value];
}

interface StepsFieldProps {
  readonly model: ModelStepsSetting;
  readonly min: number;
  readonly max: number;
  readonly saving: boolean;
  readonly draft: string;
  readonly onDraft: (draft: string) => void;
  readonly onSave: (steps: number | null) => void;
  readonly ref: Ref<HTMLInputElement>;
}

function StepsField({ model, min, max, saving, draft, onDraft, onSave, ref }: StepsFieldProps) {
  const current = model.steps ?? model.defaultSteps;
  // Escape puts the stored value back; the blur it causes must not save.
  const discarded = useRef(false);

  const commit = () => {
    const parsed = Number(draft);
    // Invalid or out-of-range input reverts without a request.
    if (discarded.current || saving || draft.trim() === '' || !Number.isInteger(parsed) || parsed < min || parsed > max || parsed === current) {
      discarded.current = false;
      onDraft(String(current));
      return;
    }
    onSave(parsed === model.defaultSteps ? null : parsed);
  };

  const onKeyDown = (event: KeyboardEvent<HTMLInputElement>) => {
    if (isImeComposing(event)) return;
    if (event.key !== 'Enter' && event.key !== 'Escape') return;
    discarded.current = event.key === 'Escape';
    event.currentTarget.blur();
  };

  return (
    <label className={styles.steps}>
      <input
        ref={ref}
        type="number"
        min={min}
        max={max}
        step={1}
        inputMode="numeric"
        className={styles.stepsInput}
        value={draft}
        aria-label={`Steps for ${model.name}, ${min} to ${max}, default ${model.defaultSteps}`}
        data-tuned={stepsTuned(model) ? 'true' : 'false'}
        // Busy, never disabled: a focused field that becomes disabled drops
        // keyboard focus to <body>.
        readOnly={saving}
        aria-busy={saving || undefined}
        onChange={(event) => { onDraft(event.target.value); }}
        onBlur={commit}
        onKeyDown={onKeyDown}
      />
      <span className={styles.unit} aria-hidden="true">steps</span>
    </label>
  );
}

/** A setting inside a model's entry: its name, then the control under the model's own. */
function EntryLine({ label, labelId, children }: { readonly label: string; readonly labelId?: string; readonly children: ReactNode }) {
  return (
    <div className={styles.line}>
      <span id={labelId} className={styles.lineLabel}>{label}</span>
      {children}
    </div>
  );
}

interface SizeChipProps {
  readonly label: string;
  readonly modelName: string;
  readonly options: readonly RenderResolution[];
  readonly fallback: RenderResolution;
  readonly override: RenderResolution | null;
  readonly saving: boolean;
  readonly onChange: (value: RenderResolution | null) => void;
}

function SizeChip({ label, modelName, options, fallback, override, saving, onChange }: SizeChipProps) {
  const value = override ?? fallback;
  const display = sizeLabel(value, fallback);
  return (
    <ChipSelect<RenderResolution>
      ariaLabel={`${label} for ${modelName}, currently ${display}`}
      valueDisplay={override === null ? <span className={styles.unset}>{display}</span> : display}
      options={options.map((option) => ({ value: option, label: sizeLabel(option, fallback) }))}
      value={value}
      disabled={saving}
      onChange={(next) => {
        if (next === value) return;
        // The default is stored as no override.
        onChange(next === fallback ? null : next);
      }}
    />
  );
}

interface SizeLinesProps {
  readonly model: ModelResolutionSetting;
  readonly options: readonly RenderResolution[];
  readonly saving: boolean;
  readonly onSave: (update: ModelResolutionPutRequest) => void;
}

function SizeLines({ model, options, saving, onSave }: SizeLinesProps) {
  const { defaultReference, outputLongEdge } = model;
  const chip = { modelName: model.name, options, saving };
  return (
    <div className={styles.lines}>
      <EntryLine label="Size">
        <SizeChip {...chip} label="Size" fallback={model.defaultTextToImage} override={model.textToImage} onChange={(textToImage) => { onSave({ textToImage }); }} />
      </EntryLine>
      {defaultReference !== null && (
        <EntryLine label="Size with reference pictures">
          <SizeChip {...chip} label="Size with reference pictures" fallback={defaultReference} override={model.reference} onChange={(reference) => { onSave({ reference }); }} />
        </EntryLine>
      )}
      {outputLongEdge !== null && (
        <EntryLine label={`Downsize to ${longEdgeLabel(outputLongEdge)}`}>
          <Switch
            checked={model.downscale}
            ariaLabel={`Downsize ${model.name} to ${longEdgeLabel(outputLongEdge)}`}
            busy={saving}
            onChange={(downscale) => { onSave({ downscale }); }}
          />
        </EntryLine>
      )}
    </div>
  );
}

interface ModelEntryProps {
  readonly model: ModelSettings;
  readonly min: number;
  readonly max: number;
  readonly sizes: readonly RenderResolution[];
  /** Both answers are in. Otherwise a Reset would leave the unread half as it is. */
  readonly complete: boolean;
  readonly savingSteps: boolean;
  readonly savingSize: boolean;
  /** Resolves false when the save failed and the stored value rolled back. */
  readonly onSaveSteps: (steps: number | null) => Promise<boolean>;
  readonly onSaveSize: (update: ModelResolutionPutRequest) => void;
}

/**
 * One image model: its step count beside its name, its sizes under it, and one
 * Reset for all of them, there only while something differs from the default.
 */
export function ModelEntry({ model, min, max, sizes, complete, savingSteps, savingSize, onSaveSteps, onSaveSize }: ModelEntryProps) {
  const { steps, size } = model;
  const nameId = useId();
  const nameRef = useRef<HTMLParagraphElement | null>(null);
  const fieldRef = useRef<HTMLInputElement | null>(null);
  const current = steps === null ? null : steps.steps ?? steps.defaultSteps;
  const [draft, setDraft] = useState(String(current));
  // Follow a new stored value (save, reset, rollback, refetch) without
  // remounting the entry: a remount mid-click would swallow Reset and drop focus.
  const [synced, setSynced] = useState(current);
  if (synced !== current) {
    setSynced(current);
    setDraft(String(current));
  }

  const saveSteps = (next: number | null) => {
    // A fast failure can roll back before the optimistic value ever renders,
    // so the draft is reverted explicitly rather than by the sync above alone.
    void onSaveSteps(next).then((ok) => { if (!ok) setDraft(String(current)); });
  };

  const tunedSteps = stepsTuned(steps);
  const tunedSize = sizeTuned(size);
  const saving = savingSteps || savingSize;

  const reset = (button: HTMLButtonElement) => {
    if (saving) return;
    // The button leaves with the last changed value. Keyboard focus goes to
    // the model's own field; a press keeps focus where it was, so a tap never
    // raises the keyboard.
    if (document.activeElement === button) (fieldRef.current ?? nameRef.current)?.focus();
    // Also when the stored count already is the default: an edit still in the
    // field is discarded, not saved by the next blur.
    if (steps !== null) setDraft(String(steps.defaultSteps));
    if (tunedSteps) saveSteps(null);
    if (size !== null && tunedSize) {
      // Only the settings the model offers are reset.
      onSaveSize({
        textToImage: null,
        ...(size.defaultReference !== null ? { reference: null } : {}),
        ...(size.outputLongEdge !== null ? { downscale: true } : {}),
      });
    }
  };

  return (
    <div className={styles.entry} role="group" aria-labelledby={nameId}>
      <div className={styles.entryHead}>
        <p ref={nameRef} id={nameId} className={styles.name} tabIndex={-1}>{model.name}</p>
        {complete && (tunedSteps || tunedSize) && (
          <span className={styles.reset}>
            {steps !== null && tunedSteps && <span className={styles.default}>Default {steps.defaultSteps}</span>}
            <button
              type="button"
              className={parts.textAction}
              aria-label={`Reset ${model.name} to its defaults`}
              aria-disabled={saving || undefined}
              // Keep focus in the field so a pending edit is not committed by
              // its blur before Reset runs; Reset discards it.
              onMouseDown={(event) => { event.preventDefault(); }}
              onClick={(event) => { reset(event.currentTarget); }}
            >
              Reset
            </button>
          </span>
        )}
        {steps !== null && (
          <StepsField ref={fieldRef} model={steps} min={min} max={max} saving={savingSteps} draft={draft} onDraft={setDraft} onSave={saveSteps} />
        )}
      </div>
      {size !== null && <SizeLines model={size} options={sizes} saving={savingSize} onSave={onSaveSize} />}
    </div>
  );
}
