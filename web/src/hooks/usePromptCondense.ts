import { useMutationState, useQuery } from '@tanstack/react-query';
import type { PromptCondenseSettingsResponse } from '@atelier/shared';
import { promptCondenseKeys, promptCondenseOpts, putPromptCondense } from '../api/promptCondense';
import { useOptimisticSettingsMutation } from './useOptimisticMutation';

export function usePromptCondense() {
  return useQuery(promptCondenseOpts());
}

const setPromptCondenseMutationKey = ['prompt-condense', 'set'] as const;

/**
 * True while a save is in flight. The switch stays locked until it settles,
 * so a slower earlier write cannot land last and restore a value already changed.
 */
export function usePendingPromptCondense(): boolean {
  return useMutationState({
    filters: { mutationKey: setPromptCondenseMutationKey, status: 'pending' },
  }).length > 0;
}

export function useSetPromptCondense() {
  return useOptimisticSettingsMutation<PromptCondenseSettingsResponse, boolean>({
    queryKey: promptCondenseKeys.all(),
    mutationKey: setPromptCondenseMutationKey,
    mutationFn: (enabled) => putPromptCondense(enabled),
    optimisticUpdate: (prev, enabled) => ({ ...prev, enabled }),
  });
}
