import type {
  ModelResolutionSetting,
  ModelResolutionSettingsResponse,
  ModelStepsSetting,
  ModelStepsSettingsResponse,
} from '@atelier/shared';

/** Everything one image model lets a person set; null where it has no such setting. */
export interface ModelSettings {
  readonly modelId: string;
  readonly name: string;
  readonly steps: ModelStepsSetting | null;
  readonly size: ModelResolutionSetting | null;
}

// Responses are not validated: a malformed one counts as nothing to show.
function listOf<T>(value: readonly T[] | undefined): readonly T[] {
  const isList: boolean = Array.isArray(value);
  return isList && value !== undefined ? value : [];
}

/** Joins the two per-model answers by model, in the order the server lists the step counts. */
export function mergeModelSettings(
  steps: ModelStepsSettingsResponse | undefined,
  sizes: ModelResolutionSettingsResponse | undefined,
): readonly ModelSettings[] {
  const stepRows = listOf(steps?.models);
  const sizeRows = listOf(sizes?.options).length === 0 ? [] : listOf(sizes?.models);
  const sizeById = new Map(sizeRows.map((row) => [row.modelId, row]));
  const stepped = new Set(stepRows.map((row) => row.modelId));
  return [
    ...stepRows.map((row) => ({ modelId: row.modelId, name: row.name, steps: row, size: sizeById.get(row.modelId) ?? null })),
    ...sizeRows
      .filter((row) => !stepped.has(row.modelId))
      .map((row) => ({ modelId: row.modelId, name: row.name, steps: null, size: row })),
  ];
}

export function stepsTuned(steps: ModelStepsSetting | null): boolean {
  return steps !== null && steps.steps !== null;
}

export function sizeTuned(size: ModelResolutionSetting | null): boolean {
  return size !== null
    && (size.textToImage !== null || size.reference !== null || (size.outputLongEdge !== null && !size.downscale));
}
