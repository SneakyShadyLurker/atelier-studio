import type { Batch } from '@atelier/shared';
import { useMutationState, useQueryClient, type QueryClient } from '@tanstack/react-query';
import { clearHistory, historyKeys, type ClearScope } from '../api/history';
import { type AppView, useAtelierStore } from '../store/atelier';
import { tagHistoryPageItems, withTaggedPages, writeHistoryScope, type HistoryData } from './historyCache';
import { invalidateLibrary } from './invalidateLibrary';
import { useToastMutation } from './useToastMutation';
import { HISTORY_WRITE_MUTATION_KEY } from './historyWrites';
import { retireWork } from './workRegistry';

export interface ClearTarget {
  readonly scope: Exclude<ClearScope, { kind: 'pinned' }>;
  /** Captured with the id when a Collections row opens the confirmation. */
  readonly name?: string;
}

export function clearAllConfirmCopy(view: AppView): string {
  if (view.kind === 'unsorted') return 'Every unsorted batch moves to the Archive.';
  if (view.kind === 'collection') return 'Every batch in this collection moves to the Archive.';
  return 'Every batch in this view moves to the Archive.';
}

const clearKey = [...HISTORY_WRITE_MUTATION_KEY, 'archive-scope'] as const;

export function useClearingScopes() {
  return useMutationState({
    filters: { mutationKey: clearKey, status: 'pending' },
    select: mutation => (mutation.state.variables as ClearTarget).scope,
  });
}

function belongs(batch: Batch, scope: ClearTarget['scope']) {
  return (batch.collectionId ?? null) === (scope.kind === 'collection' ? scope.id : null);
}

// Work that starts after the request may survive it. Clear only batches
// already known in the selected scope and let the settled read reconcile
// concurrent moves, new submissions and any pages we haven't loaded.
function knownBatches(client: QueryClient, scope: ClearTarget['scope']) {
  const ids = new Set<string>();
  const other = new Set<string>();
  for (const [, data] of client.getQueriesData<HistoryData>({ queryKey: historyKeys.all() })) {
    for (const page of data?.pages ?? []) {
      for (const batch of page.items) (belongs(batch, scope) ? ids : other).add(batch.id);
    }
  }
  for (const id of other) ids.delete(id);
  return ids;
}

function removeArchived(client: QueryClient, scope: ClearTarget['scope'], before: ReadonlySet<string>) {
  const ids = knownBatches(client, scope);
  for (const id of ids) if (!before.has(id)) ids.delete(id);
  if (!ids.size) return;
  retireWork(client, ids);
  const tiles = new Set<string>();
  for (const [key, data] of client.getQueriesData<HistoryData>({ queryKey: historyKeys.all() })) {
    if (!data?.pages.some(page => page.items.some(batch => ids.has(batch.id)))) continue;
    writeHistoryScope(client, key, current => withTaggedPages(current, current.pages.map(page => {
      const items = page.items.filter(batch => {
        if (!ids.has(batch.id)) return true;
        for (const tile of batch.tiles) tiles.add(tile.id);
        return false;
      });
      return items.length === page.items.length ? page : tagHistoryPageItems(page, items);
    })));
  }
  const state = useAtelierStore.getState();
  for (const id of tiles) {
    state.clearTilePreview(id);
    state.clearTileProgress(id);
  }
  if (state.activeBatchId && ids.has(state.activeBatchId)) state.setActiveBatchId(null);
  if (state.followAnchorId && ids.has(state.followAnchorId)) state.clearFollowAnchor();
}

export function useClearAll() {
  const queryClient = useQueryClient();
  return useToastMutation({
    mutationKey: clearKey,
    mutationFn: async ({ scope }: ClearTarget) => {
      const ids = knownBatches(queryClient, scope);
      await clearHistory(scope);
      return ids;
    },
    successToast: (_, { name }) => name ? `Archived everything in ${name}` : 'Archived',
    errorFallback: "Couldn't clear history.",
    onSuccess: (ids, { scope }) => { removeArchived(queryClient, scope, ids); },
    onSettled: () => invalidateLibrary(queryClient),
  });
}
