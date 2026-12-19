// When each Settings section has anything to show. The sections and the
// panel around them (which owns the "nothing here" state) read the same rule.
// Responses are not validated: a malformed one counts as nothing to show.

function isNonEmptyList(value: unknown): boolean {
  return Array.isArray(value) && value.length > 0;
}

export function hasModelSteps(data: { models: unknown }): boolean {
  return isNonEmptyList(data.models);
}

export function hasModelResolution(data: { models: unknown; options: unknown }): boolean {
  return isNonEmptyList(data.models) && isNonEmptyList(data.options);
}

export function hasPromptCondense(data: { available: boolean }): boolean {
  return data.available;
}
