import type {
  AdminModel,
  AdminProvider,
  ConnectionReport,
  ListedModel,
  TestReport,
  TextModelCreateEntry,
  TextModelPatchRequest,
  TextProviderConnectionTestRequest,
  TextProviderCreateRequest,
  TextProviderPatchRequest,
  TextDefaultPutRequest,
  TextRoutingResponse,
  TextTask,
  TextWriterPutRequest,
} from '@atelier/shared';
import { queryOptions } from '@tanstack/react-query';
import { apiPath, requestJson, retryGatedQuery } from './client';
import { textAdminKeys, textProvidersOpts } from './textProvidersProbe';

export { textAdminKeys, textProvidersOpts };

export const textRoutingOpts = () =>
  queryOptions({
    queryKey: textAdminKeys.routing(),
    queryFn: () => requestJson<TextRoutingResponse>('/text-routing'),
    retry: retryGatedQuery,
  });

function jsonInit(method: string, body?: unknown): RequestInit {
  return body === undefined
    ? { method }
    : { method, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) };
}

export const createProvider = (body: TextProviderCreateRequest) =>
  requestJson<AdminProvider>('/text-providers', jsonInit('POST', body));

export const patchProvider = (id: string, body: TextProviderPatchRequest) =>
  requestJson<AdminProvider>(apiPath('/text-providers/:id', { id }), jsonInit('PATCH', body));

export const deleteProvider = (id: string) =>
  requestJson<{ ok: true }>(apiPath('/text-providers/:id', { id }), jsonInit('DELETE'));

/** "Check again": one availability poll for the provider, then its fresh row. */
export const refreshProvider = (id: string) =>
  requestJson<AdminProvider>(apiPath('/text-providers/:id/refresh', { id }), jsonInit('POST'));

export const testDraftConnection = (body: TextProviderConnectionTestRequest) =>
  requestJson<ConnectionReport>('/text-providers/test', jsonInit('POST', body));

export const testSavedConnection = (id: string, probeModelId?: string) =>
  requestJson<ConnectionReport>(
    apiPath('/text-providers/:id/test', { id }),
    jsonInit('POST', probeModelId === undefined ? undefined : { probeModelId }),
  );

export const listAvailableModels = (id: string) =>
  requestJson<{ models: readonly ListedModel[]; listUnsupported: boolean }>(
    apiPath('/text-providers/:id/models/available', { id }),
  );

export const addModels = (id: string, models: readonly TextModelCreateEntry[]) =>
  requestJson<readonly AdminModel[]>(apiPath('/text-providers/:id/models', { id }), jsonInit('POST', { models }));

export const patchModel = (id: string, mid: string, body: TextModelPatchRequest) =>
  requestJson<AdminModel>(apiPath('/text-providers/:id/models/:mid', { id, mid }), jsonInit('PATCH', body));

export const deleteModel = (id: string, mid: string) =>
  requestJson<{ ok: true }>(apiPath('/text-providers/:id/models/:mid', { id, mid }), jsonInit('DELETE'));

export const testModel = (id: string, mid: string) =>
  requestJson<TestReport>(apiPath('/text-providers/:id/models/:mid/test', { id, mid }), jsonInit('POST'));

export const putRoutingDefault = (scope: 'default' | TextTask, body: TextDefaultPutRequest) =>
  requestJson<TextRoutingResponse>(apiPath('/text-routing/defaults/:scope', { scope }), jsonInit('PUT', body));

export const putRoutingWriter = (imageModelId: string, body: TextWriterPutRequest) =>
  requestJson<TextRoutingResponse>(apiPath('/text-routing/writers/:imageModelId', { imageModelId }), jsonInit('PUT', body));
