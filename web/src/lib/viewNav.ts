import type { AppView } from '../store/atelier';
import { isFeedViewKind } from './viewChrome';

/** Which way a view swap reads, for the stage's enter transition. */
export type ViewNavDirection = 'deeper' | 'back' | 'lateral';

/**
 * Canvas (the feed scopes) into a managed view goes deeper, a managed view
 * back to Canvas goes back, and everything else (a Canvas scope change,
 * managed to managed) is lateral.
 */
export function viewNavDirection(prev: AppView['kind'], next: AppView['kind']): ViewNavDirection {
  const fromCanvas = isFeedViewKind(prev);
  const toCanvas = isFeedViewKind(next);
  if (fromCanvas && !toCanvas) return 'deeper';
  if (!fromCanvas && toCanvas) return 'back';
  return 'lateral';
}
