import type { AdminProvider } from '@atelier/shared';
import { queryOptions } from '@tanstack/react-query';
import { requestJson, retryGatedQuery } from './client';

// Admin text-provider probe keys and query options, split from the admin CRUD
// mutations so the entry bundle only loads the lightweight probe while admin
// write endpoints stay inside the lazy TextModels chunk.
export const textAdminKeys = {
  all: () => ['text-admin'] as const,
  providers: () => ['text-admin', 'providers'] as const,
  routing: () => ['text-admin', 'routing'] as const,
  /**
   * A provider's live upstream model list. Outside the `all()` family on
   * purpose: admin writes invalidate that family, and refetching this list
   * would hold every write on a slow upstream call and the probe limiter.
   */
  available: (providerId: string) => ['text-admin-available', providerId] as const,
};

export const textProvidersOpts = () =>
  queryOptions({
    queryKey: textAdminKeys.providers(),
    queryFn: () => requestJson<{ providers: readonly AdminProvider[] }>('/text-providers'),
    // Availability comes from the server's 60s poller; follow its cadence.
    staleTime: 60_000,
    refetchInterval: 60_000,
    retry: retryGatedQuery,
  });
