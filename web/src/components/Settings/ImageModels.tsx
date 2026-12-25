import { MOSS_FAST_MODE_STEPS } from '@atelier/shared';
import { describeError } from '../../lib/errorCopy';
import { useAtelierStore } from '../../store/atelier';
import { useModels } from '../../hooks/useModels';
import { useModelResolution, usePendingModelResolution, useSetModelResolution } from '../../hooks/useModelResolution';
import { useModelSteps, useMossFastMode, usePendingModelSteps, useSetModelSteps } from '../../hooks/useModelSteps';
import { ErrorState, LoadingState, StateView } from '../StateView';
import { Switch } from '../Switch';
import GoogleKey from './GoogleKey';
import { ModelEntry } from './ModelEntry';
import { mergeModelSettings } from './modelSettings';
import { SettingsPanel, SettingsRow } from './parts';
import parts from './parts.module.css';

/** What a person sets for the image models: the key that unlocks some, then steps and sizes. */
export default function ImageModels() {
  const inventory = useModels();
  const keyed = inventory.data?.filter((model) => model.pool === 'byok');
  // The key does not depend on the model list: only a list that names no
  // model for it hides the panel, never one that is loading or failed.
  const withKey = keyed === undefined || keyed.length > 0;
  return (
    <>
      {withKey && <GoogleKey models={(keyed ?? []).map((model) => model.name)} />}
      <LocalModels alone={!withKey} />
    </>
  );
}

/** Steps and sizes per model; `alone` when nothing else is on the page to stand for it. */
function LocalModels({ alone }: { readonly alone: boolean }) {
  const steps = useModelSteps();
  const sizes = useModelResolution();
  const setSteps = useSetModelSteps();
  const setSize = useSetModelResolution();
  const savingSteps = usePendingModelSteps();
  const savingSize = usePendingModelResolution();
  const fastMode = useMossFastMode();
  const addToast = useAtelierStore((state) => state.addToast);

  // One reveal: a model's lines come from two answers, and entries that grew
  // when the second one landed would move the rows below them.
  const reads = [steps, sizes, fastMode.settings];
  if (reads.some((read) => read.isPending)) return <LoadingState label="Loading settings" />;

  const models = mergeModelSettings(steps.data, sizes.data);
  const withFastMode = fastMode.settings.data?.available === true;
  const failed = reads.filter((read) => read.data === undefined);
  const retry = () => { for (const read of failed) void read.refetch(); };

  if (models.length === 0 && !withFastMode) {
    if (failed.length > 0) return <ErrorState message="Couldn’t load the settings of the local models." onRetry={retry} />;
    return alone ? (
      <StateView
        art="empty-settings"
        title="No settings for this setup"
        body="Steps and sizes appear here once a model that uses them is installed."
      />
    ) : null;
  }

  const fail = (fallback: string) => (error: unknown) => {
    addToast(describeError(error, fallback), 'error');
    return false;
  };

  return (
    <SettingsPanel label="Local models" note="More steps and larger sizes take longer. Changes apply to your next pictures.">
      {failed.length > 0 && (
        <p className={parts.note} role="status">
          Some settings couldn’t be loaded.{' '}
          <button type="button" className={parts.textAction} onClick={retry}>Retry</button>
        </p>
      )}
      {withFastMode && (
        <SettingsRow
          label="MOSS fast mode"
          description={`Caps the MOSS models at ${MOSS_FAST_MODE_STEPS} steps. Your counts below stay saved.`}
        >
          <Switch
            checked={fastMode.settings.data?.enabled === true}
            ariaLabel="MOSS fast mode"
            busy={fastMode.saving}
            onChange={(next) => { fastMode.setMode.mutateAsync(next).catch(fail("Couldn't save MOSS fast mode.")); }}
          />
        </SettingsRow>
      )}
      {models.map((model) => (
        <ModelEntry
          key={model.modelId}
          model={model}
          min={steps.data?.min ?? 1}
          max={steps.data?.max ?? 1}
          sizes={sizes.data?.options ?? []}
          complete={steps.data !== undefined && sizes.data !== undefined}
          savingSteps={savingSteps.has(model.modelId)}
          savingSize={savingSize.has(model.modelId)}
          // mutateAsync, not mutate's per-call onError: a second entry's save
          // replaces mutate's callbacks, which silenced the first one's failure.
          onSaveSteps={(next) => setSteps.mutateAsync({ modelId: model.modelId, steps: next })
            .then(() => true, fail("Couldn't save the model steps."))}
          onSaveSize={(update) => {
            setSize.mutateAsync({ modelId: model.modelId, update }).catch(fail("Couldn't save the size."));
          }}
        />
      ))}
    </SettingsPanel>
  );
}
