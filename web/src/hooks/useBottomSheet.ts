import type { RefObject } from 'react';
import type { EdgeScrim } from '../lib/pageEdges';
import { useDragDismiss } from './useDragDismiss';
import { usePageEdge } from './usePageEdge';

interface BottomSheetOptions {
  /** The overlay is shown in its sheet form (phone, or a short window). */
  readonly open: boolean;
  readonly closing: boolean;
  readonly onDismiss: () => void;
  /** The scrim its backdrop paints. */
  readonly scrim?: EdgeScrim;
}

/** What every non-modal bottom sheet shares: a drag down closes it, and Safari's bars take its colours. */
export function useBottomSheet(panelRef: RefObject<HTMLElement | null>, { open, closing, onDismiss, scrim = '--scrim' }: BottomSheetOptions): void {
  const live = open && !closing;
  usePageEdge(live, scrim, true);
  useDragDismiss(panelRef, { enabled: live, onDismiss });
}
