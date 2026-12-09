import { existsSync, readdirSync, unlinkSync } from 'node:fs';
import type { Database } from 'bun:sqlite';
import type { TileExt } from '@atelier/shared';
import {
  type ArtifactFile,
  type ArtifactRoot,
  findOrphans,
  namedArtifactRoot,
  unlinkTileArtifactsBestEffort,
} from '../storage/files';
import {
  releaseUploads,
  SQL_UPLOAD_UNREFERENCED,
  unlinkUploadArtifactsBestEffort,
} from '../storage/uploadStore';
import { uploadThumbnailKey } from '../storage/thumbnail';
import { errorCodeOf, type AppLogger } from '../observability/logger';
import * as queue from '../orchestrator/queue';
import { finalizeBatch } from '../orchestrator/finalize';
import { autoUnlinkBatch, markStitchQueued } from '../db/sequences';
import { pruneStoriesWithoutBatches } from '../db/stories';
import {
  applySequenceMutationEffect,
  applySequenceMutationEffects,
  dedupeSequenceMutationEffects,
  preparePermanentBatchDeletion,
  type SequenceMutationEffect,
} from '../orchestrator/sequenceLifecycle';
import { deleteSequenceMaster, enqueueSequenceStitch } from '../orchestrator/stitchQueue';
import { runDbMaintenance } from '../db/client';
import { DB_CORRUPTION_EVENT } from '../db/integrity';

// One-shot directory scan that bundles every artifact filename present
// under `<dataDir>/<rootName>/<userId>/` into a `Set<filename>` per user.
// Replaces the per-row `existsSync` filter in done-tile and upload
// reconciliation (the prior shape was O(N) blocking stat(2) syscalls under
// a bind-mount with stat latency on the boot critical path; the
// reconcile now pays one `readdir` per user-dir regardless of row count).
// Missing per-user dirs are reported as an empty set so the caller's
// "missing artifact" branch fires correctly.
function indexArtifactRoot(dataDir: string, rootName: 'images' | 'uploads'): Map<string, Set<string>> {
  const root = namedArtifactRoot(dataDir, rootName);
  const byUser = new Map<string, Set<string>>();
  let userDirs: readonly { name: string; isDirectory(): boolean }[];
  try {
    userDirs = readdirSync(root, { withFileTypes: true });
  } catch (error) {
    if (errorCodeOf(error) === 'ENOENT') return byUser;
    throw error;
  }
  for (const entry of userDirs) {
    if (!entry.isDirectory()) continue;
    const userId = entry.name;
    const userDir = `${root}/${userId}`;
    let names: readonly { name: string; isFile(): boolean }[];
    try {
      names = readdirSync(userDir, { withFileTypes: true });
    } catch (error) {
      if (errorCodeOf(error) === 'ENOENT') continue;
      throw error;
    }
    const set = new Set<string>();
    for (const child of names) {
      if (child.isFile()) set.add(child.name);
    }
    byUser.set(userId, set);
  }
  return byUser;
}

function artifactPresent(
  index: ReadonlyMap<string, ReadonlySet<string>>,
  userId: string,
  filename: string,
): boolean {
  return index.get(userId)?.has(filename) ?? false;
}

const ARCHIVE_TTL_MS = 30 * 24 * 60 * 60 * 1000;
// When the DB is empty but the bind mount has artifacts (DB volume reset
// while artifacts persisted from a prior install), allow trivial cleanup but
// refuse mass deletion without explicit operator opt-in.
const EMPTY_DB_ORPHAN_COUNT_LIMIT = 100;

export interface ReconcileOptions {
  uploadTtlMs: number;
  /** 0..1 fraction; orphan ratios above this trip the refuse path. */
  orphanThreshold: number;
  /** One-boot override flag for the orphan guard. */
  force: boolean;
  /**
   * Result of the boot-time integrity check. False means the DB is damaged, so
   * the "known" set this sweep diffs against may be missing rows that still
   * have live artifacts on disk — unlinking then destroys real user images.
   * The ratio guard below can't catch it: a handful of rows lost to a single
   * corrupt page sits far under `orphanThreshold`.
   */
  dbIntegrityOk: boolean;
  enqueueSequenceStitch?: (sequenceId: string) => void;
  /** Queue slots for a recovered batch; see `queueSlotsFor` in providers/registry. */
  queueSlotsFor?: (modelId: string, loadingTiles: number) => number;
}

