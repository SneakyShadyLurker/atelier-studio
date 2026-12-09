import type { PromptCondensePutRequest, PromptCondenseSettingsResponse } from '@atelier/shared';
import { queryOptions } from '@tanstack/react-query';
import { requestJson, retryGatedQuery } from './client';

export const promptCondenseKeys = {
  all: () => ['prompt-condense'] as const,
};

export const promptCondenseOpts = () =>
  queryOptions({
    queryKey: promptCondenseKeys.all(),
    queryFn: () => requestJson<PromptCondenseSettingsResponse>('/settings/prompt-condense'),
    retry: retryGatedQuery,
  });

export function putPromptCondense(enabled: boolean): Promise<PromptCondenseSettingsResponse> {
  const body: PromptCondensePutRequest = { enabled };
  return requestJson<PromptCondenseSettingsResponse>('/settings/prompt-condense', {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });
}
