import type { ByokProvider } from '@atelier/shared';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { byokKeys, putKey } from '../api/keys';
import { invalidateByokStatus } from './invalidateByokStatus';

export function useSetKey(provider: ByokProvider) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (key: string) => putKey(provider, key),
    onSuccess: (status) => {
      // The answer is the new status: Settings shows it even if the re-read fails.
      queryClient.setQueryData(byokKeys.status(provider), status);
      invalidateByokStatus(queryClient, provider);
    },
  });
}
