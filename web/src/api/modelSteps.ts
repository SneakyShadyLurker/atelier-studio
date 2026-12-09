import type { ModelStepsPutRequest, ModelStepsSettingsResponse } from '@atelier/shared';
import { queryOptions } from '@tanstack/react-query';
import { apiPath, requestJson, retryGatedQuery } from './client';

export const modelStepsKeys = {
  all: () => ['model-steps'] as const,
};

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
