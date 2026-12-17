/** Longest text provider name or text model display name (API, store, UI). */
export const TEXT_DISPLAY_NAME_MAX_CHARS = 60;
/** Longest upstream model id of a text model row (API, store, UI). */
export const TEXT_MODEL_ID_MAX_CHARS = 200;

/** Numeric capability bounds for admin text model configuration (API schema, DB store, UI). */
export const TEXT_MODEL_LIMITS = {
  sortOrder: { min: 0, max: 1_000_000 },
  maxImages: { min: 1, max: 1_000 },
  temperature: { min: 0, max: 2 },
  topP: { min: 0, max: 1 },
  presencePenalty: { min: -2, max: 2 },
  fixedOutputTokens: { min: 1, max: 1_000_000 },
} as const;

/** Numeric lane and warm-up bounds for admin text provider configuration (API schema, DB store, UI). */
export const TEXT_PROVIDER_LIMITS = {
  maxConcurrency: { min: 1, max: 64 },
  idleUnloadSeconds: { min: 30, max: 86_400 },
} as const;