function gateOrphans(
  orphans: readonly ArtifactFile[],
  knownCount: number,
  logger: AppLogger,
  rootName: string,
  opts: ReconcileOptions,
): readonly ArtifactFile[] {
  if (orphans.length === 0) return orphans;
  // Damaged DB → the keep-set is untrustworthy; never unlink on its say-so.
  // Checked before the ratio maths because corruption-induced orphan counts are
  // typically small enough to slip under the threshold. `force` still wins, so
  // an operator who has verified the mount can recover the disk-full case.
  if (!opts.dbIntegrityOk && !opts.force) {
    logger.error(
      { orphans: orphans.length, knownCount, rootName, event: DB_CORRUPTION_EVENT },
      'db integrity check failed; refusing to unlink artifacts (keep-set may be incomplete). Repair the DB first — docs/deployment.md § Database corruption.',
    );
    return [];
  }
  // Two refuse-paths:
  // (a) Known data on disk + orphan ratio above threshold → partial mount
  //     or DB drift; the in-memory `known` set doesn't match disk.
  // (b) Empty DB + lots of orphans → DB volume reset but bind mount still
  //     holds artifacts from a prior install; refuse mass deletion. Trivial
  //     orphan cleanup (a handful of stray tmp files) stays automatic.
  const total = knownCount + orphans.length;
  const ratio = orphans.length / total;
  const shouldRefuse =
    (knownCount > 0 && ratio > opts.orphanThreshold) ||
    (knownCount === 0 && orphans.length > EMPTY_DB_ORPHAN_COUNT_LIMIT);
  if (!shouldRefuse) return orphans;
  if (opts.force) {
    logger.warn({ ratio, orphans: orphans.length, knownCount, rootName }, 'RECONCILE_FORCE=true: bypassing orphan guard');
    return orphans;
  }
  logger.error(
    { ratio, threshold: opts.orphanThreshold, orphans: orphans.length, knownCount, emptyDbLimit: EMPTY_DB_ORPHAN_COUNT_LIMIT, rootName },
    'orphan guard tripped; refusing to unlink. Set RECONCILE_FORCE=true after verifying the artifact mount.',
  );
  return [];
}

function unlinkGatedOrphans(
  dataDir: string,
  rootName: ArtifactRoot,
  known: ReadonlySet<string>,
  logger: AppLogger,
  options: ReconcileOptions,
  idField: 'tileId' | 'uploadId',
  logMessage: string,
): void {
  for (const file of gateOrphans(findOrphans(dataDir, rootName, known), known.size, logger, rootName, options)) {
    try {
      unlinkSync(file.path);
      logger.warn({ path: file.path, userId: file.userId, [idField]: file.artifactId, temporary: file.temporary }, logMessage);
    } catch (error) {
      if (errorCodeOf(error) !== 'ENOENT') throw error;
    }
  }
}

interface MissingArtifactPolicy {
  readonly rootName: 'images' | 'uploads';
  readonly rootMissingCountKey: 'doneCount' | 'uploadCount';
  readonly rootMissingLog: string;
  readonly rootMissingError: (count: number, rootPath: string) => string;
  readonly ratioRefusedLog: string;
  readonly ratioForceLog: string;
  readonly absentDirForceLog: string;
  readonly absentDirRefusedLog: string;
}

/**
 * Indexes `<dataDir>/<rootName>/` once and determines which DB rows have
 * missing files while enforcing the whole-root, per-user-dir, and ratio guards.
 */
