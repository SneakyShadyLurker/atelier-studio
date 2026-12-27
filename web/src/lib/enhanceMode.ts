import { localStorageOrUndefined, storageGet, storageRemove, storageSet } from './safeStorage';
import { isSessionLocked, sessionBinding } from './sessionScope';

/**
 * What an Enhance press does with the rewrite: `generate` starts a batch from
 * it and leaves the Composer alone, `composer` puts it in the Composer and
 * waits for Generate. Set in Settings, Text models.
 */
export type EnhanceMode = 'generate' | 'composer';

export const ENHANCE_MODE_STORAGE_KEY_PREFIX = 'atelier.enhanceMode.v1';

// Per person in this browser. A key of its own, not a field of composerPrefs:
// every tab saves those whole, so a tab opened earlier would write its old
// value back over a setting changed here.
function storageKey(): string | undefined {
  const { cacheScope } = sessionBinding();
  return cacheScope === undefined || isSessionLocked() ? undefined : `${ENHANCE_MODE_STORAGE_KEY_PREFIX}:${cacheScope}`;
}

export function loadEnhanceMode(): EnhanceMode {
  const key = storageKey();
  return key !== undefined && storageGet(localStorageOrUndefined(), key) === 'composer' ? 'composer' : 'generate';
}

/** False when the browser refused to keep the choice. Without a bound session there is nothing to keep it for. */
export function saveEnhanceMode(mode: EnhanceMode): boolean {
  const key = storageKey();
  if (key === undefined) return true;
  return mode === 'generate' ? storageRemove(localStorageOrUndefined(), key) : storageSet(localStorageOrUndefined(), key, mode);
}
