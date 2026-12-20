import { textProvidersOpts } from '../api/textProvidersProbe';
import { useGatedQuery } from './useGatedQuery';

/**
 * Admin text providers. A 404 means the signed-in user is not in
 * TEXT_PROVIDER_ADMINS (same gating as `usePromptLibrary`).
 */
export function useTextProviders() {
  return useGatedQuery(textProvidersOpts());
}
