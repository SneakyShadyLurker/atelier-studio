import type {
  AiFillBackendFrame,
  AiFillBatchRequest,
  AiFillBatchSseEvent,
  AiFillRequest,
  AiFillSseEvent,
} from '@atelier/shared';
import { AiFillBackendFrameSchema, AiFillBatchResultSchema, AiFillResultSchema } from '@atelier/shared/wire-schemas';
import { ApiError } from './client';
import { consumeSseResult, openRetryingSseStream, parseTerminalSseErrorFromData } from './sse';

// Derived from the shared wire union so the client result type can't drift
// from what the api's `result` frame actually carries.
export type AiFillResolved = Extract<AiFillSseEvent, { event: 'result' }>['data'];
export type AiFillBatchResolved = Extract<AiFillBatchSseEvent, { event: 'result' }>['data'];

function isAiFillResult(value: unknown): value is AiFillResolved {
  return AiFillResultSchema.safeParse(value).success;
}

function isAiFillBatchResult(value: unknown): value is AiFillBatchResolved {
  return AiFillBatchResultSchema.safeParse(value).success;
}

/** The text model a fill announced: its row id and display name. */
export type AiFillModel = Pick<AiFillBackendFrame, 'modelId' | 'label'>;

// Advisory frame: a malformed one is dropped, never thrown. Any non-empty
// model id is accepted.
function backendFrameModel(data: unknown): AiFillModel | null {
  const frame = AiFillBackendFrameSchema.safeParse(data);
  return frame.success ? { modelId: frame.data.modelId, label: frame.data.label } : null;
}

async function resolveAiFillStream<T>(options: {
  readonly path: string;
  readonly req: unknown;
  readonly label: string;
  readonly guard: (data: unknown) => data is T;
  readonly signal?: AbortSignal;
  readonly onBackend?: (model: AiFillModel) => void;
}): Promise<T> {
  const { path, req, label, guard, signal, onBackend } = options;
  const { body, status, reqId } = await openRetryingSseStream(path, req, {
    errorFallback: `${label} failed`,
    noBodyMessage: `${label} response did not include a stream`,
    ...(signal ? { signal } : {}),
  });
  return consumeSseResult<T>(body, status, reqId, {
    result: (data) => {
      if (guard(data)) return data;
      throw new ApiError(status, `invalid ${label} result payload`, undefined, reqId);
    },
    error: (data) => {
      throw parseTerminalSseErrorFromData(data);
    },
  }, `${label} stream ended without a terminal event`, {
    backend: (data) => {
      const model = backendFrameModel(data);
      if (model) onBackend?.(model);
    },
  });
}

// Resolves {{ai-fill}} blanks via the SSE endpoint. The server streams 15s
// :keepalive frames then ONE terminal `result` (the filled prompt) or `error`
// (a safe message). Bounded retry applies only to 429 QUEUE_FULL (before any
// pool slot or upstream LLM call is acquired).
export function resolveAiFill(
  req: AiFillRequest,
  signal?: AbortSignal,
  onBackend?: (model: AiFillModel) => void,
): Promise<AiFillResolved> {
  return resolveAiFillStream({
    path: '/prompts/ai-fill',
    req,
    label: 'ai-fill',
    guard: isAiFillResult,
    ...(signal ? { signal } : {}),
    ...(onBackend ? { onBackend } : {}),
  });
}

export function resolveAiFillBatch(
  req: AiFillBatchRequest,
  signal?: AbortSignal,
  onBackend?: (model: AiFillModel) => void,
): Promise<AiFillBatchResolved> {
  return resolveAiFillStream({
    path: '/prompts/ai-fill/batch',
    req,
    label: 'ai-fill batch',
    guard: (data): data is AiFillBatchResolved =>
      isAiFillBatchResult(data) && data.items.length === req.items.length,
    ...(signal ? { signal } : {}),
    ...(onBackend ? { onBackend } : {}),
  });
}
