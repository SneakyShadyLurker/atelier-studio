import type { TextProviderRecord } from '../../db/textProviders';
import { isLikelyContentFilterFailure } from '../../prompts/modelOutput';

/** One original request and five retries, shared by every layer of one prompt. */
export const TEXT_ATTEMPTS = 6;

export class TextAttempts {
  constructor(public remaining = TEXT_ATTEMPTS) {}

  take(): void {
    if (this.remaining <= 0) throw new Error('Text attempt budget exhausted');
    this.remaining -= 1;
  }
}

/** The seeded cloud gateway often runs on a private host. Presets take
 * precedence over an address, and an unknown public host defaults to cloud. */
export function isLocalWriter(provider: Pick<TextProviderRecord, 'baseUrl' | 'preset'>): boolean {
  const { preset } = provider;
  if (preset === 'ollama' || preset === 'lm-studio') return true;
  if (preset && !preset.startsWith('custom-')) return false;
  let host: string;
  try { host = new URL(provider.baseUrl).hostname.toLowerCase().replace(/\.$/, ''); }
  catch { return false; }
  if (/^cliproxy(?:api)?(?:\.|$)/.test(host)) return false;
  return host === 'localhost' || host === 'host.docker.internal'
    || /\.(?:localhost|local|lan)$/.test(host)
    || /^(?:127|10|192\.168|172\.(?:1[6-9]|2\d|3[01])|169\.254)\.(?:\d+\.)*\d+$/.test(host)
    || host === '[::1]' || /^\[(?:f[cd][0-9a-f]{2}|fe[89ab][0-9a-f]):/.test(host);
}

/** A provider refusal is independent of our own pre-flight policy checks. */
export function isWriterRefusal(failure: {
  readonly kind?: string;
  readonly status: number | null;
  readonly detail: string;
  readonly moderation?: unknown;
}): boolean {
  if (failure.moderation || failure.kind === 'quota' || failure.status === 401 || failure.status === 429) return false;
  return failure.kind === 'content-filter' || failure.detail === 'refusal'
    || isLikelyContentFilterFailure(failure.detail);
}

/** Retry through the text policy without counting refusals against availability. */
export class LocalRefusal extends Error {
  constructor() { super('content-filter'); }
}
