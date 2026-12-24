import { useEffect, useEffectEvent, useLayoutEffect } from 'react';
import {
  APP_VIEW_ARCHIVE,
  APP_VIEW_COLLECTIONS,
  APP_VIEW_PINNED,
  APP_VIEW_PROMPTS,
  APP_VIEW_TEXT_MODELS,
  APP_VIEW_UNSORTED,
  appViewEquals,
  archiveCollectionView,
  archivePinnedView,
  archiveUnsortedView,
  collectionFallbackView,
  collectionView,
  type AppView,
  useAtelierStore,
  viewCollectionId,
} from './atelier';
import type { ReaderHandoff } from '../lib/readerPosition';
import { isFeedView } from '../lib/viewChrome';
import { useCollections } from '../hooks/useCollections';
import { MAX_HISTORY_Q_LEN } from '@atelier/shared';

function normalizeQ(value: string | null): string {
  if (!value) return '';
  return value.slice(0, MAX_HISTORY_Q_LEN);
}

function readScope(params: URLSearchParams): { view: AppView; q: string } {
  const q = normalizeQ(params.get('q'));
  const view = params.get('view');
  const collectionId = params.get('c');
  if (view === 'archive') {
    if (collectionId) return { view: archiveCollectionView(collectionId), q };
    const archive = params.get('archive');
    if (archive === 'unsorted') return { view: archiveUnsortedView, q };
    if (archive === 'pinned') return { view: archivePinnedView, q };
    return { view: APP_VIEW_ARCHIVE, q };
  }
  if (collectionId) return { view: collectionView(collectionId), q };
  if (view === 'pinned') return { view: APP_VIEW_PINNED, q };
  if (view === 'collections') return { view: APP_VIEW_COLLECTIONS, q: '' };
  if (view === 'prompts') return { view: APP_VIEW_PROMPTS, q };
  if (view === 'text-models') return { view: APP_VIEW_TEXT_MODELS, q };
  // ?view=history is a removed vestigial global feed — fall through to the
  // default Unsorted view rather than reviving an unscoped, no-UI variant.
  return { view: APP_VIEW_UNSORTED, q };
}

export function parseUrlState(params: URLSearchParams): { view: AppView; q: string; lineup?: true } {
  const route = readScope(params);
  return isFeedView(route.view) && params.get('layout') === 'lines' ? { ...route, lineup: true } : route;
}

export function serializeUrlState(view: AppView, q: string, lineup = false): string {
  const params = new URLSearchParams();
  if (view.kind === 'archive') {
    params.set('view', 'archive');
    if (view.scope.kind === 'collection') params.set('c', view.scope.id);
    else if (view.scope.kind === 'unsorted') params.set('archive', 'unsorted');
    else if (view.scope.kind === 'pinned') params.set('archive', 'pinned');
  }
  if (view.kind === 'pinned') params.set('view', 'pinned');
  if (view.kind === 'collections') params.set('view', 'collections');
  if (view.kind === 'prompts') params.set('view', 'prompts');
  if (view.kind === 'text-models') params.set('view', 'text-models');
  if (view.kind === 'collection') params.set('c', view.id);
  const normalizedQ = normalizeQ(q).trim();
  if (normalizedQ) params.set('q', normalizedQ);
  if (lineup && isFeedView(view)) params.set('layout', 'lines');
  const serialized = params.toString();
  return serialized ? `?${serialized}` : '';
}

function urlForState(view: AppView, q: string, lineup: boolean): string {
  const search = serializeUrlState(view, q, lineup);
  return `${window.location.pathname}${search}${window.location.hash}`;
}

function currentUrl(): string {
  return `${window.location.pathname}${window.location.search}${window.location.hash}`;
}

export function replaceUrlState(view: AppView, q: string, lineup = false): void {
  window.history.replaceState({}, '', urlForState(view, q, lineup));
  useAtelierStore.getState().navigate(view, normalizeQ(q), lineup);
}

/** Keep the chosen row on the departing entry, without putting picture
 * identifiers in the URL or adding history entries while scrolling. */
export function saveLineupChoice(batchId: string, tileId: string) {
  window.history.replaceState({ batchId, tileId }, '', currentUrl());
}

function applyUrlToStore(zoetrope: boolean, reader?: ReaderHandoff): void {
  const next = parseUrlState(new URLSearchParams(window.location.search));
  const view = next.view.kind === 'collections' && !zoetrope ? APP_VIEW_UNSORTED : next.view;
  const lines = zoetrope && next.lineup === true;
  const place: unknown = window.history.state;
  if (lines && place && typeof place === 'object' && 'batchId' in place && 'tileId' in place
    && typeof place.batchId === 'string' && typeof place.tileId === 'string') {
    reader?.save({ view, q: next.q, batchId: place.batchId, tileId: place.tileId, top: 14 });
  }
  window.history.replaceState(lines ? place : {}, '', urlForState(view, next.q, lines));
  useAtelierStore.getState().navigate(view, next.q, lines);
}

/**
 * `promptsGated`: the server answered 404 for the Prompt Library, so its URL
 * falls back to Unsorted. Text models opens for every signed-in person.
 */
export function useUrlState(promptsGated = false, zoetrope = false, reader?: ReaderHandoff): void {
  const view = useAtelierStore((state) => state.view);
  const referencedCollectionId = viewCollectionId(view);
  const collectionsQuery = useCollections({ enabled: referencedCollectionId !== null });
  const {
    data: collectionsData,
    isFetchedAfterMount,
    isSuccess: collectionsLoaded,
    refetch: refetchCollections,
  } = collectionsQuery;

  const restore = useEffectEvent(() => { applyUrlToStore(zoetrope, reader); });
  useLayoutEffect(() => {
    restore();

    const unsubscribe = useAtelierStore.subscribe((state, prevState) => {
      const viewChanged = !appViewEquals(state.view, prevState.view) || state.lineup !== prevState.lineup;
      if (!viewChanged && state.q === prevState.q) return;
      const url = urlForState(state.view, state.q, state.lineup);
      if (url === currentUrl()) return;
      // A view change is a navigation (back-able). A q-only change is
      // live-search filtering bound to the store per keystroke — collapse
      // it into the current history entry so Back isn't flooded one entry
      // per typed character (mirrors the orphan-recovery replaceState path).
      if (viewChanged) window.history.pushState({}, '', url);
      else window.history.replaceState({}, '', url);
    });

    const onPopState = () => {
      restore();
    };
    window.addEventListener('popstate', onPopState);
    return () => {
      unsubscribe();
      window.removeEventListener('popstate', onPopState);
    };
  }, []);

  useEffect(() => {
    if (view.kind === 'prompts' && promptsGated) replaceUrlState(APP_VIEW_UNSORTED, '');
  }, [promptsGated, view.kind]);

  useEffect(() => {
    if (referencedCollectionId === null || !collectionsLoaded) return;
    const exists = collectionsData.items.some((collection) => collection.id === referencedCollectionId);
    if (exists) return;
    if (!isFetchedAfterMount) {
      void refetchCollections();
      return;
    }
    // Orphan recovery: when the referenced collection no longer exists,
    // archive-collection routes fall back to archive-all (FK SET NULL has
    // already moved the batches to archive-unsorted, but archive-all is the
    // safer "home" landing). Non-archive collection routes fall back to
    // Unsorted, the global home view.
    replaceUrlState(collectionFallbackView(view), '');
  }, [
    collectionsData,
    collectionsLoaded,
    isFetchedAfterMount,
    referencedCollectionId,
    refetchCollections,
    view,
  ]);
}
