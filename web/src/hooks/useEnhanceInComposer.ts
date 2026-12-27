import { ideogramSettings, MAX_PROMPT_CHARS, type Model, type Ratio } from '@atelier/shared';
import { hasAiFillTokens } from '@atelier/shared/ai-fill';
import { useCallback, useEffect } from 'react';
import { canSubmitDraft, enhanceSource, toGenerateRequest, useAtelierStore, type ComposerDraft } from '../store/atelier';
import { isAbortError } from '../lib/abort';
import { describeError } from '../lib/errorCopy';
import type { ComposerLibrary } from '../lib/resolveComposerPrompt';
import { ENHANCE_FAILED, enhanceFieldsOf, prepareItem } from '../lib/rollQueueSubmit/prepare';
import { resolvePressPrompt } from '../lib/rollQueueSubmit/request';
import { useAbortableMutation, type AbortableMutation } from './useAbortableMutation';

const ENHANCE_KEPT = "Couldn't enhance the prompt. Your text is unchanged.";

interface UseEnhanceInComposerArgs {
  readonly effectiveModel: Model | undefined;
  readonly effectiveRatio: Ratio;
  /** As in useRollQueueSubmit: undefined while the library is gated or loading. */
  readonly library: ComposerLibrary | undefined;
  readonly libraryPending: boolean;
}

// What a rewrite is made from. Once any of it changes, the rewrite in flight
// answers a question nobody asks any more.
function sameInputs(a: ComposerDraft, b: ComposerDraft): boolean {
  return a.prompt === b.prompt && a.modelId === b.modelId && a.ratio === b.ratio
    && a.refImages === b.refImages && a.ideogram === b.ideogram && a.moss === b.moss;
}

function stopRewrite(request: AbortableMutation): void {
  const { enhancingDraft, draft, addToast } = useAtelierStore.getState();
  if (!enhancingDraft || !request.signal || request.signal.aborted) return;
  request.abort('composer changed');
  if (draft.prompt !== '') addToast('Enhance stopped because the Composer changed.', 'soft');
}

async function rewriteInComposer(
  { effectiveModel, effectiveRatio, library, libraryPending }: UseEnhanceInComposerArgs,
  request: AbortableMutation,
): Promise<void> {
  const store = useAtelierStore.getState;
  const { draft, addToast, enhancingDraft } = store();
  if (enhancingDraft || !effectiveModel || !canSubmitDraft(draft, effectiveModel)) return;
  const { prompt, provenance: _provenance, moss: _moss, ideogram, ...settings } = toGenerateRequest(
    enhanceSource(draft), effectiveModel.id, effectiveRatio, effectiveModel,
  );
  if (prompt.length === 0) return;
  const text = resolvePressPrompt(prompt, library, libraryPending, addToast);
  if (text === null) return;
  // An applied layout belongs to the exact text it was made for.
  const exact = text === prompt && !hasAiFillTokens(prompt);
  const pressed = { ...settings, ...(ideogram ? { ideogram: exact ? ideogram : ideogramSettings(ideogram) } : {}) };

  const signal = request.supersede();
  store().setEnhancingDraft(true);
  const unsubscribe = useAtelierStore.subscribe((state) => {
    if (!sameInputs(state.draft, draft)) stopRewrite(request);
  });
  const failure = { message: ENHANCE_KEPT };
  let rewritten = '';
  try {
    const outcome = await prepareItem({
      library,
      effectiveModelId: effectiveModel.id,
      wantsMotion: false,
      motionFields: {},
      wantsEnhance: true,
      enhanceFields: enhanceFieldsOf(pressed),
      signal,
      addToast,
      recordHeadError: (message) => { if (message !== ENHANCE_FAILED) failure.message = message; },
      onDeferSingle: () => undefined,
      onRewritten: (next) => { rewritten = next; },
    }, {
      key: crypto.randomUUID(),
      text,
      provenance: undefined,
      submission: { request: pressed, lockedSeed: null, wantsMotion: false, motionFields: {}, wantsEnhance: true },
    });
    if (signal.aborted) return;
    if (outcome !== null && 'preserve' in outcome) return; // quota: toast already shown
    if (outcome !== null && 'backpressure' in outcome) {
      addToast('At capacity — try again in a moment.', 'soft');
      return;
    }
    if (outcome === null || rewritten.length === 0 || rewritten.length > MAX_PROMPT_CHARS) {
      addToast(failure.message, 'error');
      return;
    }
    // Landing changes the prompt: the watch above must not read it as an edit.
    unsubscribe();
    const options = outcome.submission?.request.ideogram;
    store().landEnhance({
      prompt: rewritten,
      ...(options ? { ideogram: {
        prompt: rewritten, modelId: effectiveModel.id, ratio: effectiveRatio, references: pressed.refImageIds ?? [], options,
      } } : {}),
    });
  } catch (error) {
    if (!isAbortError(error)) addToast(describeError(error, ENHANCE_KEPT), 'error');
  } finally {
    unsubscribe();
    store().setEnhancingDraft(false);
  }
}

/**
 * Enhance without generating (Settings, Text models): a press resolves the
 * prompt with a fresh roll and rewrites it exactly as Enhance and generate
 * does, then puts the rewrite in the Composer. The text on screen stands
 * until the whole rewrite is there, so a failure leaves it as it was, and
 * editing it meanwhile stops the rewrite instead of being overwritten by it.
 * Lives in App: the Composer unmounts in other views, the rewrite goes on.
 */
export function useEnhanceInComposer({ effectiveModel, effectiveRatio, library, libraryPending }: UseEnhanceInComposerArgs): () => void {
  const request = useAbortableMutation();
  // The model in use can change without the draft: its host goes offline or
  // comes back. The rewrite in flight was written for the one before.
  const modelId = effectiveModel?.id;
  useEffect(() => { stopRewrite(request); }, [modelId, effectiveRatio, request]);
  return useCallback(() => {
    void rewriteInComposer({ effectiveModel, effectiveRatio, library, libraryPending }, request);
  }, [effectiveModel, effectiveRatio, library, libraryPending, request]);
}
