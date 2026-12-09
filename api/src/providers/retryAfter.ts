export function parseRetryAfterMs(value: string | null, nowMs = Date.now()): number | undefined {
  const trimmed = value?.trim();
  if (!trimmed) return undefined;

  if (/^\d+$/.test(trimmed)) {
    return Number.parseInt(trimmed, 10) * 1000;
  }

  const dateMs = Date.parse(trimmed);
  if (!Number.isFinite(dateMs)) return undefined;
  return Math.max(0, dateMs - nowMs);
}

/**
 * Parses a numeric (possibly fractional) `Retry-After` header in seconds,
 * clamping into `[minMs, maxMs]` and falling back to `defaultMs` when absent
 * or non-numeric (intentionally ignores HTTP-date values).
 */
export function parseClampedNumericRetryAfterMs(
  value: string | null,
  bounds: { readonly minMs: number; readonly maxMs: number; readonly defaultMs: number },
): number {
  const numeric = value?.trim();
  const seconds = numeric && /^\d+(?:\.\d+)?$/.test(numeric) ? Number(numeric) : NaN;
  const delay = seconds * 1_000;
  return Number.isFinite(delay) ? Math.max(bounds.minMs, Math.min(bounds.maxMs, delay)) : bounds.defaultMs;
}
