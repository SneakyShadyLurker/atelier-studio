import {
  GptModerationNoticeSchema,
  RESCUE_UPSTREAM_ERROR_REASON,
  SSE_QUOTA_EXHAUSTED_CODE,
  SseTerminalErrorSchema,
} from '@atelier/shared';
import { createSseFrameAssembler, parseSseFrame } from '@atelier/shared/sse';
import type { BatchEvent, BrainstormSseEvent, DoneEvent, EnhanceSseEvent, QueueEvent, TileEvent } from '@atelier/shared';
import type { SseFrame } from '@atelier/shared/sse';
import {
  BatchEventSchema,
  BrainstormDoneSchema,
  BrainstormPromptSchema,
  DoneEventSchema,
  EnhanceDeltaSchema,
  QueueEventSchema,
  TileEventSchema,
} from '@atelier/shared/wire-schemas';
import { ApiError, apiFetch, extractApiError, request, responseRequestId } from './client';
import { classifyQueueFull, delay, jitterRetryDelayMs, MAX_QUEUE_FULL_RETRIES, QueueFullError } from './queueFullRetry';
import { isRecord } from '../lib/guards';
import { ModerationError, useModerationNotice } from '../lib/moderationNotice';

export class QuotaExhaustedError extends Error {
  constructor(readonly retryAfterSeconds: number | null) {
    super('Codex quota exhausted');
    this.name = 'QuotaExhaustedError';
  }
}

// A terminal writer response must not be replayed as a single batch fallback.
export class TextTerminalError extends Error {
  constructor(message: string, readonly refused: boolean) { super(message); }
}

export function parseTerminalSseErrorFromData(data: unknown): Error {
  const parsed = SseTerminalErrorSchema.safeParse(data);
  if (parsed.success && parsed.data.moderation) return new ModerationError(parsed.data.moderation);
  if (parsed.success && parsed.data.code === SSE_QUOTA_EXHAUSTED_CODE) {
    return new QuotaExhaustedError(parsed.data.retryAfterSeconds ?? null);
  }
  if (parsed.success && (parsed.data.code === 'refusal' || parsed.data.code === 'content-filter' || parsed.data.code === 'provider-error')) {
    return new TextTerminalError(parsed.data.message, parsed.data.code !== 'provider-error');
  }
  if (parsed.success && parsed.data.code === 'over-length') return new TextTerminalError(parsed.data.message, false);
  return new Error(parsed.success ? parsed.data.message : 'request failed');
}

// Variant that accepts the raw SSE frame data string.
export function parseTerminalSseError(data: string): Error {
  try {
    return parseTerminalSseErrorFromData(JSON.parse(data));
  } catch {
    return new Error('request failed');
  }
}

export type { SseFrame };

export type GenerateSseEvent =
  | { event: 'batch'; data: BatchEvent }
  | { event: 'queue'; data: QueueEvent }
  | { event: 'tile'; data: TileEvent }
  | { event: 'done'; data: DoneEvent };

interface ReadSseFramesOptions {
  onRead?: () => void;
}

function isBatchEvent(value: unknown): value is BatchEvent {
  return BatchEventSchema.safeParse(value).success;
}

function isQueueEvent(value: unknown): value is QueueEvent {
  return QueueEventSchema.safeParse(value).success;
}

function isPositiveInteger(value: unknown): value is number {
  return typeof value === 'number' && Number.isInteger(value) && value > 0;
}

function hasValidProgressSteps(value: Record<string, unknown>): boolean {
  const { step, totalSteps, pass, passCount } = value;
  return isPositiveInteger(step) && isPositiveInteger(totalSteps) && isPositiveInteger(pass)
    && isPositiveInteger(passCount) && step <= totalSteps && pass <= passCount;
}

