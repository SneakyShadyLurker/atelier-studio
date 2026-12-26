import { useLayoutEffect } from 'react';
import { retainPageDock, retainPageEdge, type EdgeScrim } from '../lib/pageEdges';

/** Safari's bars follow a scrim (and the sheet on it) while `active`. */
export function usePageEdge(active: boolean, scrim: EdgeScrim, sheet = false): void {
  useLayoutEffect(() => {
    if (!active) return undefined;
    return retainPageEdge({ scrim, sheet }).release;
  }, [active, scrim, sheet]);
}

/** Safari's toolbar stands on the phone Composer while `active`. */
export function usePageDock(active: boolean): void {
  useLayoutEffect(() => (active ? retainPageDock() : undefined), [active]);
}
