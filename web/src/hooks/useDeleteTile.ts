// Unsorted (historyKeys.list()) is the canonical SSE channel scope — every mutation touching batch tiles must mirror the optimistic patch into Unsorted in addition to the active scope.
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { describeError } from '../lib/errorCopy';
import { deleteTile } from '../api/history';
import { useAtelierStore } from '../store/atelier';
import { historyKeys } from '../api/history';
import { findTileInCache, removeTileFromCache } from './historyCache';
import { invalidateLibrary } from './invalidateLibrary';
import {
  activeScopeKey,
  beginCanonicalMirror,
  rollbackCanonicalMirror,
  type ActiveScope,
  type HistoryData,
  type MirrorChange,
  type ScopeSnapshot,
} from './scopedHistoryMutation';
import { useArchiveUndoToast, type FocusRestored } from './useArchiveUndoToast';
import { useCancel } from './useCancel';
import { HISTORY_WRITE_MUTATION_KEY } from './historyWrites';
import type { QueryKey } from '@tanstack/react-query';

interface DeleteTileInput {
  batchId: string;
  tileId: string;
  intent?: 'archive' | 'dismiss';
}

interface MutationContext {
  readonly activeKey: QueryKey;
  readonly batchId: string;
  readonly change: MirrorChange;
  readonly keys: readonly QueryKey[];
  readonly snapshots: readonly ScopeSnapshot[];
  readonly previous: HistoryData | undefined;
  readonly wasLoading: boolean;
  // What the server archives (done tiles; failed ones are hard-deleted): the
  // exact set an Undo may restore.
  readonly archivedTileIds: readonly string[];
}

export function useDeleteTile(scope: Partial<ActiveScope> = {}, focusRestored?: FocusRestored) {
  const queryClient = useQueryClient();
  const addToast = useAtelierStore((state) => state.addToast);
  const closeLightbox = useAtelierStore((state) => state.closeLightbox);
  const clearTilePreview = useAtelierStore((state) => state.clearTilePreview);
  const clearTileProgress = useAtelierStore((state) => state.clearTileProgress);
  const activeKey = activeScopeKey(scope);
  const { cancelTile } = useCancel(scope);
  const toastArchived = useArchiveUndoToast(focusRestored);
  return useMutation({
    mutationKey: HISTORY_WRITE_MUTATION_KEY,
    mutationFn: async ({ batchId, tileId }: DeleteTileInput): Promise<void> => {
      const cached = findTileInCache(queryClient, activeKey, batchId, tileId);
      if (cached?.status === 'loading') {
        await cancelTile(batchId, tileId);
        return;
      }
      await deleteTile(batchId, tileId);
    },
    onMutate: async (input): Promise<MutationContext> => {
      const cached = findTileInCache(queryClient, activeKey, input.batchId, input.tileId);
      const wasLoading = cached?.status === 'loading';
      if (wasLoading) {
        // Match the v5 contract (cancel-before-snapshot) on the loading
        // branch too. Without this, an in-flight refetch landing between
        // here and `useCancel.onMutate`'s own cancelQueries can resurrect
        // the optimistically-removed tile before the server delete lands.
        await queryClient.cancelQueries({ queryKey: historyKeys.all() });
        return { activeKey, batchId: input.batchId, change: { kind: 'removeTile', tileId: input.tileId }, keys: [activeKey], snapshots: [], previous: undefined, wasLoading, archivedTileIds: [] };
      }
      const mirror = await beginCanonicalMirror(queryClient, activeKey, input.batchId, { kind: 'removeTile', tileId: input.tileId });
      for (const key of mirror.keys) removeTileFromCache(queryClient, key, input.batchId, input.tileId);
      // Drops a possible in-flight preview entry. Same rationale as
      // useDeleteBatch — closes the partial-arrives-after-remove gap.
      clearTilePreview(input.tileId);
      clearTileProgress(input.tileId);
      return { ...mirror, wasLoading, archivedTileIds: cached?.status === 'done' ? [input.tileId] : [] };
    },
    onSuccess: (_data, input, context) => {
      if (context.wasLoading) {
        closeLightbox();
        addToast('Image canceled');
        return;
      }
      closeLightbox();
      toastArchived(input.intent === 'dismiss' ? 'Dismissed' : 'Archived', context.archivedTileIds);
    },
    onError: (error, _input, context) => {
      if (context?.wasLoading) return;
      if (context) rollbackCanonicalMirror(queryClient, context);
      addToast(describeError(error, "Couldn't delete that."), 'error');
    },
    onSettled: async () => {
      await invalidateLibrary(queryClient);
    },
  });
}
