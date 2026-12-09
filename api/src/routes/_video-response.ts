import type { Context } from 'hono';
import { combineRanges, parse as parseRange } from 'range-parser';
import { VIDEO_MIME, type MediaExt } from '@atelier/shared';
import type { AppEnv } from '../server-env';
import {
  acquireDecryptedVideo,
  VIDEO_CACHE_IDLE_TTL_MS,
  type DecryptedVideoLease,
} from '../storage/decryptedVideoCache';
import { streamArtifact } from '../storage/files';
import { artifactResponseHeaders, artifactStreamResponse } from './_artifact-response';

// Bun's native sendfile Range response does not expose reader completion.
// Slice the leased file and stream with backpressure so eviction cannot refund
// a file still held by a slow response. range-parser owns the HTTP grammar.
export function videoResponse(lease: DecryptedVideoLease, request: Request, idleTimeoutMs = VIDEO_CACHE_IDLE_TTL_MS): Response {
  try {
    const size = lease.file.size;
    const headers = new Headers({ ...artifactResponseHeaders(VIDEO_MIME), 'Accept-Ranges': 'bytes' });
    let start = 0;
    let end = size - 1;
    let status = 200;
    const range = request.headers.get('Range');
    // These private/no-store responses publish no validator. If-Range therefore
    // cannot match, and the representation must be sent in full.
    if (request.method === 'GET' && range !== null && /^bytes=/i.test(range) && !request.headers.has('If-Range')) {
      const { code, type, ranges } = parseRange(size, range);
      if ((code & 1) === 0) {
        if (ranges.length === 0) {
          lease.release();
          headers.set('Content-Range', `bytes */${size}`);
          headers.set('Content-Length', '0');
          return new Response(null, { status: 416, headers });
        }
        const combined = combineRanges(ranges);
        if (type === 'bytes' && combined.length === 1) {
          const selected = combined[0];
          if (selected) {
            ({ start, end } = selected);
            status = 206;
            headers.set('Content-Range', `bytes ${start}-${end}/${size}`);
          }
        }
      }
    }
    headers.set('Content-Length', String(Math.max(0, end - start + 1)));
    if (request.method === 'HEAD' || size === 0) {
      lease.release();
      return new Response(null, { status, headers });
    }

    const reader = lease.file.slice(start, end + 1).stream().getReader();
    let closing: Promise<void> | undefined;
    let stopped = false;
    let idleTimer: ReturnType<typeof setTimeout> | undefined;
    let output: ReadableStreamDefaultController<Uint8Array>;
    const close = (reason?: unknown): Promise<void> => {
      stopped = true;
      clearTimeout(idleTimer);
      request.signal.removeEventListener('abort', onAbort);
      closing ??= (async () => {
        try { await reader.cancel(reason); }
        finally { reader.releaseLock(); lease.release(); }
      })();
      return closing;
    };
    const fail = async (error: unknown): Promise<void> => {
      await close(error).catch(() => undefined);
      // Error rather than close: a truncated response must not look like EOF
      // while retaining its original Content-Length. error() is safe after cancel.
      output.error(error);
    };
    const onAbort = (): void => { void fail(request.signal.reason).catch(() => undefined); };
    const refreshIdleTimer = (): void => {
      clearTimeout(idleTimer);
      idleTimer = setTimeout(() => { void fail(new Error('video playback idle timeout')).catch(() => undefined); }, idleTimeoutMs);
      idleTimer.unref();
    };
    const body = new ReadableStream<Uint8Array>({
      start(controller) {
        output = controller;
        // An abandoned response may never be pulled, so start its deadline now.
        refreshIdleTimer();
      },
      async pull(controller) {
        try {
          if (stopped) return;
          request.signal.throwIfAborted();
          const { done, value } = await reader.read();
          if (closing) return;
          if (done) { await close(); controller.close(); }
          else {
            if (value.byteLength > 0) refreshIdleTimer();
            controller.enqueue(value);
          }
        } catch (error) {
          await fail(error);
        }
      },
      cancel: close,
    }, { highWaterMark: 0 });
    request.signal.addEventListener('abort', onAbort, { once: true });
    if (request.signal.aborted) onAbort();
    return new Response(body, { status, headers });
  } catch (error) {
    lease.release();
    throw error;
  }
}

/**
 * Serves a seekable video artifact via the tmpfs lease cache, falling back to
 * streaming decryption for non-Range requests when the cache budget is full.
 * When `isCurrent` is supplied (sequence masters), stale publications abort
 * with 503 Retry-After instead of serving superseded bytes.
 */
export async function serveVideoArtifact(
  c: Context<AppEnv>,
  options: {
    readonly userId: string;
    readonly artifactId: string;
    readonly ext: MediaExt;
    readonly logKey: 'tileId' | 'sequenceId';
    readonly publicationKey?: string;
    readonly isCurrent?: () => boolean;
  },
): Promise<Response> {
  const { userId, artifactId, ext, logKey, publicationKey, isCurrent } = options;
  const video = await acquireDecryptedVideo(
    c.var.config.DATA_DIR,
    userId,
    artifactId,
    ext,
    publicationKey,
    isCurrent,
  );
  if (isCurrent && !isCurrent()) {
    video?.release();
    return c.body(null, 503, { 'Retry-After': '2' });
  }
  if (video) return videoResponse(video, c.req.raw);
  // No seekable copy available right now (cache budget full): a Range
  // request must not silently get a full-body 200 (iOS rejects it).
  if (c.req.header('Range')) return c.body(null, 503, { 'Retry-After': '2' });
  const artifact = await streamArtifact(
    c.var.config.DATA_DIR,
    'images',
    userId,
    artifactId,
    ext,
    { signal: c.req.raw.signal },
  );
  if (isCurrent && !isCurrent()) {
    await artifact?.stream.cancel().catch(() => undefined);
    return c.body(null, 503, { 'Retry-After': '2' });
  }
  if (!artifact) return c.body(null, 404);
  return artifactStreamResponse(artifact, artifactResponseHeaders(VIDEO_MIME), (error) => {
    c.var.logger.error({ err: error, [logKey]: artifactId }, 'artifact_decrypt_failed');
  });
}
