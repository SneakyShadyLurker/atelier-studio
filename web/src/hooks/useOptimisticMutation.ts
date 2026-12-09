import {
  useMutation,
  useMutationState,
  useQueryClient,
  type MutationKey,
  type QueryKey,
} from '@tanstack/react-query';
import { isRecord } from '../lib/guards';

export interface OptimisticSettingsMutationOptions<TData, TVars> {
  readonly queryKey: QueryKey;
  readonly mutationKey: MutationKey;
  readonly mutationFn: (vars: TVars) => Promise<TData>;
  readonly optimisticUpdate: (prev: TData, vars: TVars) => TData;
}

/**
 * Shared optimistic-settings write lifecycle: cancel active refetches, patch
 * the cached settings snapshot optimistically, replace with the server reply on
 * success, roll back on error, and invalidate on settle.
 */
export function useOptimisticSettingsMutation<TData, TVars>(
  options: OptimisticSettingsMutationOptions<TData, TVars>,
) {
  const { queryKey, mutationKey, mutationFn, optimisticUpdate } = options;
  const queryClient = useQueryClient();
  return useMutation<TData, Error, TVars, { readonly prev: TData | undefined }>({
    mutationKey,
    mutationFn,
    onMutate: async (vars) => {
      await queryClient.cancelQueries({ queryKey });
      const prev = queryClient.getQueryData<TData>(queryKey);
      if (prev !== undefined) {
        queryClient.setQueryData<TData>(queryKey, optimisticUpdate(prev, vars));
      }
      return { prev };
    },
    onSuccess: (response) => {
      queryClient.setQueryData(queryKey, response);
    },
    onError: (_error, _vars, ctx) => {
      if (ctx?.prev !== undefined) queryClient.setQueryData(queryKey, ctx.prev);
    },
    onSettled: () => queryClient.invalidateQueries({ queryKey }),
  });
}

/**
 * Set of entity keys currently saved in flight for a keyed optimistic settings
 * mutation, so individual rows stay locked until their own write settles.
 */
export function usePendingMutationKeys<TKey extends string = string>(
  mutationKey: MutationKey,
  field: string,
): ReadonlySet<TKey> {
  const keys = useMutationState<TKey | undefined>({
    filters: { mutationKey, status: 'pending' },
    select: (mutation) => {
      const vars = mutation.state.variables;
      if (!isRecord(vars)) return undefined;
      const value = vars[field];
      return typeof value === 'string' ? (value as TKey) : undefined;
    },
  });
  return new Set(keys.filter((key): key is TKey => key !== undefined));
}
