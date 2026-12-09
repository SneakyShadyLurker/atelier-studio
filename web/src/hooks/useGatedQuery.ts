import { useQuery, type QueryKey, type UseQueryOptions, type UseQueryResult } from '@tanstack/react-query';
import { ApiError } from '../api/client';

export interface GatedQueryResult<TData> {
  readonly enabled: boolean;
  readonly gated: boolean;
  readonly data: TData | undefined;
  readonly isLoading: boolean;
  readonly isError: boolean;
  readonly refetch: UseQueryResult<TData>['refetch'];
}

/**
 * Wraps a feature-gated query where a leak-safe 404 means the feature is off
 * for the signed-in user rather than an error.
 */
export function useGatedQuery<TData, TQueryKey extends QueryKey = QueryKey>(
  options: UseQueryOptions<TData, Error, TData, TQueryKey>,
): GatedQueryResult<TData> {
  const q = useQuery(options);
  const gated = q.error instanceof ApiError && q.error.status === 404;
  return {
    enabled: q.isSuccess && !gated,
    gated,
    data: q.data,
    isLoading: q.isLoading,
    isError: q.isError && !gated,
    refetch: q.refetch,
  };
}
