import type { Batch, Model, PromptLibraryResponse } from '@atelier/shared';
import { refImageThumbUrl } from '../../api/uploads';
import type { ShownSentence } from '../../lib/commitRoll';
import { buildHistoricalRequest, RETIRED_MODEL_TOAST } from '../../lib/historicalGeneration';
import { literalBraces } from '../../lib/literalText';
import { VIDEO_DRAFT_RESET } from '../../lib/modelSelection';
import { collectRawVarTokens } from '../../lib/promptResolver';
import { matchBatchRoll, resolveSentence } from '../../lib/sentence';
import { rollFromPins, type SentenceRoll, type WordLock } from '../../lib/wordLocks';
import type { ComposerDraft, Count, RefImageDraft } from '../../store/atelier';

export function batchSentence(batch: Pick<Batch, 'prompt' | 'provenance'>, library: PromptLibraryResponse | undefined): ShownSentence {
  const match = matchBatchRoll(batch, library);
  if (match) {
    // Older batches record only explicit pins. Fork all the words that
    // actually reproduced the stored prompt, including the automatic ones.
    const { body, sentence } = match;
    const roll = rollFromPins(body, match.roll.templateId, sentence.seed, sentence.picks);
    const complete = resolveSentence(body, library, roll);
    if (complete.text.trim() === batch.prompt && !complete.parts.some(part => part.kind === 'fill')) {
      return { body, roll, sentence: complete.text === batch.prompt ? complete : {
        ...sentence, pins: complete.pins, parts: sentence.parts.map(part => part.kind === 'word' ? { ...part, locked: true } : part),
      } };
    }

    // Keep finished writing verbatim while leaving verified list words
    // editable. Only copy variable tokens whose raw address we can prove.
    const tokens = collectRawVarTokens(body);
    const locks: WordLock[] = [];
    const literal: number[] = [];
    let raw = '';
    for (const part of sentence.parts) {
      const token = part.kind === 'word' ? tokens[part.address.index] : undefined;
      if (part.kind === 'word' && token) {
        locks.push({ ...part.address, index: locks.length });
        raw += body.slice(token.start, token.end);
      } else {
        literal.push(...literalBraces(part.text, raw.length));
        raw += part.text;
      }
    }
    const copied = { templateId: null, locks, seed: sentence.seed, literal };
    const repeated = resolveSentence(raw, library, copied);
    if (repeated.text === batch.prompt) return { body: raw, roll: copied, sentence: repeated };
  }
  const body = batch.prompt;
  const roll: SentenceRoll = {
    templateId: null, locks: [], seed: batch.provenance?.rollSeed ?? 0, literal: literalBraces(body),
  };
  return { body, roll, sentence: resolveSentence(body, library, roll) };
}

export interface Fork {
  readonly draft: ComposerDraft;
  readonly shown: ShownSentence;
  readonly warning: string | null;
  readonly missingSource: boolean;
  readonly missingReferences: boolean;
}

export function missingInputs(source: boolean, references: boolean) {
  const notices: string[] = [];
  if (source) notices.push('The source still is no longer available.');
  if (references) notices.push('A reference is no longer available. Review the remaining references.');
  return notices.join(' ') || null;
}

function reference(id: string): RefImageDraft {
  return {
    clientId: crypto.randomUUID(), serverId: id, status: 'ready', fromBatch: true,
    mime: 'image/png', sizeBytes: 0, previewUrl: refImageThumbUrl(id),
  };
}

export function forkBatch(
  previous: ComposerDraft,
  batch: Batch,
  shown: ShownSentence,
  models: ReadonlyMap<string, Model> | undefined,
  missing: ReadonlySet<string>,
): Fork {
  const request = buildHistoricalRequest(batch, { kind: 'reroll' });
  const { modelId, ratio, moss, ideogram, count, durationFrames, i2vSourceUploadId, motionPrompt } = request;
  const ids = request.refImageIds ?? [];
  const present = ids.filter(id => !missing.has(id));
  const sourceMissing = !!i2vSourceUploadId && missing.has(i2vSourceUploadId);
  const notices: string[] = [];
  const model = models?.get(modelId);
  if (models && !model) notices.push(RETIRED_MODEL_TOAST);
  const missingReferences = present.length !== ids.length;
  const unavailable = missingInputs(sourceMissing, missingReferences);
  if (unavailable) notices.push(unavailable);
  const draft: ComposerDraft = {
    ...previous, ...VIDEO_DRAFT_RESET, prompt: shown.body, roll: shown.roll,
    modelId, forkModelId: modelId, ratio, count: count as Count, durationFrames: durationFrames ?? null,
    refImages: present.map(reference),
    i2vSourceUploadId: sourceMissing ? undefined : i2vSourceUploadId,
    // A story can store the beat and the actual motion script separately.
    // Older clips have just one text. Edit and Animate must use the same one.
    motionPrompt: motionPrompt ?? (model?.supportsI2V ? batch.prompt : undefined),
  };
  if (model && !model.outputsVideo && !model.supportsI2V) draft.lastImageModelId = modelId;
  if (model?.promptFormat === 'h3-motion') draft.forkMotionScript = motionPrompt ?? batch.prompt;
  delete draft.provenance;
  delete draft.brainstormDiptych;
  delete draft.moss;
  delete draft.ideogram;
  const layout = { modelId, ratio, prompt: shown.sentence.text };
  if (moss) draft.moss = { ...layout, options: moss };
  if (ideogram && present.length === ids.length) draft.ideogram = { ...layout, references: present, options: ideogram };
  return { draft, shown, missingSource: sourceMissing, missingReferences, warning: notices.length ? notices.join(' ') : null };
}
