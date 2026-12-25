import type { ByokKeyStatus, ByokProvider } from '@atelier/shared';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { byokKeys, deleteKey } from '../api/keys';
import { invalidateByokStatus } from './invalidateByokStatus';

export function useDeleteKey(provider: ByokProvider) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: () => deleteKey(provider),
    onSuccess: () => {
      // Settings shows the key gone even if the re-read fails.
      queryClient.setQueryData<ByokKeyStatus>(byokKeys.status(provider), { present: false });
      invalidateByokStatus(queryClient, provider);
    },
  });
}
