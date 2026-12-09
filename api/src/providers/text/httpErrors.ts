import { redactSecrets } from '../../observability/redact';

export const REDIRECT_REFUSAL_MESSAGE =
  'The server answered with a redirect. Enter the address it redirects to instead.';

/** Walks `err` and its `.cause` chain with cycle detection, returning the first match. */
export function findInCauseChain<T>(err: unknown, predicate: (value: unknown) => value is T): T | null {
  const seen = new Set<unknown>();
  for (let current: unknown = err; current !== undefined && current !== null && !seen.has(current); current = current instanceof Error ? current.cause : undefined) {
    if (predicate(current)) return current;
    seen.add(current);
  }
  return null;
}

/** Redacts known token shapes and the provider's own credential. */
export function redactFor(credential: string | null, text: string): string {
  const scrubbed = credential === null || credential === '' ? text : text.split(credential).join('[redacted]');
  return redactSecrets(scrubbed);
}

/** A short, redacted excerpt of an upstream body for plain messages. */
export function bodyExcerpt(credential: string | null, body: string | undefined): string {
  // Redact before cutting: a key straddling the cut would otherwise leak a prefix.
  const flat = redactFor(credential, (body ?? '').replace(/\s+/g, ' ').trim());
  return flat.length > 160 ? `${flat.slice(0, 160)}…` : flat;
}

/** True when `err` (or anything in its `.cause` chain) came from fetch refusing a redirect. */
export function isRedirectRefusal(err: unknown): boolean {
  return findInCauseChain(err, (v): v is Error => v instanceof Error && /redirect/i.test(v.message)) !== null;
}

/** Canonical plain-English message when an upstream text provider returns 401/403. */
export function authRefusalMessage(status: number): string {
  return `The server refused the key (${status}). Check the API key.`;
}
