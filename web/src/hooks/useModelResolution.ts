import { useQuery } from '@tanstack/react-query';
import type {
  ModelResolutionPutRequest,
  ModelResolutionSetting,
  ModelResolutionSettingsResponse,
  RenderResolution,
} from '@atelier/shared';
import { modelResolutionKeys, modelResolutionOpts, putModelResolution } from '../api/modelResolution';
import { useOptimisticSettingsMutation, usePendingMutationKeys } from './useOptimisticMutation';

export function useModelResolution() {
  return useQuery(modelResolutionOpts());
}

interface SetModelResolutionVars {
  readonly modelId: string;
  /** Per mode: null resets to the default, an absent key leaves it unchanged; likewise `downscale`. */
  readonly update: ModelResolutionPutRequest;
}

const setModelResolutionMutationKey = ['model-resolution', 'set'] as const;

/**
 * Models with a save in flight. A row stays locked until its save settles, so
 * a slower earlier write cannot land last and restore a value already changed.
 */
export function usePendingModelResolution(): ReadonlySet<string> {
  return usePendingMutationKeys(setModelResolutionMutationKey, 'modelId');
}

// Mirrors the server: the default value is stored as no override.
function applied(
  value: RenderResolution | null | undefined,
  current: RenderResolution | null,
  fallback: RenderResolution | null,
): RenderResolution | null {
  if (value === undefined) return current;
  return value === fallback ? null : value;
}

function optimistic(model: ModelResolutionSetting, update: ModelResolutionPutRequest): ModelResolutionSetting {
  return {
    ...model,
    textToImage: applied(update.textToImage, model.textToImage, model.defaultTextToImage),
    reference: applied(update.reference, model.reference, model.defaultReference),
    downscale: model.outputLongEdge !== null && (update.downscale ?? model.downscale),
  };
}

export function useSetModelResolution() {
  return useOptimisticSettingsMutation<ModelResolutionSettingsResponse, SetModelResolutionVars>({
    queryKey: modelResolutionKeys.all(),
    mutationKey: setModelResolutionMutationKey,
    mutationFn: ({ modelId, update }) => putModelResolution(modelId, update),
    optimisticUpdate: (prev, { modelId, update }) => ({
      ...prev,
      models: prev.models.map((model) => (model.modelId === modelId ? optimistic(model, update) : model)),
    }),
  });
}
