import { MAX_PROMPT_CHARS, type PromptLibraryResponse, type PromptTemplate } from '@atelier/shared';
import { staticSegmentsLength } from '@atelier/shared/ai-fill';
import { buildSweepRolls } from '../../lib/buildSweepRolls';
import { freezeSentence, type ShownSentence } from '../../lib/commitRoll';
import { MAX_ROLL_QUEUE_ENTRIES, unsettledInFlightCount } from '../../lib/rollQueuePersist';
import { nextSeed } from '../../lib/seed';
import { resolveSentence } from '../../lib/sentence';
import { rollFromPins } from '../../lib/wordLocks';
import { useAtelierStore, type PromptPickerDraft, type QueuedRoll } from '../../store/atelier';

export function firstRoll(templateId: string): PromptPickerDraft {
  return { templateId, seed: nextSeed(), pins: {}, sweepKey: null, lockSeed: false };
}

export function previewRoll(
  template: PromptTemplate,
  library: PromptLibraryResponse,
  draft: PromptPickerDraft,
): ShownSentence {
  const { body, id } = template;
  // A local edit is usable immediately but it cannot claim to be the saved
  // version in the batch history until the persisted body matches again.
  const saved = library.templates.some(t => t.id === id && t.body === body);
  const roll = rollFromPins(body, saved ? id : null, draft.seed, draft.pins);
  return { body, roll, sentence: resolveSentence(body, library, roll) };
}

export function queuedRolls(shown: ShownSentence, library: PromptLibraryResponse, sweepKey: string | null): readonly QueuedRoll[] {
  const { body, roll: { templateId, seed }, sentence } = shown;
  if (sweepKey !== null) {
    return buildSweepRolls({ body, templateId }, library.variableLists, library.dimensions,
      sentence.picks, sweepKey, seed).rolls;
  }
  const { text, resolved } = freezeSentence(sentence);
  return [{
    id: crypto.randomUUID(), text, resolved, seed, source: 'template',
    ...(templateId ? { provenance: { templateId, rollSeed: seed, pins: { ...sentence.picks } } } : {}),
  }];
}

export function queuePreview(items: readonly QueuedRoll[]) {
  const { draft, addToast, stashRoll } = useAtelierStore.getState();
  const reserved = unsettledInFlightCount(new Set(draft.rollQueue.map(item => item.id)));
  if (reserved + draft.rollQueue.length + items.length > MAX_ROLL_QUEUE_ENTRIES) {
    addToast('Make room in the queue for ' + String(items.length) + ' more.', 'error');
    return false;
  }
  if (!items.length || items.some(item => {
    const length = item.resolved && item.resolved !== true ? staticSegmentsLength(item.resolved.staticSegments) : item.text.length;
    return !item.text.trim() || length > MAX_PROMPT_CHARS;
  })) {
    addToast('Check the length and values of the prompts before queueing.', 'error');
    return false;
  }
  for (const item of items) if (!stashRoll(item)) return false;
  addToast('Queued ' + String(items.length) + (items.length === 1 ? ' prompt' : ' prompts'));
  return true;
}
