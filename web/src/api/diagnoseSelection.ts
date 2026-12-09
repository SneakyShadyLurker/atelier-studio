import type { DiagnoseSelectionRequest, DiagnoseSelectionResponse } from '@atelier/shared';
import { keepPreviousData, queryOptions } from '@tanstack/react-query';
import { DiagnoseSelectionResponseSchema } from '@atelier/shared/prompt-tool-schemas';
import { requestJsonValidated } from './client';

function isDiagnoseSelectionResponse(value: unknown): value is DiagnoseSelectionResponse {
  return DiagnoseSelectionResponseSchema.safeParse(value).success;
}

// Live SAT recheck against the user's current bundle selection.
// Server-side counterpart: api/src/routes/prompts/diagnoseSelection.ts.
// Plain JSON, no SSE — the SAT walk is in-process and fast (no LLM call).
export async function diagnoseSelection(
  body: DiagnoseSelectionRequest,
  signal?: AbortSignal,
): Promise<DiagnoseSelectionResponse> {
  return requestJsonValidated(
    '/prompts/dimensions/diagnose-selection',
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
      ...(signal ? { signal } : {}),
    },
    isDiagnoseSelectionResponse,
    'invalid diagnose-selection response shape',
  );
}

const diagnoseSelectionKeys = {
  all: () => ['dim-diagnose'] as const,
  detail: (proposalId: string, acceptedBundleKeys: readonly string[]) =>
    [...diagnoseSelectionKeys.all(), proposalId, acceptedBundleKeys] as const,
};

export function diagnoseSelectionOpts(
  proposalId: string,
  acceptedBundleKeys: readonly string[],
  enabled: boolean,
) {
  return queryOptions({
    queryKey: diagnoseSelectionKeys.detail(proposalId, acceptedBundleKeys),
    queryFn: ({ signal }) => diagnoseSelection({ proposalId, acceptedBundleKeys }, signal),
    enabled,
    placeholderData: keepPreviousData,
    staleTime: 1_000,
    // No retry — diagnose is a server-side SAT call; if it fails, the user can
    // still hit Apply and fall back to the apply-422 inline controls.
    retry: false,
  });
}
