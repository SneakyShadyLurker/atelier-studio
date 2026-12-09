import type { Database } from 'bun:sqlite';
import { isVideoMime, type MediaExt, type MediaMime, type TileExt, type TileMime } from '@atelier/shared';
import type { AppLogger } from '../observability/logger';
import { reportIfCorruption } from '../db/integrity';
import { selectDoneTile } from '../db/doneTile';
import { deleteArtifact, readArtifactBytes, writeAtomic } from './files';
import { FfmpegCommandError, FfmpegOutputTooLargeError } from './ffmpeg';
import { extractPosterWebp } from './posterFrame';
import { generateThumb, neutralPosterWebp, ThumbDecodeError } from './thumbGen';
import { withSingleFlightAndCap } from './thumbRuntime';

interface ThumbnailInput {
  readonly db: Database;
  readonly dataDir: string;
  readonly userId: string;
  readonly tileId: string;
  readonly ext: MediaExt;
  readonly mime: MediaMime;
  readonly logger: AppLogger;
  readonly sourceBytes?: Uint8Array;
}

function isDeterministicPosterFailure(error: unknown): boolean {
  return error instanceof FfmpegCommandError
    || error instanceof FfmpegOutputTooLargeError
    || error instanceof ThumbDecodeError;
}

interface CachedThumbnailPipeline {
  readonly dataDir: string;
  readonly userId: string;
  readonly thumbKey: string;
  readonly logger: AppLogger;
  readonly phase: string;
  readonly logContext: Record<string, unknown>;
  readonly readSource: () => Promise<Uint8Array | undefined>;
  readonly missingMessage: string;
  readonly encode: (source: Uint8Array) => Promise<{ readonly bytes: Uint8Array; readonly persist: boolean }>;
  readonly stillExists: () => boolean;
  readonly unlinkThumb: () => void;
}

function ensureCachedThumbnail(pipeline: CachedThumbnailPipeline, signal?: AbortSignal): Promise<Uint8Array> {
  const { dataDir, userId, thumbKey, logger } = pipeline;
  return withSingleFlightAndCap(`${userId}/${thumbKey}`, async () => {
    // A streaming GET may have missed just before another flight published.
    const cached = await readArtifactBytes(dataDir, 'thumbs', userId, thumbKey, 'webp', 'image/webp');
    if (cached) return cached.bytes;
    const source = await pipeline.readSource();
    if (!source) throw new ThumbDecodeError(new Error(pipeline.missingMessage));
    const { bytes, persist } = await pipeline.encode(source);
    if (!persist) return bytes;
    await writeAtomic(dataDir, 'thumbs', userId, thumbKey, 'webp', bytes);
    let exists: boolean;
    try {
      exists = pipeline.stillExists();
    } catch (error) {
      reportIfCorruption(error, logger, { phase: pipeline.phase, ...pipeline.logContext });
      throw error;
    }
    if (!exists) pipeline.unlinkThumb();
    return bytes;
  }, signal);
}

// Prewarm and lazy GET share ownership through publication, including the
// post-write tombstone check. A caller's abort never cancels admitted work.
export function ensureThumbnail(input: ThumbnailInput, signal?: AbortSignal): Promise<Uint8Array> {
  const { db, dataDir, userId, tileId, ext, mime, logger } = input;
  return ensureCachedThumbnail({
    dataDir,
    userId,
    thumbKey: tileId,
    logger,
    phase: 'thumbnail_publish',
    logContext: { tileId },
    readSource: async () =>
      input.sourceBytes ?? (await readArtifactBytes(dataDir, 'images', userId, tileId, ext, mime))?.bytes,
    missingMessage: 'source artifact missing',
    encode: async (source) => {
      if (!isVideoMime(mime)) return { bytes: await generateThumb(source), persist: true };
      try {
        return { bytes: await extractPosterWebp(source), persist: true };
      } catch (error) {
        logger.warn({ err: error, tileId }, 'poster frame extraction failed');
        const placeholder = await neutralPosterWebp();
        // A timeout, a spawn failure or queue pressure says nothing about the
        // clip, so the placeholder is served but not stored and the next
        // request retries. A clip ffmpeg or sharp cannot decode fails the
        // same way every time; storing the placeholder keeps it from
        // rerunning ffmpeg on every request.
        return { bytes: placeholder, persist: isDeterministicPosterFailure(error) };
      }
    },
    stillExists: () => selectDoneTile(db, tileId, userId) !== null,
    unlinkThumb: () => {
      try {
        deleteArtifact(dataDir, 'thumbs', userId, tileId, 'webp');
      } catch (error) {
        logger.warn({ err: error, tileId }, 'thumb unlink after deleted-row recheck failed');
      }
    },
  }, signal);
}

// Upload thumbnails share the `thumbs` root with tile thumbnails. Tile ids are
// UUIDs, which never start with `u`, so this prefix cannot collide with a
// tile's key while still passing writeAtomic's artifact-id validation.
export function uploadThumbnailKey(uploadId: string): string {
  return `u-${uploadId}`;
}

interface UploadThumbnailInput {
  readonly db: Database;
  readonly dataDir: string;
  readonly userId: string;
  readonly uploadId: string;
  readonly ext: TileExt;
  readonly mime: TileMime;
  readonly logger: AppLogger;
}

// Same queue, single flight and post-write recheck as tile thumbnails: an
// upload released while its thumbnail was encoding must not leave the
// thumbnail behind.
export function ensureUploadThumbnail(input: UploadThumbnailInput, signal?: AbortSignal): Promise<Uint8Array> {
  const { db, dataDir, userId, uploadId, ext, mime, logger } = input;
  return ensureCachedThumbnail({
    dataDir,
    userId,
    thumbKey: uploadThumbnailKey(uploadId),
    logger,
    phase: 'upload_thumbnail_publish',
    logContext: { uploadId },
    readSource: async () => (await readArtifactBytes(dataDir, 'uploads', userId, uploadId, ext, mime))?.bytes,
    missingMessage: 'source upload missing',
    encode: async (source) => ({ bytes: await generateThumb(source), persist: true }),
    stillExists: () =>
      db.query<{ id: string }, [string, string]>('SELECT id FROM uploads WHERE id = ? AND user_id = ?')
        .get(uploadId, userId) !== null,
    unlinkThumb: () => { deleteUploadThumbnail(dataDir, userId, uploadId, logger); },
  }, signal);
}

// Best effort: a leftover thumbnail is unreachable once its upload row is gone.
export function deleteUploadThumbnail(dataDir: string, userId: string, uploadId: string, logger: AppLogger): void {
  try {
    deleteArtifact(dataDir, 'thumbs', userId, uploadThumbnailKey(uploadId), 'webp');
  } catch (error) {
    logger.warn({ err: error, uploadId }, 'upload thumb unlink failed');
  }
}
