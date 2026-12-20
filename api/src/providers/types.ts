import { EXT_MIME, MEDIA_EXT_MIME, MEDIA_EXTS } from '@atelier/shared';
import type { Backend, MediaExt, MediaMime, Ratio, RenderResolution, TileExt, TileMime } from '@atelier/shared';

// Structured logger an adapter writes operational events to (the app's pino
// logger satisfies it). Keep field names clear of the content-free
// formatter's redacted keys (e.g. `reason`).
export interface ProviderLogger {
  info(fields: Record<string, unknown>, message: string): void;
  warn(fields: Record<string, unknown>, message: string): void;
}

export const NOOP_PROVIDER_LOGGER: ProviderLogger = {
  info: () => undefined,
  warn: () => undefined,
};

export interface ProviderRequest {
  /** Prepared and validated by server-side scene planning, never taken from the client. */
  mossConditioning?: string;
  composeReferences?: boolean;
  prompt: string;
  modelId: string;
  ratio: Ratio;
  tileIndex: number;
  seed: number;
  /** Number of images to produce in this call. Defaults to 1. Non-batched
   *  providers always receive 1 and always yield a single terminal result. */
  count?: number;
  refImages?: readonly { bytes: Uint8Array; mime: TileMime }[];
  i2vSource?: { bytes: Uint8Array; ext: string };
  /**
   * Tail of the segment being extended (video + its audio), anchored at frame
   * 0 via `MiniMaxH3AddGuide` so H3 continues the motion and soundtrack it can
   * see. Only offered when the request extends an existing clip; a host whose
   * graph cannot consume it falls back to `i2vSource` and reports
   * `contextFrames: 0`.
   */
  i2vContext?: { bytes: Uint8Array; contextFrames: number };
  motionPrompt?: string;
  /** Clip length in frames for video models; drives the workflow's `length`. */
  durationFrames?: number;
  /**
   * The user's base-sampler step override for local models, resolved once per
   * batch at dispatch. Absent means the model's `defaultSteps`.
   */
  steps?: number;
  /**
   * The user's render size for this request's mode (text-to-image or with
   * reference pictures), resolved once per batch at dispatch. Absent means
   * the row's default size for that mode.
   */
  resolution?: RenderResolution;
  /**
   * Set only when the user turned "Downsize to 2K" off for this model,
   * resolved once per batch at dispatch: the image is delivered at the size
   * it was rendered instead of the row's `outputLongEdge`.
   */
  nativeOutput?: true;
}

export interface ProviderProgress {
  /** Overall 0..1 fraction; for multi-pass sampler graphs, weighted across passes. */
  progress: number;
  phase?: string;
  /** 1-based step within the active sampler pass. */
  step?: number;
  totalSteps?: number;
  /** 1-based sampler pass in execution order. */
  pass?: number;
  passCount?: number;
}

export interface ProviderGenerateOptions {
  onProgress?: (progress: ProviderProgress) => void;
  /** Canonical orchestrator budget, including step/frame scaling, for executor admission. */
  executionTimeoutMs?: number;
}

export type ProviderResult =
  | {
      status: 'partial';
      /** `data:` URL the orchestrator forwards verbatim to the client as a preview. */
      preview: string;
      /** Monotonic ordinal within this tile (cliproxy `partial_image_index`); orchestrator forwards as-is. */
      index: number;
      /** Zero-based image ordinal within a provider batch. Single-image providers
       *  and ComfyUI's first-latent sampler preview always emit 0. */
      batchIndex: number;
      seed: number;
    }
  | {
      status: 'ready';
      bytes: Uint8Array;
      ext: string;
      mime: string;
      seed: number;
      /** Batch ordinal (0-based). Single-image providers always emit 0. */
      index: number;
      /**
       * The upstream's rewrite of the prompt (gpt-image `revised_prompt`).
       * Prompt content: the orchestrator logs only its length.
       */
      revisedPrompt?: string;
      /**
       * Frames of guide context this clip was actually rendered with, and that
       * the stitcher must therefore discard from its front. Absent/0 whenever
       * the still-frame path ran, so it records what happened rather than what
       * was asked for.
       */
      contextFrames?: number;
      /**
       * Optional provider-owned cleanup that the orchestrator invokes only
       * after writeAtomic has durably stored the artifact. This must be
       * idempotent and best-effort: cleanup failure cannot invalidate a
       * successfully persisted image. Delivery is provider-owned and may remain
       * pending after the orchestrator commits success.
       */
      afterStored?: () => Promise<void>;
    }
  | {
      status: 'failed';
      error: unknown;
      seed: number;
      /** Batch ordinal (0-based). Single-image providers always emit 0. */
      index: number;
    };

