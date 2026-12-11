import type { TextModelWarmRequest } from '@atelier/shared';
import { apiFetch } from './client';

const WARM_THROTTLE_MS = 60_000;
const DEFAULT_KEY = '';

const lastSentByModel = new Map<string, number>();
let clock: () => number = Date.now;

/** Test hook: override the throttle clock. Null restores `Date.now`. */
export function setWarmTextModelClockForTests(fn: (() => number) | null): void {
  clock = fn ?? Date.now;
}

/** Test hook: clear throttle timestamps and restore the default clock. */
export function resetWarmTextModelForTests(): void {
  lastSentByModel.clear();
  clock = Date.now;
}

/**
 * Fire-and-forget hint to wake an idle text server for the prompt writer of
 * `modelId`. Throttled to at most one request per 60 s per model id; every
 * error is swallowed.
 */
export function warmTextModel(modelId: string | undefined): void {
  const key = modelId ?? DEFAULT_KEY;
  const now = clock();
  const previous = lastSentByModel.get(key);
  if (previous !== undefined && now - previous < WARM_THROTTLE_MS) return;
  lastSentByModel.set(key, now);

  const body: TextModelWarmRequest = modelId === undefined ? {} : { modelId };
  try {
    void apiFetch('/text-models/warm', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    }).catch(() => undefined);
  } catch {
    // Best-effort hint: swallow synchronous errors as well.
  }
}
