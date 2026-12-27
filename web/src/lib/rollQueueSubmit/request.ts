import { MAX_PROMPT_CHARS, RETRY_AFTER_FIELD, type ApiErrorCode, type GenerateRequest } from '@atelier/shared';
import { aiFillMeasuredLength, hasAiFillTokens } from '@atelier/shared/ai-fill';
import type { QueuedRoll, RollSubmission } from '../../store/atelier';
import { ApiError } from '../../api/client';
import { clampRetryAfterMs } from '../../api/queueFullRetry';
import { apiErrorCode } from '../errorCopy';
import { isRecord } from '../guards';
import { nextSeed } from '../seed';
import { resolveComposerPrompt, type ComposerLibrary } from '../resolveComposerPrompt';
import type { FireItem, PrepareContext } from './types';
import { isAbortError } from '../abort';

/**
 * The Composer prompt with its template grammar ({{var::}}, {{random::}},
 * {{roll::}}, …) rolled fresh for one press, so the model receives finished
 * text. A prompt that cannot be sent says why in a toast and gives null, so a
 * press is never a silent no-op behind an enabled button.
 */
export function resolvePressPrompt(
  prompt: string,
  library: ComposerLibrary | undefined,
  libraryPending: boolean,
  addToast: PrepareContext['addToast'],
): string | null {
  if (libraryPending && (prompt.includes('{{var::') || hasAiFillTokens(prompt))) {
    addToast('Prompt Library still loading — try again in a moment.', 'soft');
    return null;
  }
  const resolved = resolveComposerPrompt(prompt, library, nextSeed());
  if (resolved.warnings.length > 0) {
    addToast(resolved.warnings[0] ?? 'Some prompt tokens could not be resolved', 'soft');
  }
  const text = resolved.text.trim();
  // Static skeleton only (aiFillMeasuredLength); the FINAL filled text is
  // re-checked post-fill and server-side.
  const measuredLength = aiFillMeasuredLength(text);
  if (measuredLength > MAX_PROMPT_CHARS) {
    addToast(`Prompt is too long after expanding tokens — ${measuredLength} / ${MAX_PROMPT_CHARS} chars.`, 'error');
    return null;
  }
  if (text.length === 0) {
    // Non-empty raw prompt that resolved to nothing (comment / noop only).
    addToast('Prompt resolved to empty — nothing to generate.', 'soft');
    return null;
  }
  return text;
}

/** Reuse the press key and settings when a composer item becomes a durable roll. */
export function composerRoll(item: FireItem): QueuedRoll {
  return {
    id: item.key,
    text: item.text,
    seed: nextSeed(),
    source: 'composer',
    ...(item.provenance ? { provenance: item.provenance } : {}),
    ...(item.submission ? { submission: item.submission } : {}),
  };
}

// A generate() rejection means a batch was already CREATED (real / billable) iff
// it is a StreamTruncatedError carrying a string batchId — a mid-stream drop after
// the batch row existed. Duck-typed rather than importing StreamTruncatedError as
// a value, because `hooks/useGenerate` is module-mocked in several tests (e.g.
// App.rollQueue) without re-exporting the class; a value import would break those
// mocks. The class sets `name = 'StreamTruncatedError'` and a `batchId` field.
export function batchAlreadyStarted(reason: unknown): boolean {
  return (
    typeof reason === 'object'
    && reason !== null
    && (reason as { name?: unknown }).name === 'StreamTruncatedError'
    && typeof (reason as { batchId?: unknown }).batchId === 'string'
  );
}

// A generate() rejection is QUEUE_FULL backpressure (the per-user queued-batch cap
// at /api/generate) — re-queue the roll and retry — iff it is a 429 carrying the
// QUEUE_FULL wire code. Crucially NOT VIDEO_BUSY, which /api/generate also emits at
// 429 but is a single-flight video guard, not drainable capacity.
export function generateBackpressure(reason: unknown): number | null {
  if (!(reason instanceof ApiError) || reason.status !== 429) return null;
  if (apiErrorCode(reason) !== ('QUEUE_FULL' satisfies ApiErrorCode)) return null;
  const retryAfter = isRecord(reason.body) ? reason.body[RETRY_AFTER_FIELD] : undefined;
  return clampRetryAfterMs(typeof retryAfter === 'number' ? retryAfter : undefined);
}

