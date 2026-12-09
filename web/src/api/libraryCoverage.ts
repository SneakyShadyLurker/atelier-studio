import type { LibraryCoverageResponse } from '@atelier/shared';
import { LibraryCoverageResponseSchema } from '@atelier/shared/wire-schemas';
import { queryOptions } from '@tanstack/react-query';
import { requestJsonValidated, retryQuery } from './client';

export const libraryCoverageKeys = {
  all: () => ['libraryCoverage'] as const,
  current: () => [...libraryCoverageKeys.all(), 'current'] as const,
};

export const libraryCoverageOpts = (enabled = true) =>
  queryOptions({
    queryKey: libraryCoverageKeys.current(),
    queryFn: ({ signal }) => fetchLibraryCoverage(signal),
    enabled,
    staleTime: 30_000,
    retry: retryQuery,
  });

function fetchLibraryCoverage(signal?: AbortSignal): Promise<LibraryCoverageResponse> {
  return requestJsonValidated(
    '/prompts/library-coverage',
    { method: 'POST', ...(signal ? { signal } : {}) },
    isLibraryCoverageResponse,
    'invalid library-coverage response shape',
  );
}

export function isLibraryCoverageResponse(value: unknown): value is LibraryCoverageResponse {
  return LibraryCoverageResponseSchema.safeParse(value).success;
}
