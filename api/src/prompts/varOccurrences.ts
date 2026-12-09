import type { ParsedVarToken } from '@atelier/shared';
import { scanVarOccurrences } from '@atelier/shared/template-tokens';

export type VarOccurrenceRef = ParsedVarToken;

// Scans EVERY {{var::name(@N)?}} token in the body, including those nested
// inside {{random::}} branches, via the canonical shared scanner so API and web
// stay in lockstep on comment stripping, nested braces, and whitespace-padded
// `@N` subject suffixes.
export function extractOccurrences(body: string): VarOccurrenceRef[] {
  return scanVarOccurrences(body);
}

/** Distinct list names from scanned occurrences in first-seen order. */
export function distinctListNames(occurrences: readonly VarOccurrenceRef[]): string[] {
  const out: string[] = [];
  const seen = new Set<string>();
  for (const { listName } of occurrences) {
    if (!seen.has(listName)) {
      seen.add(listName);
      out.push(listName);
    }
  }
  return out;
}