function resolveMissingArtifacts<TRow extends { readonly id: string; readonly ext: string; readonly user_id: string }>(
  dataDir: string,
  rows: readonly TRow[],
  logger: AppLogger,
  options: ReconcileOptions,
  policy: MissingArtifactPolicy,
): { index: Map<string, Set<string>>; toReconcile: TRow[] } {
  const rootPath = namedArtifactRoot(dataDir, policy.rootName);
  if (rows.length > 0 && !existsSync(rootPath)) {
    logger.error({ dataDir, [policy.rootMissingCountKey]: rows.length }, policy.rootMissingLog);
    throw new Error(policy.rootMissingError(rows.length, rootPath));
  }
  const index = indexArtifactRoot(dataDir, policy.rootName);
  // Partition rows by whether their per-user dir exists: an absent dir is a
  // per-user mount anomaly, not genuine per-row loss, and must not dilute the
  // missing ratio of users whose dir is present.
  const eligible: TRow[] = [];
  const absentDirRows: TRow[] = [];
  const usersMissingDir = new Set<string>();
  for (const row of rows) {
    if (index.has(row.user_id)) {
      eligible.push(row);
    } else {
      absentDirRows.push(row);
      usersMissingDir.add(row.user_id);
    }
  }
  const missing = eligible.filter((row) => !artifactPresent(index, row.user_id, `${row.id}.${row.ext}`));
  const missingRatio = eligible.length > 0 ? missing.length / eligible.length : 0;
  const ratioTripped = missing.length > 0 && missingRatio > options.orphanThreshold;
  const toReconcile: TRow[] = [];
  if (missing.length > 0) {
    if (ratioTripped && !options.force) {
      logger.error(
        { ratio: missingRatio, threshold: options.orphanThreshold, missing: missing.length, eligible: eligible.length },
        policy.ratioRefusedLog,
      );
    } else {
      if (ratioTripped) {
        logger.warn(
          { ratio: missingRatio, missing: missing.length, eligible: eligible.length },
          policy.ratioForceLog,
        );
      }
      toReconcile.push(...missing);
    }
  }
  if (absentDirRows.length > 0) {
    if (options.force) {
      logger.warn({ users: usersMissingDir.size, rows: absentDirRows.length }, policy.absentDirForceLog);
      toReconcile.push(...absentDirRows);
    } else {
      logger.error({ users: usersMissingDir.size }, policy.absentDirRefusedLog);
    }
  }
  return { index, toReconcile };
}

