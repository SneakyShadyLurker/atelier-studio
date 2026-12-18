import type { ModelStepsPutRequest, ModelStepsSettingsResponse, MossFastModePutRequest, MossFastModeSettingsResponse } from '@atelier/shared';
import { queryOptions } from '@tanstack/react-query';
import { apiPath, requestJson, retryGatedQuery } from './client';

export const modelStepsKeys = {
  all: () => ['model-steps'] as const,
  mossFastMode: () => ['moss-fast-mode'] as const,
};

// Keep switch responses separate so overlapping step saves cannot overwrite them.
export const mossFastModeOpts = () =>
  queryOptions({
    queryKey: modelStepsKeys.mossFastMode(),
    queryFn: () => requestJson<MossFastModeSettingsResponse>('/settings/moss-fast-mode'),
    retry: retryGatedQuery,
  });

export function putMossFastMode(enabled: boolean): Promise<MossFastModeSettingsResponse> {
  const body: MossFastModePutRequest = { enabled };
  return requestJson<MossFastModeSettingsResponse>('/settings/moss-fast-mode', {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });
}

export const modelStepsOpts = () =>
  queryOptions({
    queryKey: modelStepsKeys.all(),
    queryFn: () => requestJson<ModelStepsSettingsResponse>('/settings/model-steps'),
    retry: retryGatedQuery,
  });

/** null resets the model to its default step count. */
export function putModelSteps(modelId: string, steps: number | null): Promise<ModelStepsSettingsResponse> {
  const body: ModelStepsPutRequest = { steps };
  return requestJson<ModelStepsSettingsResponse>(
    apiPath('/settings/model-steps/:modelId', { modelId }),
    {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    },
  );
}