export type SubmissionFailure =
  | { readonly kind: 'started' }
  | { readonly kind: 'aborted' }
  | { readonly kind: 'uncertain' }
  | { readonly kind: 'backpressure'; readonly retryAfterMs: number }
  | { readonly kind: 'failed' };

/** One classification boundary for both queue and standalone POST admission. */
export function classifySubmissionFailure(reason: unknown, request?: GenerateRequest): SubmissionFailure {
  // A transport failure can lose the acceptance receipt after the server
  // committed a fill. Keep the same key for the explicit recovery action.
  if ((request?.aiFill || request?.retryAiFillBatchId) && reason instanceof TypeError) return { kind: 'uncertain' };
  if (batchAlreadyStarted(reason)) return { kind: 'started' };
  if (isAbortError(reason)) return { kind: 'aborted' };
  if (reason instanceof DOMException && reason.name === 'TimeoutError') return { kind: 'uncertain' };
  const retryAfterMs = generateBackpressure(reason);
  return retryAfterMs === null ? { kind: 'failed' } : { kind: 'backpressure', retryAfterMs };
}

/** Preserve the exact prepared POST settings for an explicit same-key retry. */
export function uncertainSubmissionItem(item: FireItem, request: GenerateRequest): FireItem {
  const { prompt: _prompt, seed, idempotencyKey: _key, provenance: _provenance, ...fields } = request;
  return {
    ...item,
    submission: { request: fields, lockedSeed: seed ?? null, wantsMotion: false, motionFields: {}, prepared: true },
  };
}

/**
 * The wire request for one prepared item. `base` is the draft's request;
 * `clampedCount` is its count clamped to the model's per-batch cap.
 *
 * Image seed: random PER generation so spamming Generate on an unchanged prompt
 * yields mild variance — UNLESS the user explicitly locked the seed in the
 * picker (`lockedImageSeed`), in which case reproduce it. This is the
 * server-side image seed (distinct from the picker's token-resolution seed).
 * Without it the server falls back to a FIXED deterministic seed
 * (`(req.seed ?? 1) + tileIndex`), which made every repeat of the same prompt
 * produce byte-identical images.
 */
export function makeGenerateRequest(
  base: GenerateRequest,
  item: FireItem,
  clampedCount: number,
  lockedImageSeed: number | null,
): GenerateRequest {
  const { provenance: _drop, ...rest } = base;
  return {
    ...rest,
    prompt: item.text,
    count: clampedCount,
    // Fresh random seed per fired item when unlocked (so two queued rolls of
    // the same text still differ); the locked seed otherwise.
    seed: lockedImageSeed ?? nextSeed(),
    // For I2V the workflow reads {{motionPrompt}} = params.motionPrompt ?? prompt.
    // base.motionPrompt is the RAW text, so sync it to the (possibly enhanced)
    // item text — otherwise the enhanced prompt never reaches H3.
    ...(base.motionPrompt !== undefined ? { motionPrompt: item.text } : {}),
    ...(item.provenance ? { provenance: item.provenance } : {}),
    idempotencyKey: item.key,
  };
}

/** The wire request for one prepared item under a press's settings. */
export function makeSubmissionRequest(submission: RollSubmission, item: FireItem): GenerateRequest {
  if (submission.prepared) {
    return {
      ...submission.request,
      prompt: submission.request.aiFill || submission.request.retryAiFillBatchId ? '' : item.text,
      idempotencyKey: item.key,
      ...(submission.lockedSeed !== null ? { seed: submission.lockedSeed } : {}),
      ...(item.provenance ? { provenance: item.provenance } : {}),
    };
  }
  return makeGenerateRequest(
    { ...submission.request, prompt: item.text },
    item,
    submission.request.count,
    submission.lockedSeed,
  );
}