// Client-side rule on top of TileEventSchema: a progress event's optional
// step set travels whole. A malformed set leaves the fraction usable, so the
// guard strips it from the original event (only when the rest is valid) and
// the UI never sees a partial set.
export function isTileEvent(value: unknown): value is TileEvent {
  if (isRecord(value) && value.status === 'progress' && !hasValidProgressSteps(value)) {
    const { step: _step, totalSteps: _totalSteps, pass: _pass, passCount: _passCount, ...rest } = value;
    if (!TileEventSchema.safeParse(rest).success) return false;
    delete value.step;
    delete value.totalSteps;
    delete value.pass;
    delete value.passCount;
    return true;
  }
  return TileEventSchema.safeParse(value).success;
}

function isDoneEvent(value: unknown): value is DoneEvent {
  return DoneEventSchema.safeParse(value).success;
}

export function toGenerateEvent(frame: SseFrame | undefined): GenerateSseEvent {
  if (!frame) throw new Error('missing SSE frame');
  const data = JSON.parse(frame.data) as unknown;
  if (frame.event === 'batch' && isBatchEvent(data)) return { event: 'batch', data };
  if (frame.event === 'queue' && isQueueEvent(data)) return { event: 'queue', data };
  if (frame.event === 'tile' && isTileEvent(data)) return { event: 'tile', data };
  if (frame.event === 'done' && isDoneEvent(data)) return { event: 'done', data };
  if (frame.event !== 'batch' && frame.event !== 'queue' && frame.event !== 'tile' && frame.event !== 'done') throw new Error(`unknown SSE event: ${frame.event}`);
  throw new Error(`invalid ${frame.event} SSE payload`);
}

export async function* readSseFrames(
  stream: ReadableStream<Uint8Array>,
  options: Readonly<ReadSseFramesOptions> = {},
): AsyncGenerator<SseFrame> {
  // The assembler keeps a partial-preview frame (hundreds of KB of base64
  // arriving in many chunks) as a chunk list and scans only each new chunk,
  // so reassembly stays linear in the frame size.
  const reader = stream.getReader();
  const decoder = new TextDecoder();
  const assembler = createSseFrameAssembler();
  const shownModeration = new Set<string>();
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      for (const raw of assembler.push(decoder.decode(value, { stream: true }))) {
        options.onRead?.();
        const frame = parseSseFrame(raw);
        if (frame) {
          // One presentation per reason per stream, even for multi-tile batches.
          // The typed error/tile still follows the normal terminal lifecycle.
          // A notice only shows when `data.moderation` parses, so frames that
          // cannot carry one (e.g. large partial-preview tiles) skip the sniff
          // instead of paying for a second JSON parse and validation.
          if ((frame.event === 'error' || frame.event === 'tile' || frame.event === 'rescue-failed')
            && frame.data.includes('"moderation"')) {
            try {
              const data: unknown = JSON.parse(frame.data);
              const notice = GptModerationNoticeSchema.safeParse(isRecord(data) ? data.moderation : undefined);
              const terminal = frame.event === 'tile'
                ? isTileEvent(data) && data.status === 'failed'
                : frame.event === 'error'
                  ? SseTerminalErrorSchema.safeParse(data).success
                  : isRecord(data) && data.reason === RESCUE_UPSTREAM_ERROR_REASON;
              if (terminal && notice.success) {
                const key = `${notice.data.target}:${notice.data.reason}:${notice.data.categories?.slice().sort().join(',') ?? ''}`;
                if (!shownModeration.has(key)) {
                  shownModeration.add(key);
                  useModerationNotice.getState().show(notice.data);
                }
              }
            } catch { /* Terminal parsing below remains authoritative. */ }
          }
          yield frame;
        }
      }
    }
  } finally {
    // cancel() (not releaseLock()) so abandoning this generator without an
    // accompanying fetch abort still tears down the underlying response body.
    // Matches the api-side SSE primitive (api/src/providers/_sse.ts).
    await reader.cancel().catch(() => { /* best-effort body teardown */ });
  }
}

export async function* parseSseStream(
  stream: ReadableStream<Uint8Array>,
  options: Readonly<ReadSseFramesOptions> = {},
): AsyncGenerator<GenerateSseEvent> {
  for await (const frame of readSseFrames(stream, options)) {
    yield toGenerateEvent(frame);
  }
}

