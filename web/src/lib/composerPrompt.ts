import { useAtelierStore, type EnhanceHistory } from '../store/atelier';
import { isRecord } from './guards';
import { sessionStorageOrUndefined, storageGet, storageRemove, storageSet } from './safeStorage';
import { isSessionLocked, sessionBinding } from './sessionScope';

const KEY = 'atelier.composerPrompt.v1';
// The person's own prompts behind an Enhance rewrite. Apart from the prompt, so
// an edit does not write them all again.
const ORIGINALS_KEY = 'atelier.composerOriginals.v1';

function savedHistory(value: unknown): EnhanceHistory | undefined {
  if (!isRecord(value) || !Array.isArray(value.originals)) return undefined;
  const { originals, rewrite } = value;
  if (originals.length === 0 || !originals.every((text): text is string => typeof text === 'string')) return undefined;
  return {
    originals: originals.map((prompt) => ({ prompt })),
    rewrite: typeof rewrite === 'string' ? { prompt: rewrite } : null,
  };
}

// One draft per tab. Only the verified session that wrote it may restore it.
// Store the text alone, never an upload, a queued press or its provenance.
export function installComposerPromptPersistence(): () => void {
  const { cacheScope } = sessionBinding();
  const storage = sessionStorageOrUndefined();
  if (!cacheScope || isSessionLocked() || !storage) return () => undefined;

  const read = (key: string): Record<string, unknown> | null => {
    const raw = storageGet(storage, key);
    if (raw === null) return null;
    let saved: unknown;
    try { saved = JSON.parse(raw); } catch { saved = null; }
    if (isRecord(saved) && saved.cacheScope === cacheScope) return saved;
    storageRemove(storage, key);
    return null;
  };
  const prompt = read(KEY)?.prompt;
  const enhanced = savedHistory(read(ORIGINALS_KEY));
  if (typeof prompt === 'string') useAtelierStore.getState().setDraft({ prompt, enhanced });
  else {
    storageRemove(storage, KEY);
    if (enhanced) useAtelierStore.getState().setDraft({ enhanced });
  }

  // A discarded page may never receive pagehide. Save each edit immediately.
  return useAtelierStore.subscribe(({ draft }, { draft: previous }) => {
    if (isSessionLocked()) return;
    if (draft.prompt !== previous.prompt
      && (!draft.prompt || !storageSet(storage, KEY, JSON.stringify({ cacheScope, prompt: draft.prompt })))) {
      storageRemove(storage, KEY);
    }
    if (draft.enhanced !== previous.enhanced && (!draft.enhanced || !storageSet(storage, ORIGINALS_KEY, JSON.stringify({
      cacheScope,
      originals: draft.enhanced.originals.map((original) => original.prompt),
      rewrite: draft.enhanced.rewrite?.prompt,
    })))) {
      storageRemove(storage, ORIGINALS_KEY);
    }
  });
}
