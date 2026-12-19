import type { LanguageModelV4, SharedV4ProviderOptions } from '@ai-sdk/provider';
import type { ConnectionReport, ListedModel, TextProtocol, TextReasoningEffort } from '@atelier/shared';
import type { TextModelRecord, TextProviderRecord } from '../../db/textProviders';

// One adapter per wire protocol. The AI SDK provider packages shape the wire;
// adapters only pick the package and its settings for a stored row. The
// installed packages implement provider spec v4 (`LanguageModelV4`), not the
// v3 the spec text names; see the header of openaiCompatible.ts.

/** Version header Anthropic expects; shared by the SDK adapter and GET /v1/models. */
export const ANTHROPIC_VERSION = '2023-06-01';

/** Effort levels Anthropic supports, in display/capability order (no 'none' or 'minimal'). */
export const ANTHROPIC_EFFORT_LEVELS = ['low', 'medium', 'high', 'xhigh', 'max'] as const satisfies readonly TextReasoningEffort[];

/** A stored provider plus its plaintext credential, resolved at use time. */
export interface ResolvedProvider extends TextProviderRecord {
  /** Decrypted stored key or the env value; null when auth is 'none'. Never cached beyond the adapter instance. */
  readonly credential: string | null;
}

export interface TextProtocolAdapter {
  readonly protocol: TextProtocol;
  /**
   * Builds the language model for one model row. Built per call, not cached:
   * `fetch` is the bounded, redirect-rejecting fetch (`boundedFetch`) carrying
   * that call's byte cap and, for streams, its wire tap.
   */
  languageModel(
    provider: ResolvedProvider,
    model: TextModelRecord,
    fetch: typeof globalThis.fetch,
    options?: LanguageModelOptions,
  ): LanguageModelV4;
  /**
   * Call-time provider options for one reasoning level (null = none sent).
   * `wireNote` explains a level the protocol cannot express and left out.
   */
  reasoningOptions(level: TextReasoningEffort | null): ReasoningOptions;
  /**
   * GET list endpoint → ids + capability hints; bounded, redirect-rejecting,
   * no retry. A 404/405 answers `{ models: [], listUnsupported: true }`.
   */
  listModels(provider: ResolvedProvider, signal: AbortSignal): Promise<ListModelsResult>;
  /**
   * Cheap connection check used by "Test connection": the list endpoint, or,
   * with listing off, a 1-token completion against `probeModelId` (required
   * then; missing → TextConfigValidationError).
   */
  probeConnection(provider: ResolvedProvider, signal: AbortSignal, options?: ConnectionProbeOptions): Promise<ConnectionReport>;
}

export interface LanguageModelOptions {
  readonly thinkingBudget?: number;
  /**
   * Ask a streaming upstream for token usage where the protocol makes it
   * opt-in (OpenAI-compatible `stream_options.include_usage`). Absent: the
   * package default (not asked).
   */
  readonly includeUsage?: boolean;
}

export interface ReasoningOptions {
  readonly providerOptions: SharedV4ProviderOptions;
  readonly wireNote: string | null;
}

export interface ListModelsResult {
  readonly models: readonly ListedModel[];
  /** The provider has no list endpoint (404/405); the UI switches to manual entry. */
  readonly listUnsupported: boolean;
}

export interface ConnectionProbeOptions {
  /** Upstream model id for the 1-token completion when the list is off or unsupported. */
  readonly probeModelId?: string;
}
