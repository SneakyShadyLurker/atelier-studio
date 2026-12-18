import { useMutationState, useQuery } from '@tanstack/react-query';
import type { ModelStepsSettingsResponse, MossFastModeSettingsResponse } from '@atelier/shared';
import { modelStepsKeys, modelStepsOpts, mossFastModeOpts, putModelSteps, putMossFastMode } from '../api/modelSteps';
import { useOptimisticSettingsMutation, usePendingMutationKeys } from './useOptimisticMutation';

export function useModelSteps() {
  return useQuery(modelStepsOpts());
}

const setMossFastModeKey = ['moss-fast-mode', 'set'] as const;

export function useMossFastMode() {
  const settings = useQuery(mossFastModeOpts());
  const saving = useMutationState({
    filters: { mutationKey: setMossFastModeKey, status: 'pending' },
  }).length > 0;
  const setMode = useOptimisticSettingsMutation<MossFastModeSettingsResponse, boolean>({
    queryKey: modelStepsKeys.mossFastMode(),
    mutationKey: setMossFastModeKey,
    mutationFn: putMossFastMode,
    optimisticUpdate: (prev, enabled) => ({ ...prev, enabled }),
  });
  return { settings, saving, setMode };
}

interface SetModelStepsVars {
  readonly modelId: string;
  /** null resets to the model default. */
  readonly steps: number | null;
}

const setModelStepsMutationKey = ['model-steps', 'set'] as const;

/**
 * Models with a save in flight. A row stays locked until its save settles, so
 * a slower earlier write cannot land last and restore a value already changed.
 */
export function usePendingModelSteps(): ReadonlySet<string> {
  return usePendingMutationKeys(setModelStepsMutationKey, 'modelId');
}

export function useSetModelSteps() {
  return useOptimisticSettingsMutation<ModelStepsSettingsResponse, SetModelStepsVars>({
    queryKey: modelStepsKeys.all(),
    mutationKey: setModelStepsMutationKey,
    mutationFn: ({ modelId, steps }) => putModelSteps(modelId, steps),
    optimisticUpdate: (prev, { modelId, steps }) => ({
      ...prev,
      // Mirrors the server: the default value is stored as no override.
      models: prev.models.map((model) => (model.modelId === modelId
        ? { ...model, steps: steps === model.defaultSteps ? null : steps }
        : model)),
    }),
  });
}
