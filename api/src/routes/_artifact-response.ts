import type { Context } from 'hono';
import type { AppEnv } from '../server-env';
import { StorageSealedError } from '../storage/crypto';
import { streamArtifact } from '../storage/files';
import { ThumbQueueFullError } from '../storage/thumbRuntime';
import { NO_STORE_CACHE_CONTROL } from './_http';

// Single source of truth for how Atelier serves a binary artifact (image,
// thumb, upload). Every artifact response carries `X-Content-Type-Options:
// nosniff` and `Content-Disposition: inline` — these paths emit
// attacker-/provider-supplied bytes directly from atelier-api. The api origin
// now sets `default-src 'none'` (server.ts), so a top-level navigation to an
// artifact URL cannot execute script; nosniff + inline are belt-and-suspenders
// on top. Every read must reach authorization, including ordinary browser
// image requests that carry no session-scope header after an account switch.

// Authenticated bytes are never cached.
export function artifactResponseHeaders(mime: string): Record<string, string> {
  return {
    'Content-Type': mime,
    'X-Content-Type-Options': 'nosniff',
    'Content-Disposition': 'inline',
    'Cache-Control': NO_STORE_CACHE_CONTROL,
  };
}

// Serves a decrypted artifact stream (storage/files.ts streamArtifact) with its
// exact plaintext Content-Length. If the ciphertext fails to authenticate
// after headers are sent (truncation, tampering) the body errors — the client
// sees an aborted response, never a silently short "success" — and
// `onStreamError` records it. A body the reader gave up on (a disconnect, or
// the answer to a HEAD request) is not a failure and is not recorded.
export function artifactStreamResponse(
  artifact: { readonly stream: ReadableStream<Uint8Array>; readonly size: number },
  headers: Record<string, string>,
  onStreamError: (error: unknown) => void,
): Response {
  const reader = artifact.stream.getReader();
  let canceled = false;
  const body = new ReadableStream<Uint8Array>({
    async pull(controller) {
      try {
        const { done, value } = await reader.read();
        // Cancel settles a read that was still waiting; the controller is
        // closed by then and would throw.
        if (canceled) return;
        if (done) controller.close();
        else controller.enqueue(value);
      } catch (error) {
        if (canceled) return;
        onStreamError(error);
        controller.error(error);
      }
    },
    cancel(reason) {
      canceled = true;
      return reader.cancel(reason);
    },
  });
  return new Response(body, { headers: { ...headers, 'Content-Length': String(artifact.size) } });
}

/**
 * Serves a WebP thumbnail from cache when present, otherwise generates it via
 * `generate` and verifies the backing row still exists before answering.
 */
export async function serveThumbnailResponse(
  c: Context<AppEnv>,
  options: {
    readonly logKey: 'tileId' | 'uploadId';
    readonly logId: string;
    readonly thumbKey: string;
    readonly generate: (signal: AbortSignal) => Promise<Uint8Array>;
    readonly stillExists: () => boolean;
  },
): Promise<Response> {
  const logFields = { [options.logKey]: options.logId };
  const cached = await streamArtifact(
    c.var.config.DATA_DIR,
    'thumbs',
    c.var.userId,
    options.thumbKey,
    'webp',
    { signal: c.req.raw.signal },
  );
  if (cached) {
    return artifactStreamResponse(cached, artifactResponseHeaders('image/webp'), (error) => {
      c.var.logger.error({ err: error, ...logFields }, 'artifact_decrypt_failed');
    });
  }

  let thumbBytes: Uint8Array;
  try {
    thumbBytes = await options.generate(c.req.raw.signal);
  } catch (error) {
    if (error instanceof ThumbQueueFullError) {
      c.var.logger.warn(logFields, 'thumb queue full');
      return c.body(null, 503, { 'Retry-After': '5' });
    }
    if (error instanceof StorageSealedError) {
      c.var.logger.warn(logFields, 'thumb source read while storage sealed');
      return c.body(null, 503, { 'Retry-After': '5' });
    }
    c.var.logger.error({ err: error, ...logFields }, 'thumb generation failed');
    return c.body(null, 500);
  }

  if (!options.stillExists()) return c.body(null, 404);
  return new Response(thumbBytes, { headers: artifactResponseHeaders('image/webp') });
}
