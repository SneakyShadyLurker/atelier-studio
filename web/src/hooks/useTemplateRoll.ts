import type { PromptLibraryResponse, PromptTemplate } from '@atelier/shared';
import type { Sentence } from '../lib/sentence';
import { useMemo } from 'react';
import { collectVarOccurrences, resolve, selectableOptions, type VarOccurrence } from '../lib/promptResolver';
import type { PromptPickerDraft } from '../store/atelier';

/** Preview and Sweep must share a resolution. The seed can change both
 * the chosen values and the shape of the sentence around them. */
export function useTemplateRoll(
  data: PromptLibraryResponse | undefined,
  selectedTemplate: PromptTemplate | null,
  draft: Pick<PromptPickerDraft, 'seed' | 'pins' | 'sweepKey'>,
  snapshot?: Sentence,
) {
  const seed = draft.seed;
  // Sweep/axis occurrence keys are positional and MUST come from the
  // macro-resolved body at the current seed — the shape resolve() pins against
  // — not the raw template.body. An unpicked {{random::}} branch carrying a
  // {{var::X}} token shifts later same-list indices, so raw-body keys would not
  // re-resolve and the user could select a sweep axis that lives in an unpicked
  // branch (Finding A). Recompute when the seed or pins change the picked set.
  const result = useMemo(
    () => selectedTemplate && data
      ? snapshot ?? resolve(selectedTemplate, data.variableLists, data.dimensions, { seed, pins: { ...draft.pins } })
      : null,
    [data, draft.pins, seed, selectedTemplate, snapshot],
  );
  // Axes/sweepCount derive from the SAME resolved body — net one resolve() per
  // interaction (the three call sites used identical args; seed === draft.seed).
  const axes = useMemo<readonly VarOccurrence[]>(
    () => (result ? collectVarOccurrences(result.resolvedBody) : []),
    [result],
  );
  const sweepAxis = axes.find((axis) => axis.key === draft.sweepKey) ?? null;
  const sweepCount = useMemo(() => {
    if (!result || !data || !draft.sweepKey) return 0;
    // Reuse the single resolved body/picks (same shape resolve() pins against)
    // so the swept key lines up with the resolved picks (Finding A).
    const sweepOcc = axes.find((o) => o.key === draft.sweepKey);
    if (!sweepOcc) return 0;
    const sweepKey = draft.sweepKey;
    const frozenBase: Record<string, string> = {};
    for (const [key, value] of Object.entries(result.picks)) {
      if (key !== sweepKey) frozenBase[key] = value;
    }
    return selectableOptions(sweepOcc, axes, frozenBase, data.variableLists, data.dimensions).length;
  }, [axes, data, draft.sweepKey, result]);
  return { seed, result, axes, sweepAxis, sweepCount };
}
