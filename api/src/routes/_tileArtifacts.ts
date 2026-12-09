import type { Context } from 'hono';
import type { MediaExt } from '@atelier/shared';
import type { AppEnv } from '../server-env';
import { unlinkTileArtifactsBestEffort as unlinkTileArtifactsOnDisk } from '../storage/files';

/**
 * Unlinks a hard-deleted tile's artifact and thumbnail after the delete has
 * committed. A failed unlink is logged and left to the boot orphan sweep: the
 * row is already gone, so the request still succeeds.
 */
export function unlinkTileArtifactsBestEffort(c: Context<AppEnv>, userId: string, tileId: string, ext: MediaExt): void {
  unlinkTileArtifactsOnDisk({
    dataDir: c.var.config.DATA_DIR,
    logger: c.var.logger,
    userId,
    tileId,
    ext,
    reason: 'tile delete:',
  });
}