function toEnhanceEvent(frame: SseFrame): EnhanceSseEvent {
  const data = JSON.parse(frame.data) as unknown;
  const delta = frame.event === 'delta' ? EnhanceDeltaSchema.safeParse(data) : undefined;
  if (delta?.success) return { event: 'delta', data: { text: delta.data.text } };
  // The done frame's payload carries nothing the client reads.
  if (frame.event === 'done') return { event: 'done', data: {} };
  if (frame.event === 'error') {
    throw parseTerminalSseError(frame.data);
  }
  if (frame.event !== 'delta' && frame.event !== 'done') {
    throw new Error(`unknown SSE event: ${frame.event}`);
  }
  throw new Error(`invalid ${frame.event} SSE payload`);
}

export async function* parseEnhanceStream(stream: ReadableStream<Uint8Array>): AsyncGenerator<EnhanceSseEvent> {
  for await (const frame of readSseFrames(stream)) {
    yield toEnhanceEvent(frame);
  }
}

function toBrainstormEvent(frame: SseFrame): BrainstormSseEvent {
  const data = JSON.parse(frame.data) as unknown;
  const prompt = frame.event === 'prompt' ? BrainstormPromptSchema.safeParse(data) : undefined;
  if (prompt?.success) return { event: 'prompt', data: { index: prompt.data.index, text: prompt.data.text } };
  const done = frame.event === 'done' ? BrainstormDoneSchema.safeParse(data) : undefined;
  if (done?.success) return { event: 'done', data: { count: done.data.count } };
  if (frame.event === 'error') {
    throw parseTerminalSseError(frame.data);
  }
  if (frame.event !== 'prompt' && frame.event !== 'done') {
    throw new Error(`unknown SSE event: ${frame.event}`);
  }
  throw new Error(`invalid ${frame.event} SSE payload`);
}

export async function* parseBrainstormStream(stream: ReadableStream<Uint8Array>): AsyncGenerator<BrainstormSseEvent> {
  for await (const frame of readSseFrames(stream)) {
    yield toBrainstormEvent(frame);
  }
}

