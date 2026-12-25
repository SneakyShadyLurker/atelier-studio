import { useTextProviders } from './useTextProvidersProbe';

/**
 * Whether Settings offers the sections that set up text models for everyone.
 * The admin probe (`GET /api/text-providers`)
 * answers 404 for everyone outside TEXT_PROVIDER_ADMINS ('no'). Any answer
 * with providers makes an admin ('yes'), and a failed background refetch keeps
 * that answer. A failure with no answer yet is 'error'; no answer and no
 * failure yet is 'pending'.
 */
export type TextAdminState = 'pending' | 'yes' | 'no' | 'error';

export function useTextAdminState(): TextAdminState {
  const probe = useTextProviders();
  if (probe.gated) return 'no';
  if (probe.data !== undefined) return 'yes';
  if (probe.isError) return 'error';
  return 'pending';
}
