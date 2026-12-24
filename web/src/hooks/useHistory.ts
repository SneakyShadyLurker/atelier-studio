import { useCallback, useMemo } from 'react';
import { useInfiniteQuery, useIsRestoring } from '@tanstack/react-query';
import type { Batch } from '@atelier/shared';
import { historyOpts } from '../api/history';
import { isFeedView } from '../lib/viewChrome';
import type { AppView } from '../store/atelier';
import { useCollections } from './useCollections';
import { useHistoryRefresh } from './useHistoryRefresh';

export function useHistory(view: AppView = { kind: 'unsorted' }, q = '', keepDraftAvailable = false) {
  // The feed query only backs feed views. For non-feed views (Prompt Library,
  // Archive) `applyHistoryScopeParams` emits no collectionId filter, so the
  // request would resolve to EVERY collection's batches. Left enabled, that
  // unscoped result becomes the keepPreviousData placeholder when the user
  // returns to the Unsorted feed — flashing collection content under Unsorted
  // until the correctly-scoped fetch lands. Gate it off so the feed observer
  // only ever holds genuine feed-scope data.
  const feedView = isFeedView(view);
  const isCollectionView = view.kind === 'collection';
  const collectionsQuery = useCollections({ enabled: isCollectionView });
  const isValidCollectionId = isCollectionView
    ? collectionsQuery.data?.items.some((collection) => collection.id === view.id) ?? false
    : true;
  const enabled = feedView && (!isCollectionView || (collectionsQuery.isSuccess && isValidCollectionId));
  const query = useInfiniteQuery(historyOpts(view, q, enabled));
  // A persisted-cache restore holds every query pending and idle, and a
  // collection scope waits idle for the collection list that validates it:
  // neither is "no history yet", so both count as loading. A scope that can
  // never load (a stale collection id, a non-feed view) does not.
  const isRestoring = useIsRestoring();
  const awaitingScope = isCollectionView && collectionsQuery.isPending;
  const isPaused = query.isPaused || (awaitingScope && collectionsQuery.isPaused);
  // A paused request can hold the previous collection indefinitely. Retry
  // after failure can bring it back briefly and make the focused draft inert.
  // Keep the placeholder only for the ordinary first read of a new scope.
  const hidePlaceholder = keepDraftAvailable && query.isPlaceholderData && (isPaused || query.isFetched);
  const data = hidePlaceholder ? undefined : query.data;
  const isLoading = query.isLoading || (query.isPending && (isRestoring || awaitingScope));
  const refresh = useHistoryRefresh(view, q, query.data, enabled && !query.isPlaceholderData);

  // THE ordering boundary. Wire + cache are `created_at DESC` (newest first) and
  // the cursor paginates backwards through that; the FEED reads the other way —
  // oldest at the top, newest against the bottom composer, so a queued burst
  // grows downward from the batch currently generating. Flip once here rather
  // than in the cache: the server ordering and cursor stay untouched, a new
  // batch becomes an APPEND and an older page becomes a PREPEND, which is
  // exactly the shape `anchorTo: 'end'` + `followOnAppend` are built for.
  // Everything downstream of this line is oldest-first.
  //
  // Memoized against `query.data` so the array's reference stays stable across
  // renders that didn't change history. Without this, every App.tsx render
  // allocates a fresh `batches` array — Canvas, Sidebar, useKeyboard, and
  // Lightbox all see new prop refs and re-run effects / re-bind listeners on
  // every SSE tile event during a generation. `flatMap` already returns a fresh
  // array, so reversing it in place is safe.
  const batches = useMemo<readonly Batch[]>(
    () => (data?.pages.flatMap((page) => page.items) ?? []).reverse(),
    [data],
  );

  const { refetch: refetchHistory } = query;
  const { refetch: refetchActive, isError: isRefreshError } = refresh;
  const refetch = useCallback<typeof refetchHistory>(async (options) => {
    // Manual Retry retains the authoritative history refetch and its result
    // contract. Refresh then rechecks current targets, so jobs completed by
    // that GET clear the refresh failure without another POST.
    const result = await refetchHistory(options);
    if (isRefreshError) await refetchActive(options);
    return result;
  }, [refetchHistory, isRefreshError, refetchActive]);

  return {
    batches,
    isError: query.isError || refresh.isError,
    error: query.error ?? refresh.error,
    hasNextPage: !hidePlaceholder && query.hasNextPage,
    // isLoading is true only while no data or error exists yet: a cold
    // load, a persisted-cache restore, or a collection scope awaiting its
    // list. With keepPreviousData a scope/search switch keeps the prior
    // results visible (isPlaceholderData), so it never shows the plate.
    isLoading: isLoading || hidePlaceholder,
    isPaused,
    isPlaceholderData: query.isPlaceholderData && !hidePlaceholder,
    // Returning after a Restore can expose a cached empty page before
    // the first fresh read. Only track its refresh while the feed is empty.
    refreshingEmpty: !batches.length && query.isRefetching,
    // `isFetching` is deliberately not exposed: TanStack tracks the result
    // fields a component reads, and nothing reads it, so exposing it would
    // re-render the app root on every history fetch start and end.
    isFetchingNextPage: query.isFetchingNextPage,
    isFetchNextPageError: query.isFetchNextPageError,
    fetchNextPage: query.fetchNextPage,
    refetch,
  };
}