// Open a POST request whose response is an SSE stream. Owns the shared
// preamble — ok-check (JSON error envelope → ApiError), content-type
// assertion, body presence — so every streaming module pipes the returned
// stream into its own event parser instead of re-rolling the checks.
export async function openSseStream(
  path: string,
  body: unknown,
  label: string,
  signal?: AbortSignal,
): Promise<ReadableStream<Uint8Array>> {
  const init: RequestInit = {
    method: 'POST',
    headers: { Accept: 'text/event-stream', 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  };
  if (signal) init.signal = signal;
  const response = await apiFetch(path, init);
  if (!response.ok) {
    const details = await extractApiError(response, `${label} failed`);
    throw new ApiError(response.status, details.message, details.body, responseRequestId(response));
  }
  if (!response.headers.get('content-type')?.includes('text/event-stream')) {
    throw new ApiError(response.status, 'unexpected response content-type', undefined, responseRequestId(response));
  }
  if (!response.body) throw new Error(`${label} response did not include a stream`);
  return response.body;
}

export interface OpenedSseStream {
  readonly body: ReadableStream<Uint8Array>;
  readonly status: number;
  readonly reqId: string | undefined;
}

/**
 * Opens a POST SSE stream with bounded retry on 429 `QUEUE_FULL` admission
 * rejections (before any pool slot or upstream LLM call is acquired).
 */
export async function openRetryingSseStream(
  path: string,
  body: unknown,
  options: {
    readonly errorFallback: string;
    readonly noBodyMessage: string;
    readonly signal?: AbortSignal;
    readonly jitter?: boolean;
  },
): Promise<OpenedSseStream> {
  const { errorFallback, noBodyMessage, signal, jitter = true } = options;
  const init: RequestInit = {
    method: 'POST',
    headers: { Accept: 'text/event-stream', 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  };
  if (signal) init.signal = signal;

  for (let attempt = 0; ; attempt++) {
    if (signal?.aborted) throw new DOMException('aborted', 'AbortError');
    const res = await apiFetch(path, init);

    if (res.status === 429) {
      const backoffMs = await classifyQueueFull(res);
      if (backoffMs !== null) {
        if (attempt < MAX_QUEUE_FULL_RETRIES) {
          await delay(jitter ? jitterRetryDelayMs(backoffMs) : backoffMs, signal);
          continue;
        }
        throw new QueueFullError(backoffMs);
      }
      throw new ApiError(429, errorFallback, undefined, responseRequestId(res));
    }

    const reqId = responseRequestId(res);
    if (!res.ok) {
      const details = await extractApiError(res, errorFallback);
      throw new ApiError(res.status, details.message, details.body, reqId);
    }
    if (!res.body) throw new ApiError(res.status, noBodyMessage, undefined, reqId);
    return { body: res.body, status: res.status, reqId };
  }
}

// A resolver for a single SSE terminal frame: it either returns the result
// (resolving the consumer) or throws (rejecting it). The frame data is parsed
// once before dispatch.
export type SseTerminalHandler<T> = (data: unknown) => T;

// Shared consumer for SSE responses that carry their result in a single
// terminal frame (the long-LLM draft/rescue routes — see api/src/lifecycle
// /llm-sse.ts). `handlers` maps an event name to its resolver; the first
// matching frame terminates the stream. Unmatched events are skipped so
// keepalive/progress frames pass through. If the body closes without any
// handler firing, throws ApiError(streamEndedMessage).
export async function consumeSseResult<T>(
  body: ReadableStream<Uint8Array>,
  status: number,
  reqId: string | undefined,
  handlers: Readonly<Record<string, SseTerminalHandler<T>>>,
  streamEndedMessage: string,
  advisoryHandlers?: Readonly<Record<string, (data: unknown) => void>>,
): Promise<T> {
  for await (const frame of readSseFrames(body)) {
    const advisoryHandler = advisoryHandlers?.[frame.event];
    if (advisoryHandler) {
      try {
        advisoryHandler(JSON.parse(frame.data));
      } catch {
        // Advisory frames are decoration: malformed data or a consumer failure
        // must never change the stream's terminal outcome.
      }
      continue;
    }
    const handler = handlers[frame.event];
    if (!handler) continue;
    let data: unknown;
    try {
      data = JSON.parse(frame.data);
    } catch {
      // A malformed terminal frame still rejects with a typed ApiError, not a
      // raw SyntaxError (matches parseTerminalSseError's graceful behavior).
      throw new ApiError(status, `malformed ${frame.event} SSE frame`, undefined, reqId);
    }
    return handler(data);
  }
  throw new ApiError(status, streamEndedMessage, undefined, reqId);
}

export interface RequestSseResultOptions<T> {
  signal?: AbortSignal;
  guard: (value: unknown) => value is T;
  noBodyMessage: string;
  invalidPayloadMessage: string;
  errorFallback: string;
  streamEndedMessage: string;
}

// POST a request whose result streams back as SSE (long upstream LLM call vs
// the Cloudflare ~100s edge cutoff). Pre-LLM validation still returns plain
// JSON errors (4xx) — `request()` throws ApiError for those. The single `done`
// frame is validated via `guard` and relayed as the resolved payload so
// callers keep their original `Promise<T>` contract; an `error` frame rejects.
export async function requestSseResult<T>(
  path: string,
  body: unknown,
  options: Readonly<RequestSseResultOptions<T>>,
): Promise<T> {
  const init: RequestInit = {
    method: 'POST',
    headers: { Accept: 'text/event-stream', 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  };
  if (options.signal) init.signal = options.signal;
  const response = await request(path, init);
  const reqId = responseRequestId(response);
  if (!response.body) throw new ApiError(response.status, options.noBodyMessage, undefined, reqId);
  return consumeSseResult<T>(response.body, response.status, reqId, {
    done: (data) => {
      if (options.guard(data)) return data;
      throw new ApiError(response.status, options.invalidPayloadMessage, undefined, reqId);
    },
    error: (data) => {
      throw parseTerminalSseErrorFromData(data);
    },
  }, options.streamEndedMessage);
}