export type ProviderErrorReason =
  | Readonly<{ kind: 'policy'; status?: number; raw?: string }>
  | Readonly<{ kind: 'no-image'; status?: number; raw?: string }>
  | Readonly<{ kind: 'too-large'; status?: number; raw?: string }>
  | Readonly<{ kind: 'unsupported'; status?: number; raw?: string }>
  | Readonly<{ kind: 'service-unavailable'; status?: number; raw?: string }>
  | Readonly<{ kind: 'http'; status: number; raw?: string }>;

/** Internal, closed probe categories. Never project provider error text to logs or wire. */
export const HEALTH_PROBE_CODES = [
  'privacy_transport', 'privacy_not_ready', 'host_transport',
  'inventory_transport', 'inventory_invalid', 'missing_file',
  'missing_clip_type', 'missing_node_class', 'privacy_row_incompatible',
] as const;

export type HealthProbeCode = (typeof HEALTH_PROBE_CODES)[number];

const HEALTH_PROBE_CODE_SET: ReadonlySet<string> = new Set(HEALTH_PROBE_CODES);

export function safeProbeCode(code: unknown): HealthProbeCode | 'unknown' {
  return typeof code === 'string' && HEALTH_PROBE_CODE_SET.has(code)
    ? code as HealthProbeCode
    : 'unknown';
}

const HOST_LEVEL_PROBE_CODES: ReadonlySet<HealthProbeCode> = new Set<HealthProbeCode>([
  'privacy_transport', 'privacy_not_ready', 'host_transport', 'inventory_transport', 'inventory_invalid',
]);

/**
 * True when the probe could not reach, trust or read the host at all, so the
 * condition is expected to clear on its own (a worker restart). The remaining
 * codes mean the host answered and this row's files, CLIP type or node classes
 * are missing, or the worker's privacy metadata rules this row out
 * (`privacy_row_incompatible`: a graph class outside its allowlist, or video
 * on a worker without video outputs), which waiting will not fix. An absent
 * code counts as row-level so an unclassified failure keeps the
 * fail-at-dequeue rule.
 */
export function isHostLevelProbeCode(code: HealthProbeCode | undefined): boolean {
  return code !== undefined && HOST_LEVEL_PROBE_CODES.has(code);
}

export type HealthResult =
  | { ok: true }
  | { ok: false; reason: string; probeCode?: HealthProbeCode };

export interface Provider {
  readonly id: string;
  readonly backend: Backend;
  /**
   * Produces results for one or more tiles. Implementations MUST honor
   * `signal` for all in-flight provider work; throwing an AbortError or the
   * signal reason is acceptable because the orchestrator coerces aborts into
   * the public `client disconnected` / `timed out` categories.
   *
   * The contract is: zero or more `partial` yields, followed by exactly one
   * terminal `ready` or `failed` per requested image, each carrying its unique
   * zero-based batch `index`, then completion. Non-batched providers receive
   * `count = 1` and therefore yield exactly one terminal with `index = 0`.
   */
  generate(req: ProviderRequest, signal: AbortSignal, options?: ProviderGenerateOptions): AsyncIterable<ProviderResult>;
  /**
   * Optional liveness probe. When present, the lifecycle health-probe poller
   * calls it to populate `Model.availability` in /api/models. Adapters that
   * omit it are treated as always-available (cloud providers are reachable
   * from the api host by definition; mocks don't have an upstream to probe).
   * Implementations MUST honor `signal` and complete quickly (≤2s budget) —
   * the poller passes a short-timeout signal that aborts on overrun.
   */
  healthCheck?(signal: AbortSignal, options?: HealthCheckOptions): Promise<HealthResult>;
}

export interface HealthCheckOptions {
  /**
   * Set by a user-forced probe. Adapters that reuse host metadata between
   * background rounds read it fresh instead; others can ignore it.
   */
  fresh?: boolean;
}

export function isAllowedArtifact(ext: string, mime: string): ext is MediaExt {
  for (const mediaExt of MEDIA_EXTS) {
    if (mediaExt === ext) return MEDIA_EXT_MIME[mediaExt] === mime;
  }
  return false;
}

export function toTileMime(ext: TileExt): TileMime {
  return EXT_MIME[ext];
}

export function toMediaMime(ext: MediaExt): MediaMime {
  return MEDIA_EXT_MIME[ext];
}