export function startupReconcile(
  db: Database,
  dataDir: string,
  logger: AppLogger,
  options: ReconcileOptions,
): void {
  const { uploadTtlMs } = options;
  const now = Date.now();
  const interruptedLoading = db
    .query<{ id: string; batch_id: string; user_id: string }, []>(
      `SELECT tiles.id, tiles.batch_id, tiles.user_id
         FROM tiles
         JOIN batches ON batches.id = tiles.batch_id AND batches.user_id = tiles.user_id
        WHERE tiles.status = 'loading'
          AND batches.status = 'running'`,
    )
    .all();
  if (interruptedLoading.length > 0) {
    const interruptedBatches = new Map(
      interruptedLoading.map((row) => [row.batch_id, row.user_id] as const),
    );
    // One transaction: this block finds its work by `loading` tiles, so a
    // crash between the flip and the unlinks would leave failed segments
    // linked with nothing left to find them by on the next boot.
    const dissolved = db.transaction(() => {
      db.query(
        `UPDATE tiles
            SET status = 'failed', error = 'interrupted', completed_at = ?
          WHERE status = 'loading'
            AND EXISTS (
              SELECT 1 FROM batches
               WHERE batches.id = tiles.batch_id
                 AND batches.user_id = tiles.user_id
                 AND batches.status = 'running'
            )`,
      )
        .run(now);
      const sequences: { userId: string; id: string }[] = [];
      for (const [batchId, userId] of interruptedBatches) {
        const unlinked = autoUnlinkBatch(db, userId, batchId, now);
        if (unlinked.status === 'dissolved') sequences.push({ userId: unlinked.sequence.userId, id: unlinked.sequence.id });
      }
      return sequences;
    }).immediate();
    logger.warn({ count: interruptedLoading.length }, 'reconciled interrupted loading tiles');
    // File work stays outside the transaction: it cannot roll back.
    for (const sequence of dissolved) deleteSequenceMaster(dataDir, sequence.userId, sequence.id, logger);
  }
  const completedRunning = db
    .query(
      `UPDATE batches
          SET status = 'done'
        WHERE status IN ('running','queued')
          AND NOT EXISTS (
            SELECT 1 FROM tiles
             WHERE tiles.batch_id = batches.id
               AND tiles.user_id = batches.user_id
               AND tiles.status = 'loading'
          )`,
    )
    .run();
  if (completedRunning.changes > 0) {
    logger.warn({ count: completedRunning.changes }, 'reconciled interrupted running batches');
  }
  rebuildQueueFromDb(db, logger, options.queueSlotsFor);

  // Only fail-flip live (non-archived) done rows. Archived rows are user-soft-
  // deleted; flipping them to 'failed' hides them from the archive view (which
  // filters status='done'), losing visibility on tiles the user explicitly
  // chose to keep until the 30-day TTL purge. A missing artifact under an
  // archived row will surface as a 404 on /api/img/:tileId at view time —
  // same failure mode as any other missing-file path — without mutating state.
  const doneRows = db
    .query<{ id: string; batch_id: string; ext: string; user_id: string }, []>(
      "SELECT id, batch_id, ext, user_id FROM tiles WHERE status = 'done' AND ext IS NOT NULL AND archived_at IS NULL",
    )
    .all();
  const { index: imagesIndex, toReconcile: toFlip } = resolveMissingArtifacts(dataDir, doneRows, logger, options, {
    rootName: 'images',
    rootMissingCountKey: 'doneCount',
    rootMissingLog:
      'images/ directory missing on boot but `done` tiles exist; refusing to bulk-tombstone — restore the mount or rerun after wiping atelier.sqlite',
    rootMissingError: (count, root) =>
      `startup reconciliation refused: ${count} done tiles but images/ is missing at ${root}`,
    ratioRefusedLog:
      'missing-artifact ratio above threshold; refusing to bulk-tombstone done tiles. Set RECONCILE_FORCE=true after verifying the artifact mount.',
    ratioForceLog: 'RECONCILE_FORCE=true: bypassing missing-artifact ratio guard',
    absentDirForceLog: 'RECONCILE_FORCE=true: tombstoning done tiles whose per-user images dir is absent',
    absentDirRefusedLog:
      'per-user images dir absent for users with done tiles; skipping fail-flip for their rows (set RECONCILE_FORCE=true to tombstone) — restore the artifact mount',
  });
  const stitchesAlreadyEnqueued = new Set<string>();
  if (toFlip.length > 0) {
    const markMissing = db.query(
      "UPDATE tiles SET status = 'failed', error = 'internal error', completed_at = ? WHERE id = ? AND status = 'done' AND archived_at IS NULL",
    );
    const missingArtifactEffects: SequenceMutationEffect[] = [];
    db.transaction(() => {
      const affectedBatches = new Map<string, string>();
      for (const row of toFlip) {
        markMissing.run(now, row.id);
        affectedBatches.set(row.batch_id, row.user_id);
      }
      for (const [batchId, userId] of affectedBatches) {
        missingArtifactEffects.push(preparePermanentBatchDeletion(db, userId, batchId));
      }
    })();
    for (const effect of dedupeSequenceMutationEffects(missingArtifactEffects)) {
      if (effect.kind === 'restitch' && options.enqueueSequenceStitch) {
        markStitchQueued(db, effect.sequenceId);
        options.enqueueSequenceStitch(effect.sequenceId);
        stitchesAlreadyEnqueued.add(effect.sequenceId);
      } else {
        applySequenceMutationEffect({ DATA_DIR: dataDir }, logger, effect);
        if (effect.kind === 'restitch') stitchesAlreadyEnqueued.add(effect.sequenceId);
      }
    }
    logger.error({ count: toFlip.length }, 'reconciled done tiles with missing artifacts');
  }

  const known = new Set(
    db
      .query<{ name: string }, []>("SELECT user_id || '/' || id || '.' || ext AS name FROM tiles WHERE status = 'done' AND ext IS NOT NULL")
      .all()
      .map((row) => row.name),
  );
  const masterRows = db.query<{
    id: string;
    user_id: string;
    master_status: string;
    master_revision: number | null;
    stitch_pending: number;
    stitch_revision: number;
    completed: number;
  }, []>(
    `SELECT s.id, s.user_id, s.master_status, s.master_revision, s.stitch_pending, s.stitch_revision,
            ((SELECT COUNT(*) FROM batches b WHERE b.sequence_id = s.id AND b.user_id = s.user_id) >= 2
             AND NOT EXISTS (
               SELECT 1 FROM batches b WHERE b.sequence_id = s.id AND b.user_id = s.user_id
                 AND (b.status != 'done' OR NOT EXISTS (
                   SELECT 1 FROM tiles t WHERE t.batch_id = b.id AND t.user_id = b.user_id
                     AND t.status = 'done' AND t.ext = 'mp4' AND t.mime = 'video/mp4'
                 ))
             )) AS completed
       FROM video_sequences s`,
  ).all();
  for (const row of masterRows) known.add(`${row.user_id}/${row.id}.mp4`);
  const sequencesToRecover = new Set(
    masterRows.flatMap((row) => {
      if (row.master_status === 'stitching' || row.stitch_pending) return [row.id];
      if (
        row.completed
        && ['idle', 'ready'].includes(row.master_status)
        && (row.master_status === 'idle' || row.master_revision === null || row.master_revision !== row.stitch_revision)
      ) return [row.id];
      if (
        row.master_status === 'ready'
        && !artifactPresent(imagesIndex, row.user_id, `${row.id}.mp4`)
      ) return [row.id];
      return [];
    }),
  );

  unlinkGatedOrphans(dataDir, 'images', known, logger, options, 'tileId', 'removed orphan artifact');

  // Tile thumbnails and upload thumbnails share this root; an upload's key
  // carries the `u-` prefix (`uploadThumbnailKey`). Leaving uploads out would
  // delete every upload thumbnail at each boot and count them toward the
  // orphan-ratio guard.
  const knownThumbs = new Set([
    ...db
      .query<{ name: string }, []>(
        "SELECT user_id || '/' || id || '.webp' AS name FROM tiles WHERE status = 'done'",
      )
      .all()
      .map((row) => row.name),
    ...db
      .query<{ id: string; user_id: string }, []>('SELECT id, user_id FROM uploads')
      .all()
      .map((row) => `${row.user_id}/${uploadThumbnailKey(row.id)}.webp`),
  ]);
  unlinkGatedOrphans(dataDir, 'thumbs', knownThumbs, logger, options, 'tileId', 'removed orphan thumb');

  const uploadRows = db
    .query<{ id: string; ext: TileExt; user_id: string }, []>('SELECT id, ext, user_id FROM uploads')
    .all();
  const { toReconcile: uploadsToDelete } = resolveMissingArtifacts(dataDir, uploadRows, logger, options, {
    rootName: 'uploads',
    rootMissingCountKey: 'uploadCount',
    rootMissingLog:
      'uploads/ directory missing on boot but upload rows exist; refusing to bulk-delete — restore the mount or rerun after wiping stale upload rows',
    rootMissingError: (count, root) =>
      `startup reconciliation refused: ${count} upload rows but uploads/ is missing at ${root}`,
    ratioRefusedLog:
      'missing-upload ratio above threshold; refusing to bulk-delete upload rows. Set RECONCILE_FORCE=true after verifying the artifact mount.',
    ratioForceLog: 'RECONCILE_FORCE=true: bypassing missing-upload ratio guard',
    absentDirForceLog: 'RECONCILE_FORCE=true: deleting upload rows whose per-user uploads dir is absent',
    absentDirRefusedLog:
      'per-user uploads dir absent for users with upload rows; skipping destructive upload reconciliation for their rows (set RECONCILE_FORCE=true to delete) — restore the artifact mount',
  });
  if (uploadsToDelete.length > 0) {
    const deleteUploadRefs = db.query('DELETE FROM tile_ref_images WHERE upload_id = ?');
    const deleteUpload = db.query('DELETE FROM uploads WHERE id = ?');
    // batches.i2v_source_upload_id has no DB-level FK (no ON DELETE SET NULL),
    // so referential integrity for the I2V source still is enforced here in app
    // code: null the column on any batch (done OR queued) that points at a
    // deleted upload, else a terminal batch keeps a dangling, wire-exposed id
    // and the client 404s veiling the source frame.
    const clearI2vSource = db.query('UPDATE batches SET i2v_source_upload_id = NULL WHERE i2v_source_upload_id = ?');
    const failQueuedTiles = db.query(
      `UPDATE tiles
          SET status = 'failed', error = 'internal error', completed_at = ?
        WHERE batch_id = ?
          AND status = 'loading'`,
    );
    const dissolvedMasters: { readonly id: string; readonly userId: string }[] = [];
    db.transaction(() => {
      const affectedQueuedBatches = queuedBatchesReferencingUploads(db, uploadsToDelete.map((row) => row.id));
      for (const batchId of affectedQueuedBatches) {
        failQueuedTiles.run(now, batchId);
        finalizeBatch(db, batchId);
        const owner = db.query<{ user_id: string }, [string]>(
          'SELECT user_id FROM batches WHERE id = ?',
        ).get(batchId);
        if (owner) {
          const unlinked = autoUnlinkBatch(db, owner.user_id, batchId, now);
          if (unlinked.status === 'dissolved') {
            dissolvedMasters.push({ id: unlinked.sequence.id, userId: unlinked.sequence.userId });
          }
        }
      }
      for (const row of uploadsToDelete) {
        deleteUploadRefs.run(row.id);
        clearI2vSource.run(row.id);
        deleteUpload.run(row.id);
      }
    })();
    for (const master of dissolvedMasters) {
      deleteSequenceMaster(dataDir, master.userId, master.id, logger);
    }
    rebuildQueueFromDb(db, logger, options.queueSlotsFor);
    logger.warn({ count: uploadsToDelete.length }, 'reconciled upload rows with missing artifacts');
  }

  const knownUploads = new Set(uploadRows.map((row) => `${row.user_id}/${row.id}.${row.ext}`));
  unlinkGatedOrphans(dataDir, 'uploads', knownUploads, logger, options, 'uploadId', 'removed orphan upload artifact');

  const uploadCutoff = now - uploadTtlMs;
  const expiredUploads = db
    .query<{ id: string; user_id: string; ext: TileExt }, [number]>(
      `SELECT id, user_id, ext
       FROM uploads
       WHERE created_at < ?
         AND ${SQL_UPLOAD_UNREFERENCED}`,
    )
    .all(uploadCutoff);
  if (expiredUploads.length > 0) {
    const deleteExpired = db.query(
      `DELETE FROM uploads
       WHERE id = ?
         AND created_at < ?
         AND ${SQL_UPLOAD_UNREFERENCED}`,
    );
    db.transaction(() => {
      for (const row of expiredUploads) deleteExpired.run(row.id, uploadCutoff);
    })();
    for (const row of expiredUploads) {
      unlinkUploadArtifactsBestEffort({
        dataDir,
        logger,
        userId: row.user_id,
        uploadId: row.id,
        ext: row.ext,
        warningMessage: 'upload TTL reaper: artifact unlink failed',
      });
    }
    logger.info({ count: expiredUploads.length }, 'reaped expired unreferenced uploads');
  }

  const cutoff = Date.now() - ARCHIVE_TTL_MS;
  const tileDeleteStmt = db.query<{ id: string; user_id: string; ext: TileExt | null }, [number]>(
    'DELETE FROM tiles WHERE archived_at IS NOT NULL AND archived_at < ? RETURNING id, user_id, ext',
  );
  const batchDeleteStmt = db.query(
    `DELETE FROM batches
       WHERE archived_at IS NOT NULL
         AND archived_at < ?
         AND NOT EXISTS (SELECT 1 FROM tiles WHERE tiles.user_id = batches.user_id AND tiles.batch_id = batches.id)`,
  );
  // Tile-row and batch-row deletes commit atomically (same as every other
  // reconcile block + the archive route). RETURNING makes the unlink list
  // exactly the rows removed, closing the prior SELECT-then-DELETE window
  // where a crash could leave a tile-less archived batch across a boot.
  // The file-unlink loop stays OUTSIDE the txn — fs work can't roll back.
  const sequenceEffects: SequenceMutationEffect[] = [];
  const { deletedTiles, batchesPurged, purgedUploads, storiesPurged } = db.transaction(() => {
    const expiringBatchIds = db.query<{ batch_id: string }, [number]>(
      `SELECT DISTINCT batch_id FROM tiles
        WHERE archived_at IS NOT NULL AND archived_at < ?`,
    ).all(cutoff).map((row) => row.batch_id);
    const uploadsByUser = new Map<string, string[]>();
    for (const row of db.query<{ id: string; user_id: string }, [number]>(
      `SELECT id, user_id FROM uploads
        WHERE id IN (
          SELECT tri.upload_id FROM tile_ref_images tri JOIN tiles t ON t.id = tri.tile_id
           WHERE t.archived_at IS NOT NULL AND t.archived_at < ?1
          UNION
          SELECT b.i2v_source_upload_id FROM batches b JOIN tiles t ON t.batch_id = b.id
           WHERE t.archived_at IS NOT NULL AND t.archived_at < ?1
        )`,
    ).all(cutoff)) {
      const ids = uploadsByUser.get(row.user_id);
      if (ids) ids.push(row.id);
      else uploadsByUser.set(row.user_id, [row.id]);
    }
    for (const batchId of expiringBatchIds) {
      sequenceEffects.push(preparePermanentBatchDeletion(db, db.query<{ user_id: string }, [string]>(
        'SELECT user_id FROM batches WHERE id = ?',
      ).get(batchId)?.user_id ?? '', batchId));
    }
    const deleted = tileDeleteStmt.all(cutoff);
    const batchResult = batchDeleteStmt.run(cutoff);
    // Unscoped on purpose: boot also clears finished stories whose clips were
    // removed by a path that could not prune them (a cancel-by-delete settles
    // the story only after its batch is gone).
    const stories = pruneStoriesWithoutBatches(db);
    return { deletedTiles: deleted, batchesPurged: batchResult.changes, purgedUploads: uploadsByUser, storiesPurged: stories };
  })();
  for (const [userId, uploadIds] of purgedUploads) {
    releaseUploads({ db, dataDir, logger, userId, uploadIds });
  }
  applySequenceMutationEffects({ DATA_DIR: dataDir }, logger, sequenceEffects);
  for (const tile of deletedTiles) {
    if (!tile.ext) continue;
    unlinkTileArtifactsBestEffort({
      dataDir,
      logger,
      userId: tile.user_id,
      tileId: tile.id,
      ext: tile.ext,
      reason: 'archive purge:',
    });
  }
  if (deletedTiles.length > 0 || batchesPurged > 0 || storiesPurged > 0) {
    logger.info({ tilesPurged: deletedTiles.length, batchesPurged, storiesPurged }, 'archive purge complete');
  }

  // Reclaim the WAL space + FTS5 tombstones the bulk purge above leaves behind.
  runDbMaintenance(db, logger);
  for (const sequenceId of sequencesToRecover) {
    if (stitchesAlreadyEnqueued.has(sequenceId)) continue;
    markStitchQueued(db, sequenceId);
    if (options.enqueueSequenceStitch) options.enqueueSequenceStitch(sequenceId);
    else enqueueSequenceStitch(sequenceId, null);
  }
}

