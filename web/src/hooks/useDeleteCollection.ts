import { useQueryClient } from '@tanstack/react-query';
import { deleteCollection } from '../api/collections';
import { collectionFallbackView, useAtelierStore, viewCollectionId } from '../store/atelier';
import { replaceUrlState } from '../store/urlState';
import { invalidateLibrary } from './invalidateLibrary';
import { useToastMutation } from './useToastMutation';
import { HISTORY_WRITE_MUTATION_KEY } from './historyWrites';

export function useDeleteCollection() {
  const queryClient = useQueryClient();
  return useToastMutation({
    mutationKey: HISTORY_WRITE_MUTATION_KEY,
    mutationFn: ({ id }: { id: string }) => deleteCollection(id),
    errorFallback: "Couldn't delete that collection.",
    onSuccess: async (_data, input) => {
      const state = useAtelierStore.getState();
      if (viewCollectionId(state.view) === input.id) {
        replaceUrlState(collectionFallbackView(state.view), '');
      }
      await invalidateLibrary(queryClient);
    },
  });
}
