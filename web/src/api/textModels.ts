import type { TextModelsResponse, TextModelTaskPutRequest, TextUserTask } from '@atelier/shared';
import { queryOptions } from '@tanstack/react-query';
import { apiPath, requestJson, retryGatedQuery } from './client';

// Not persisted: `shouldDehydrateQuery` (lib/persister.ts) keeps only its own
// key families, and model `status` is live data.
export const textModelKeys = {
  all: () => ['text-models'] as const,
};

export const textModelsOpts = () =>
  queryOptions({
    queryKey: textModelKeys.all(),
    queryFn: () => requestJson<TextModelsResponse>('/text-models'),
    // Model `status` comes from the server's 60s availability poller; refetch
    // on the same cadence so offline marks track actual routing.
    staleTime: 60_000,
    refetchInterval: 60_000,
    retry: retryGatedQuery,
  });

export function putTaskPick(task: TextUserTask, { modelId, effort }: TextModelTaskPutRequest): Promise<TextModelsResponse> {
  return requestJson<TextModelsResponse>(apiPath('/text-models/tasks/:task', { task }), {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(effort === undefined ? { modelId } : { modelId, effort }),
  });
}
