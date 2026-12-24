import type { Collection, CollectionsResponse } from '@atelier/shared';
import { queryOptions } from '@tanstack/react-query';
import { apiPath, isCollectionsResponse, requestJson, requestJsonValidated, requestNoContent, retryQuery } from './client';

export const collectionKeys = {
  all: () => ['collections'] as const,
  list: () => [...collectionKeys.all(), 'list'] as const,
};

export const collectionListOpts = (enabled = true) =>
  queryOptions({
    queryKey: collectionKeys.list(),
    queryFn: fetchCollections,
    enabled,
    staleTime: 30_000,
    retry: retryQuery,
  });

export function fetchCollections(): Promise<CollectionsResponse> {
  return requestJsonValidated('/collections', { headers: { 'X-Atelier-Work': '1' } }, isCollectionsResponse);
}

export function createCollection(name: string): Promise<Collection> {
  return requestJson<Collection>('/collections', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ name }),
  });
}

export function renameCollection(id: string, name: string): Promise<Collection> {
  return requestJson<Collection>(apiPath('/collections/:id', { id }), {
    method: 'PATCH',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ name }),
  });
}

export function deleteCollection(id: string): Promise<void> {
  return requestNoContent(apiPath('/collections/:id', { id }), { method: 'DELETE' });
}

export function reorderCollections(orderedIds: readonly string[]): Promise<CollectionsResponse> {
  return requestJson<CollectionsResponse>('/collections/order', {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ orderedIds }),
  });
}
