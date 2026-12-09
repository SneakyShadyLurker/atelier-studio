import { ephemeraStatusOpts } from '../api/ephemera';
import { useGatedQuery } from './useGatedQuery';

/**
 * Whether the Ephemera character-card integration is on for this user. The
 * probe answers a leak-safe 404 when it is off (the usePromptLibrary shape);
 * any failure counts as off.
 */
export function useEphemera(): { enabled: boolean; origin: string | null; timeoutMs: number | null } {
  const { enabled, data } = useGatedQuery(ephemeraStatusOpts());
  return enabled && data !== undefined
    ? { enabled, origin: data.origin, timeoutMs: data.timeoutMs }
    : { enabled: false, origin: null, timeoutMs: null };
}
