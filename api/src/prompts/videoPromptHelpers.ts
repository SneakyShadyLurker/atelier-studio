// Shared helpers for MiniMax H3 video & story system prompts:
// - inert-data fence sanitization (`<<<MARKER ... MARKER>>>`)
// - clip-seconds normalization (default 5 s)
// - canonical output-only rule line shared between base I2V, extension, and T2V prompts

export const DEFAULT_CLIP_SECONDS = 5;

export const MOTION_OUTPUT_ONLY_RULE =
  'Output ONLY the final prompt in the exact structure above. No preamble, no extra labels, no quotes, no commentary.';

export function normalizeClipSeconds(seconds: number | undefined): number {
  return seconds !== undefined && Number.isFinite(seconds) && seconds > 0
    ? Math.round(seconds)
    : DEFAULT_CLIP_SECONDS;
}

export function formatClipSeconds(seconds: number | undefined): string {
  return String(normalizeClipSeconds(seconds));
}

function escapeRegExp(literal: string): string {
  return literal.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

/**
 * Neutralizes fence-forgeable runs (`"""`, ```` ``` ````, `<<`, `>>`) and the
 * underscore-separated marker token inside inert-data blocks (shared by
 * `motionEnhanceSystemPrompt` and `storyT2vSystemPrompt`).
 */
export function sanitizeFencedData(raw: string, markerToken: string): string {
  const pattern = new RegExp(escapeRegExp(markerToken), 'gi');
  return raw
    .replace(/"{3,}/g, '"')
    .replace(/`{3,}/g, '`')
    .replace(/<{2,}|>{2,}/g, ' ')
    .replace(pattern, markerToken.replaceAll('_', ' '));
}
