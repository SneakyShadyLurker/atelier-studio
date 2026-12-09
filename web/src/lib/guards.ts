import {
  isVideoDurationFrames,
  MAX_TILE_COUNT,
  RATIO_VALUES,
  type Ratio,
  type VideoDurationFrames,
} from '@atelier/shared';

// Canonical runtime type guards for narrowing `unknown` at trust boundaries
// (persisted cache blobs, error envelopes, local state). API responses and
// stream frames validate through the shared schemas instead.

const RATIOS: ReadonlySet<string> = new Set(RATIO_VALUES);

export function isRecord(value: unknown): value is Record<PropertyKey, unknown> {
  return typeof value === 'object' && value !== null;
}

export function isNonEmptyString(value: unknown): value is string {
  return typeof value === 'string' && value.length > 0;
}

export function isRatio(value: unknown): value is Ratio {
  return typeof value === 'string' && RATIOS.has(value);
}

export function isTileCount(value: unknown): value is 1 | 2 | 3 | 4 {
  return typeof value === 'number' && Number.isInteger(value) && value >= 1 && value <= MAX_TILE_COUNT;
}

export function isDurationFrames(value: unknown): value is VideoDurationFrames {
  return typeof value === 'number' && isVideoDurationFrames(value);
}
