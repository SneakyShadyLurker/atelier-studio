import { Hono } from 'hono';
import type { MediaExt } from '@atelier/shared';
import type { AppEnv } from '../server-env';
import { DONE_VIDEO_TILE_PREDICATE } from '../db/doneTile';
import { reportIfCorruption } from '../db/integrity';
import { getSequenceTail } from '../db/sequences';
import { isAbortError } from '../lifecycle/abort';
import {
  applySequenceMutationEffect,
  unlinkTailOrDissolve,
  type SequenceMutationEffect,
} from '../orchestrator/sequenceLifecycle';
import { StorageSealedError } from '../storage/crypto';
import { withDecryptedArtifactFiles } from '../storage/decryptedTemp';
import { serveVideoArtifact } from './_video-response';
import { extractLastFramePng } from '../storage/lastFrame';
import {
  InvalidUploadSizeError,
  storeUpload,
} from '../storage/uploadStore';
import { ImageTooLargeError, UnsupportedImageError } from '../storage/normalizeUpload';
import { TranscodeTimeoutError } from '../storage/heicDecode';
import { clientClosedResponse, parseParams, storageSealedResponse } from './_http';
import { HandoffTileParamSchema, SequenceParamSchema } from './sequences.schema';
import { videoSequencesGate } from './sequences.gate';
import { UploadQueueFullError, withUploadSlot } from './uploads-runtime';

interface HandoffTileRow {
  readonly ext: MediaExt;
}

interface MasterRow {
  readonly user_id: string;
  readonly master_updated_at: number | null;
}

let beforeTailMutationForTests: (() => void) | null = null;

export function setBeforeTailMutationForTests(hook: (() => void) | null): void {
  beforeTailMutationForTests = hook;
}

export const sequencesRoutes = new Hono<AppEnv>()
  // Path-scoped: a sub-app `*` would gate every /api path mounted after it.
  .use('/tiles/:tileId/handoff-frame', videoSequencesGate)
  .use('/sequences/*', videoSequencesGate)
  .post('/tiles/:tileId/handoff-frame', async (c) => {
    if (c.req.raw.body) return c.json({ error: 'handoff frame requests must have no body' }, 400);
    const params = parseParams(c, HandoffTileParamSchema);
    if (!params.ok) return params.response;
    const tile = c.var.db.query<HandoffTileRow, [string, string]>(
      `SELECT t.ext
         FROM tiles t
         JOIN batches b ON b.id = t.batch_id AND b.user_id = t.user_id
        WHERE t.id = ?
          AND t.user_id = ?
          AND ${DONE_VIDEO_TILE_PREDICATE}`,
    ).get(params.value.tileId, c.var.userId);
    if (!tile) return c.body(null, 404);

    try {
      const processHandoff = async (): Promise<Response> => {
        const signal = c.req.raw.signal;
        const png = await withDecryptedArtifactFiles(
          c.var.config.DATA_DIR,
          [{ root: 'images', userId: c.var.userId, artifactId: params.value.tileId, ext: tile.ext }],
          { signal },
          ([path]) => {
            if (path === undefined) throw new Error('decrypted handoff source missing');
            return extractLastFramePng(path, { signal });
          },
        );
        if (png === null) return c.body(null, 404);
        const upload = await storeUpload({
          db: c.var.db,
          dataDir: c.var.config.DATA_DIR,
          logger: c.var.logger,
          userId: c.var.userId,
          bytes: png,
          signal: c.req.raw.signal,
          sourceTileId: params.value.tileId,
        });
        return c.json({ uploadId: upload.id });
      };
      return await withUploadSlot(c.var.userId, processHandoff, c.req.raw.signal);
    } catch (error) {
      if (error instanceof UploadQueueFullError) return c.body(null, 503, { 'Retry-After': '5' });
      if (isAbortError(error) || c.req.raw.signal.aborted) {
        return clientClosedResponse();
      }
      if (error instanceof StorageSealedError) return storageSealedResponse(c);
      if (
        error instanceof InvalidUploadSizeError
        || error instanceof ImageTooLargeError
        || error instanceof UnsupportedImageError
        || error instanceof TranscodeTimeoutError
      ) {
        c.var.logger.warn({ err: error, tileId: params.value.tileId }, 'handoff frame storage failed');
        return c.json({ error: 'handoff frame extraction failed' }, 500);
      }
      if (!reportIfCorruption(error, c.var.logger, {
        phase: 'handoff_frame',
        tileId: params.value.tileId,
      })) {
        c.var.logger.error({ err: error, tileId: params.value.tileId }, 'handoff frame extraction failed');
      }
      return c.json({ error: 'handoff frame extraction failed' }, 500);
    }
  })
  .get('/sequences/:id/master', async (c) => {
    const params = parseParams(c, SequenceParamSchema);
    if (!params.ok) return params.response;
    const row = c.var.db.query<MasterRow, [string, string]>(
      `SELECT user_id, master_updated_at
         FROM video_sequences
        WHERE id = ? AND user_id = ? AND master_status = 'ready'`,
    ).get(params.value.id, c.var.userId);
    if (!row) return c.body(null, 404);
    // Range for <video> playback/seeking: see storage/decryptedVideoCache.ts.
    // Topology advances before the master changes. Only committed publication
    // identity keys bytes, including requests while an appended tail renders.
    const isCurrentPublication = (): boolean => c.var.db.query<MasterRow, [string, string]>(
      `SELECT user_id, master_updated_at FROM video_sequences
        WHERE id = ? AND user_id = ? AND master_status = 'ready'`,
    ).get(params.value.id, c.var.userId)?.master_updated_at === row.master_updated_at;
    return serveVideoArtifact(c, {
      userId: row.user_id,
      artifactId: params.value.id,
      ext: 'mp4',
      logKey: 'sequenceId',
      publicationKey: String(row.master_updated_at),
      isCurrent: isCurrentPublication,
    });
  })
  .delete('/sequences/:id/tail', (c) => {
    const params = parseParams(c, SequenceParamSchema);
    if (!params.ok) return params.response;
    beforeTailMutationForTests?.();
    const result = c.var.db.transaction(() => {
      const owned = c.var.db.query<{ id: string }, [string, string]>(
        'SELECT id FROM video_sequences WHERE id = ? AND user_id = ?',
      ).get(params.value.id, c.var.userId);
      if (!owned) return { status: 'not-found' as const };
      const inFlight = c.var.db.query<{ one: number }, [string, string]>(
        `SELECT 1 AS one FROM batches
          WHERE sequence_id = ? AND user_id = ? AND status IN ('queued', 'running') LIMIT 1`,
      ).get(params.value.id, c.var.userId);
      if (inFlight) return { status: 'in-flight' as const };
      const tail = getSequenceTail(c.var.db, c.var.userId, params.value.id);
      if (!tail) return { status: 'not-found' as const };
      const effect = unlinkTailOrDissolve(c.var.db, c.var.userId, params.value.id, tail.batch.id);
      if (effect.kind === 'none') return { status: 'not-found' as const };
      return { status: 'ok' as const, effect };
    }).immediate();
    if (result.status === 'not-found') return c.body(null, 404);
    if (result.status === 'in-flight') {
      return c.json({ error: 'sequence-in-flight' }, 409);
    }
    applySequenceMutationEffect(
      c.var.config,
      c.var.logger,
      result.effect satisfies SequenceMutationEffect,
    );
    return c.body(null, 204);
  });
