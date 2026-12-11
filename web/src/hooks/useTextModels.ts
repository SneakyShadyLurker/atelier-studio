import { useQuery } from '@tanstack/react-query';
import type { TaskRow, TextModelTaskPutRequest, TextModelsResponse, TextUserTask } from '@atelier/shared';
import { putTaskPick, textModelKeys, textModelsOpts } from '../api/textModels';
import { useOptimisticSettingsMutation, usePendingMutationKeys } from './useOptimisticMutation';

export function useTextModels() {
  return useQuery(textModelsOpts());
}

/** Selector for `useQuery({ ...textModelsOpts(), select: textModelLabel(id) })`. */
export function textModelLabel(id: string) {
  return (data: TextModelsResponse): string | undefined =>
    data.models.find((model) => model.id === id)?.displayName;
}

interface SetTaskPickVars extends TextModelTaskPutRequest {
  readonly task: TextUserTask;
}

const setTaskPickMutationKey = ['text-models', 'set'] as const;

/**
 * Tasks with a save in flight. Each save writes the pick, so a row stays
 * locked until its save settles; otherwise a slower earlier write could land
 * last and restore a pick the user had already changed.
 */
export function usePendingTaskPicks(): ReadonlySet<TextUserTask> {
  return usePendingMutationKeys<TextUserTask>(setTaskPickMutationKey, 'task');
}

// Mirrors the server closely enough for the optimistic frame; the PUT
// response replaces it. An effort belongs to the pick and survives a model
// change only while the new model still accepts it.
function optimisticRow(prev: TextModelsResponse, row: TaskRow, { modelId, effort }: TextModelTaskPutRequest): TaskRow {
  if (modelId === null) {
    // The resolver skips offline models, so the optimistic fallback does too.
    const fallback = [prev.defaults.byTask[row.task], prev.defaults.default].find((id) => {
      const model = id === undefined ? undefined : prev.models.find((candidate) => candidate.id === id);
      return model !== undefined && model.status !== 'offline';
    });
    return fallback === undefined ? { task: row.task } : { task: row.task, effectiveModelId: fallback };
  }
  const levels = prev.models.find((model) => model.id === modelId)?.reasoningLevels ?? [];
  const nextEffort = effort !== undefined
    ? effort
    : row.effort !== undefined && levels.includes(row.effort) ? row.effort : null;
  return nextEffort === null
    ? { task: row.task, pick: modelId, effectiveModelId: modelId, pickState: 'active' }
    : { task: row.task, pick: modelId, effort: nextEffort, effectiveModelId: modelId, pickState: 'active' };
}

export function useSetTaskPick() {
  return useOptimisticSettingsMutation<TextModelsResponse, SetTaskPickVars>({
    queryKey: textModelKeys.all(),
    mutationKey: setTaskPickMutationKey,
    mutationFn: ({ task, modelId, effort }) => putTaskPick(task, effort === undefined ? { modelId } : { modelId, effort }),
    optimisticUpdate: (prev, vars) => ({
      ...prev,
      tasks: prev.tasks.map((row) => (row.task === vars.task ? optimisticRow(prev, row, vars) : row)),
    }),
  });
}
