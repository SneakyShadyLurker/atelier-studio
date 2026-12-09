import { Hono } from 'hono';
import { isVideoMime } from '@atelier/shared';
import type { AppEnv } from '../server-env';
import { streamArtifact } from '../storage/files';
import { ensureThumbnail } from '../storage/thumbnail';
import { ImageParamSchema } from './images.schema';
import { parseParams } from './_http';
import { selectDoneTile } from '../db/doneTile';
import { artifactResponseHeaders, artifactStreamResponse, serveThumbnailResponse } from './_artifact-response';
import { serveVideoArtifact } from './_video-response';

export const imagesRoutes = new Hono<AppEnv>()
  .get('/img/:tileId', async (c) => {
    const params = parseParams(c, ImageParamSchema);
    if (!params.ok) return params.response;
    const row = selectDoneTile(c.var.db, params.value.tileId, c.var.userId);
    if (!row) return c.body(null, 404);
    // Clips need HTTP Range (iOS playback, seeking): serve a short-lived
    // tmpfs copy through a reader lease, retaining its budget until EOF/cancel.
    if (isVideoMime(row.mime)) {
      return serveVideoArtifact(c, {
        userId: c.var.userId,
        artifactId: params.value.tileId,
        ext: row.ext,
        logKey: 'tileId',
      });
    }
    // Streams and authenticates the age-encrypted artifact chunk by chunk —
    // no whole-file buffering on the highest-volume GET in the api.
    const artifact = await streamArtifact(c.var.config.DATA_DIR, 'images', c.var.userId, params.value.tileId, row.ext, {
      signal: c.req.raw.signal,
    });
    if (!artifact) return c.body(null, 404);
    return artifactStreamResponse(artifact, artifactResponseHeaders(row.mime), (error) => {
      c.var.logger.error({ err: error, tileId: params.value.tileId }, 'artifact_decrypt_failed');
    });
  })
  .get('/img/:tileId/thumb', async (c) => {
    const params = parseParams(c, ImageParamSchema);
    if (!params.ok) return params.response;
    const { tileId } = params.value;
    const row = selectDoneTile(c.var.db, tileId, c.var.userId);
    if (!row) return c.body(null, 404);

    return serveThumbnailResponse(c, {
      logKey: 'tileId',
      logId: tileId,
      thumbKey: tileId,
      generate: (signal) => ensureThumbnail({
        db: c.var.db, dataDir: c.var.config.DATA_DIR, userId: c.var.userId,
        tileId, ext: row.ext, mime: row.mime, logger: c.var.logger,
      }, signal),
      stillExists: () => selectDoneTile(c.var.db, tileId, c.var.userId) !== null,
    });
  });
