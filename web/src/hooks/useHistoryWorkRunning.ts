import { useActiveWork } from './useActiveWork';

/** Rerender only at a change between idle and working, across all scopes. */
export function useHistoryWorkRunning(): boolean {
  return useActiveWork(work => work.working);
}
