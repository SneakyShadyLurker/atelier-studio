import type {
  ConflictingPair,
  LibraryDiagnosisEntry,
  LibraryDiagnosisResponse,
} from '@atelier/shared';
import { DIAGNOSIS_VERSION, DIAGNOSIS_VERSION_HEADER } from '@atelier/shared';
import { ConflictingPairSchema, LibraryDiagnosisEntrySchema, LibraryDiagnosisResponseSchema } from '@atelier/shared/wire-schemas';
import { queryOptions } from '@tanstack/react-query';
import { requestJsonValidated, retryQuery } from './client';

export const libraryDiagnosisKeys = {
  all: () => ['libraryDiagnosis'] as const,
  current: () => [...libraryDiagnosisKeys.all(), 'current'] as const,
};

export const libraryDiagnosisOpts = (enabled = true) =>
  queryOptions({
    queryKey: libraryDiagnosisKeys.current(),
    queryFn: ({ signal }) => fetchLibraryDiagnosis(signal),
    enabled,
    staleTime: 30_000,
    retry: retryQuery,
  });

function fetchLibraryDiagnosis(signal?: AbortSignal): Promise<LibraryDiagnosisResponse> {
  return requestJsonValidated(
    '/prompts/library-diagnosis',
    {
      method: 'POST',
      headers: { [DIAGNOSIS_VERSION_HEADER]: DIAGNOSIS_VERSION },
      ...(signal ? { signal } : {}),
    },
    isLibraryDiagnosisResponse,
    'invalid library-diagnosis response shape',
  );
}

export function isConflictingPair(value: unknown): value is ConflictingPair {
  return ConflictingPairSchema.safeParse(value).success;
}

export function isLibraryDiagnosisEntry(value: unknown): value is LibraryDiagnosisEntry {
  return LibraryDiagnosisEntrySchema.safeParse(value).success;
}

export function isLibraryDiagnosisResponse(value: unknown): value is LibraryDiagnosisResponse {
  return LibraryDiagnosisResponseSchema.safeParse(value).success;
}
