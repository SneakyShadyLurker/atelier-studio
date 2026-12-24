import type { CollectionsResponse } from '@atelier/shared';
import { useCallback, useEffect, useRef, useState } from 'react';
import { isFeedView } from '../lib/viewChrome';
import { appViewEquals, APP_VIEW_UNSORTED, useAtelierStore, type AppView } from '../store/atelier';

export function destinationView(id: string | null): AppView {
  return id === null ? APP_VIEW_UNSORTED : { kind: 'collection', id };
}

function destinationOf(view: AppView) {
  return view.kind === 'collection' ? view.id : null;
}

interface Choice {
  view: AppView;
  id: string | null;
}

export function useDestination(enabled: boolean, collections: CollectionsResponse | undefined) {
  const view = useAtelierStore(state => state.view);
  const [choice, setChoice] = useState<Choice | null>(null);
  const notices = useRef(new Set<string>());
  // A new scope resets an override. Search and stepping through pictures
  // leave the view unchanged. Pinned is a filter, never a destination.
  if (choice && (!enabled || (isFeedView(view) && !appViewEquals(view, choice.view)))) setChoice(null);
  const wanted = enabled ? choice && appViewEquals(view, choice.view) ? choice.id : destinationOf(view) : null;
  const missing = wanted !== null && collections !== undefined && !collections.items.some(item => item.id === wanted);
  const id = missing ? null : wanted;
  const choose = useCallback((value: string) => {
    const current = useAtelierStore.getState().view;
    const selected = value || null;
    if (selected) notices.current.delete(selected);
    // Choosing the currently open scope is explicit too. An older Enhance
    // can still open another collection after this choice.
    setChoice({ view: current, id: selected });
  }, []);

  const unavailable = useCallback((requested: string) => {
    if (notices.current.has(requested)) return;
    notices.current.add(requested);
    useAtelierStore.getState().addToast('Collection unavailable. New pictures are in Unsorted.', 'soft');
  }, []);

  const changed = useCallback((requested: string | null, actual: string | null) => {
    const state = useAtelierStore.getState();
    if (actual === null && requested) {
      unavailable(requested);
    } else {
      state.addToast('This batch is already in a different collection.', 'soft');
    }
    const follow = enabled && state.followingSubmissions && state.q === '' &&
      appViewEquals(state.view, destinationView(requested));
    const next = follow ? destinationView(actual) : state.view;
    setChoice(current => {
      if (!current || current.id === requested) return null;
      return follow ? { ...current, view: next } : current;
    });
    if (follow) state.setView(next);
  }, [enabled, unavailable]);

  useEffect(() => {
    if (missing && wanted) unavailable(wanted);
  }, [missing, wanted, unavailable]);

  // An automatic move follows this submission without redirecting the
  // next sentence if the author explicitly chose somewhere else.
  const replay = useCallback((stored: string | null) => {
    const state = useAtelierStore.getState();
    const next = destinationView(enabled ? stored : null);
    if (!appViewEquals(state.view, next)) {
      setChoice(current => current ? { ...current, view: next } : null);
      state.setView(next);
    }
    if (state.q !== '') state.setQ('');
  }, [enabled]);

  return { id, choose, replay, changed, outsideScope: id !== destinationOf(view) };
}
