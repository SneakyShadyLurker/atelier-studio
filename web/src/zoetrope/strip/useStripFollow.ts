import { useLayoutEffect } from 'react';
import { useAtelierStore } from '../../store/atelier';
import { stripScope, type StripContents } from './useStripItems';

/** A feed highlight by itself is not a request to move. A fresh local
 * acceptance can come before its row, after it (history refresh), or in
 * the same commit. A later manual choice cancels that pending move. */
export function localTarget(feed: StripContents, accepted: string | null) {
  return accepted ? feed.firstInBatch.get(accepted) : undefined;
}

export function stopFollowing() {
  const state = useAtelierStore.getState();
  state.followSubmissions(false);
  if (state.followAnchorId) state.clearFollowAnchor();
}

// A reader can mount after the POST or briefly show the previous query.
// Only the reader for the current scope can consume the pending move.
export function useStripFollow(feed: StripContents, scope: string, live: boolean, move: (id: string) => void) {
  const submitted = useAtelierStore(state => state.submittedBatchId);
  useLayoutEffect(() => {
    if (!live || !submitted) return;
    const target = localTarget(feed, submitted);
    const state = useAtelierStore.getState();
    if (!target || submitted !== state.submittedBatchId || scope !== stripScope(state.view, state.q)) return;
    move(target);
    state.consumeSubmission(submitted);
  }, [live, submitted, feed, scope, move]);
}
