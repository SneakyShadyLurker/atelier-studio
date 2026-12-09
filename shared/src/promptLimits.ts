// Maximum prompt length the api accepts. Wire-contract bound shared by the
// generate + enhance route schemas and the composer character meter.
export const MAX_PROMPT_CHARS = 6000;

// Prompt-library request bounds, enforced by the api route schemas and mirrored
// by the web inputs so the UI never lets users type text that 400s on save.
// Every list and template name field.
export const PROMPT_LIBRARY_NAME_MAX_CHARS = 64;
// Free-text description seeding an AI list draft.
export const LIST_DESCRIPTION_MAX_CHARS = 2_000;
// Free-text description seeding an AI template draft, or the change
// instructions for reworking an existing template body.
export const TEMPLATE_DESCRIPTION_MAX_CHARS = 2_000;
// Optional free-text notes on a prompt template.
export const TEMPLATE_NOTES_MAX_CHARS = 4_000;
// Optional free-text description on a tag dimension.
export const DIMENSION_DESCRIPTION_MAX_CHARS = 2_000;
// Variable option selection weight bounds (0 = manual-only, default = 1).
export const LIST_OPTION_WEIGHT_MIN = 0;
export const LIST_OPTION_WEIGHT_MAX = 100;
export const LIST_OPTION_DEFAULT_WEIGHT = 1;
