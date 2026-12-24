import { useAtelierStore } from '../store/atelier';
import { isRecord } from './guards';
import { sessionStorageOrUndefined, storageGet, storageRemove, storageSet } from './safeStorage';
import { isSessionLocked, sessionBinding } from './sessionScope';

const KEY = 'atelier.composerPrompt.v1';

// One draft per tab. Only the verified session that wrote it may restore it.
// Store the text alone, never an upload, a queued press or its provenance.
export function installComposerPromptPersistence(): () => void {
  const { cacheScope } = sessionBinding();
  const storage = sessionStorageOrUndefined();
  if (!cacheScope || isSessionLocked() || !storage) return () => undefined;

  const raw = storageGet(storage, KEY);
  if (raw !== null) {
    let saved: unknown;
    try { saved = JSON.parse(raw); } catch { saved = null; }
    if (isRecord(saved) && saved.cacheScope === cacheScope && typeof saved.prompt === 'string') {
      useAtelierStore.getState().setDraft({ prompt: saved.prompt });
    } else {
      storageRemove(storage, KEY);
    }
  }

  // A discarded page may never receive pagehide. Save each edit immediately.
  return useAtelierStore.subscribe(({ draft: { prompt } }, previous) => {
    if (prompt === previous.draft.prompt || isSessionLocked()) return;
    if (!prompt || !storageSet(storage, KEY, JSON.stringify({ cacheScope, prompt }))) {
      storageRemove(storage, KEY);
    }
  });
}
