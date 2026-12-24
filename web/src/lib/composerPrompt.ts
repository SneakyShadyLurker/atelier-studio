import { useAtelierStore } from '../store/atelier';
import { isNonEmptyString, isRecord } from './guards';
import { sessionStorageOrUndefined, storageGet, storageRemove, storageSet } from './safeStorage';
import { isSessionLocked, sessionBinding } from './sessionScope';
import { quoteBraces, validBraces } from './literalText';
import { collectRawVarTokens } from './promptResolver';
import { RECENT_LIMIT } from './variation';
import type { SentenceRoll, WordLock } from './wordLocks';

const TEXT = 'atelier.composerPrompt.v1';
const ROLLED = 'atelier.composerPrompt.v2';

function readRoll(prompt: string, value: unknown): SentenceRoll | undefined {
  if (!isRecord(value)) return;
  const { templateId, seed, locks, held } = value;
  if (templateId !== null && !isNonEmptyString(templateId)) return;
  if (typeof seed !== 'number' || !Number.isInteger(seed) || seed < 0 || seed > 0xffff_ffff) return;
  if (!Array.isArray(locks) || (held !== undefined && !Array.isArray(held))) return;
  const { literal } = value;
  if (literal !== undefined && !validBraces(prompt, literal)) return;
  const tokens = collectRawVarTokens(quoteBraces(prompt, literal)?.body ?? '');
  const seen = new Set<number>();
  const valid: WordLock[] = [];
  const pinned: readonly unknown[] = locks;
  const kept: readonly unknown[] = held ?? [];
  const entries = [...pinned, ...kept];
  for (const lock of entries) {
    if (!isRecord(lock)) return;
    const { index, listName, subject, optionId } = lock;
    if (typeof index !== 'number' || !Number.isInteger(index) || seen.has(index) || !isNonEmptyString(optionId)) return;
    const token = tokens[index];
    if (!token || token.listName !== listName || token.subject !== subject) return;
    seen.add(index);
    valid.push({ index, listName: token.listName, subject: token.subject, optionId });
  }
  const { recent } = value;
  if (recent !== undefined && (!Array.isArray(recent) || recent.length > RECENT_LIMIT
    || !recent.every((item: unknown) => typeof item === 'number' && Number.isInteger(item)))) return;
  return {
    templateId, seed, locks: valid.slice(0, locks.length),
    ...(literal ? { literal } : {}),
    ...(held ? { held: valid.slice(locks.length) } : {}),
    ...(recent ? { recent } : {}),
  };
}

// One draft per tab. Only the verified session that wrote it may restore it.
// Classic's plain text record stays compatible. A rolled draft replaces it,
// never persisting reference uploads, generated text or a queue submission.
export function installComposerPromptPersistence(): () => void {
  const { cacheScope } = sessionBinding();
  const storage = sessionStorageOrUndefined();
  if (!cacheScope || isSessionLocked() || !storage) return () => undefined;

  const rolled = storageGet(storage, ROLLED);
  const raw = rolled ?? storageGet(storage, TEXT);
  if (rolled !== null) storageRemove(storage, TEXT);
  if (raw !== null) {
    let saved: unknown;
    try { saved = JSON.parse(raw); } catch { saved = null; }
    if (isRecord(saved) && saved.cacheScope === cacheScope && typeof saved.prompt === 'string') {
      const roll = rolled === null ? undefined : readRoll(saved.prompt, saved.roll);
      const state = useAtelierStore.getState();
      // A tab may have changed the shared model preference in the meantime.
      const forkModelId = roll && saved.forkModelId === state.draft.modelId ? state.draft.modelId : undefined;
      const seed = saved.imageSeed;
      const imageSeed = isRecord(seed) && typeof seed.locked === 'boolean' && typeof seed.value === 'number'
        && Number.isInteger(seed.value) && seed.value >= 0 && seed.value <= 0xffff_ffff
        ? { value: seed.value, locked: seed.locked } : undefined;
      state.setDraft({ prompt: saved.prompt, roll, forkModelId, imageSeed });
    } else {
      storageRemove(storage, rolled === null ? TEXT : ROLLED);
    }
  }

  // A discarded page may never receive pagehide. Save each edit immediately.
  return useAtelierStore.subscribe(({ draft: { prompt, roll, forkModelId, imageSeed } }, previous) => {
    if (isSessionLocked()) return;
    if (prompt === previous.draft.prompt && roll === previous.draft.roll
      && forkModelId === previous.draft.forkModelId && imageSeed === previous.draft.imageSeed) return;
    const key = roll ? ROLLED : TEXT;
    storageRemove(storage, roll ? TEXT : ROLLED);
    if (!prompt || !storageSet(storage, key, JSON.stringify({ cacheScope, prompt, roll, forkModelId, imageSeed }))) storageRemove(storage, key);
  });
}