export function rebuildQueueFromDb(
  db: Database,
  logger: AppLogger,
  slotsFor?: (modelId: string, loadingTiles: number) => number,
): void {
  try {
    queue.rebuildFromDb(db, logger, slotsFor);
  } catch (error) {
    logger.error(
      { err: error, event: 'queue_rebuild_failed' },
      'queue rebuild failed during startup reconciliation; continuing boot',
    );
  }
}

function queuedBatchesReferencingUploads(db: Database, uploadIds: readonly string[]): string[] {
  if (uploadIds.length === 0) return [];
  const idsJson = JSON.stringify(uploadIds);
  const rows = db
    .query<{ batch_id: string }, [string, string]>(
      `SELECT DISTINCT t.batch_id
         FROM tile_ref_images tri
         JOIN tiles t ON t.id = tri.tile_id
         JOIN batches b ON b.id = t.batch_id AND b.user_id = t.user_id
        WHERE tri.upload_id IN (SELECT value FROM json_each(?))
          AND b.status = 'queued'
        UNION
        SELECT DISTINCT id AS batch_id
          FROM batches
         WHERE i2v_source_upload_id IN (SELECT value FROM json_each(?))
           AND status = 'queued'`,
    )
    .all(idsJson, idsJson);
  return rows.map((row) => row.batch_id);
}
