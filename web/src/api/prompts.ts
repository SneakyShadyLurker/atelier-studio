import type {
  CreateTemplateRequest,
  PatchDimensionRequest,
  PatchOptionRequest,
  PatchTemplateRequest,
  PromptLibraryResponse,
  PromptTemplate,
  ReplaceOptionRequest,
  ReplaceTagRequest,
  TagDimension,
  VariableList,
  VariableOption,
} from '@atelier/shared';
import { LIST_OPTION_DEFAULT_WEIGHT } from '@atelier/shared/prompt-limits';
import { queryOptions } from '@tanstack/react-query';
import { apiPath, isPromptLibraryResponse, requestJson, requestJsonValidated, requestNoContent, retryGatedQuery } from './client';

export const promptKeys = {
  all: () => ['prompts'] as const,
  library: () => [...promptKeys.all(), 'library'] as const,
};

// `refetchOnMount: 'always'` was removed once the server started emitting an
// ETag for /api/prompts (api/src/routes/prompts/index.ts). With a 5 min
// `staleTime` and the ETag/304 path, default TanStack revalidation already
// keeps the library fresh on mount without paying the full payload cost.
export const promptLibraryOpts = () =>
  queryOptions({
    queryKey: promptKeys.library(),
    queryFn: fetchPromptLibrary,
    staleTime: 300_000,
    retry: retryGatedQuery,
  });

export type CreateTemplateInput = CreateTemplateRequest;
export type PatchTemplateInput = PatchTemplateRequest;
export type ReplaceOptionInput = ReplaceOptionRequest;
export type UpdateOptionPatch = PatchOptionRequest;
export type ReplaceTagInput = ReplaceTagRequest;

export function fetchPromptLibrary(): Promise<PromptLibraryResponse> {
  return requestJsonValidated('/prompts', {}, isPromptLibraryResponse);
}

export function createTemplate(body: CreateTemplateInput): Promise<PromptTemplate> {
  return requestJson<PromptTemplate>('/prompts/templates', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });
}

export function patchTemplate(id: string, body: PatchTemplateInput): Promise<PromptTemplate> {
  return requestJson<PromptTemplate>(apiPath('/prompts/templates/:id', { id }), {
    method: 'PATCH',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });
}

export function deleteTemplate(id: string): Promise<void> {
  return requestNoContent(apiPath('/prompts/templates/:id', { id }), { method: 'DELETE' });
}

export function reorderTemplates(orderedIds: readonly string[]): Promise<PromptLibraryResponse> {
  return requestJsonValidated('/prompts/templates/order', {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ orderedIds }),
  }, isPromptLibraryResponse);
}

export function createList(name: string): Promise<VariableList> {
  return requestJson<VariableList>('/prompts/lists', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ name }),
  });
}

export function patchList(id: string, name: string): Promise<VariableList> {
  return requestJson<VariableList>(apiPath('/prompts/lists/:id', { id }), {
    method: 'PATCH',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ name }),
  });
}

export function deleteList(id: string): Promise<void> {
  return requestNoContent(apiPath('/prompts/lists/:id', { id }), { method: 'DELETE' });
}

export function reorderLists(orderedIds: readonly string[]): Promise<PromptLibraryResponse> {
  return requestJsonValidated('/prompts/lists/order', {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ orderedIds }),
  }, isPromptLibraryResponse);
}

export function replaceOptions(listId: string, options: readonly ReplaceOptionInput[]): Promise<VariableList> {
  return requestJson<VariableList>(apiPath('/prompts/lists/:listId/options', { listId }), {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ options }),
  });
}

export function updateOption(listId: string, optionId: string, patch: UpdateOptionPatch): Promise<void> {
  return requestNoContent(
    apiPath('/prompts/lists/:listId/options/:optionId', { listId, optionId }),
    {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(patch),
    },
  );
}

export function createDimension(name: string): Promise<TagDimension> {
  return requestJson<TagDimension>('/prompts/dimensions', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ name }),
  });
}

export type PatchDimensionInput = PatchDimensionRequest;

export function patchDimension(id: string, patch: PatchDimensionInput): Promise<TagDimension> {
  return requestJson<TagDimension>(apiPath('/prompts/dimensions/:id', { id }), {
    method: 'PATCH',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(patch),
  });
}

export function deleteDimension(id: string): Promise<void> {
  return requestNoContent(apiPath('/prompts/dimensions/:id', { id }), { method: 'DELETE' });
}

export function replaceTags(dimId: string, tags: readonly ReplaceTagInput[]): Promise<TagDimension> {
  return requestJson<TagDimension>(apiPath('/prompts/dimensions/:dimId/tags', { dimId }), {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ tags }),
  });
}

export function variableOptionFromInput(
  listId: string,
  option: ReplaceOptionInput,
  index: number,
): VariableOption {
  return {
    id: option.id ?? `optimistic:${listId}:${index}`,
    listId,
    value: option.value,
    tagIds: option.tagIds,
    ...(option.excludeTagIds === undefined ? {} : { excludeTagIds: option.excludeTagIds }),
    sortOrder: option.sortOrder,
    weight: option.weight ?? LIST_OPTION_DEFAULT_WEIGHT,
  };
}
