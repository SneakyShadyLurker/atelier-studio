import { useCallback, useLayoutEffect, useRef } from 'react';
import { useAtelierStore } from '../../store/atelier';
import type { StripContents } from './useStripItems';

/** A feed highlight by itself is not a request to move. A fresh local
 * acceptance can come before its row, after it (history refresh), or in
 * the same commit. A later manual choice cancels that pending move. */
export function localTarget(feed: StripContents, accepted: string | null) {
  return accepted ? feed.firstInBatch.get(accepted) : undefined;
}

export function useStripFollow(feed: StripContents, live: boolean, move: (id: string) => void) {
  const submitted = useAtelierStore(state => state.submittedBatchId);
  const handled = useRef(submitted);

  useLayoutEffect(() => {
    if (!live || !submitted || submitted === handled.current) return;
    const target = localTarget(feed, submitted);
    if (!target || useAtelierStore.getState().submittedBatchId !== submitted) return;
    handled.current = submitted;
    move(target);
  }, [live, submitted, feed, move]);

  return useCallback(() => {
    const state = useAtelierStore.getState();
    handled.current = state.submittedBatchId;
    state.followSubmissions(false);
    if (state.followAnchorId) state.clearFollowAnchor();
  }, []);
}
