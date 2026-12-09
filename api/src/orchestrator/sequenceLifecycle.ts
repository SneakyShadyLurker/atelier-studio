import type { Database } from 'bun:sqlite';
import type { Config } from '../config';
import {
  autoUnlinkBatch,
  dissolveSequence,
  getSequenceTail,
  unlinkBatch,
} from '../db/sequences';
import { reportOrLogError } from '../db/integrity';
import type { StructuredLogger } from '../observability/logger';
import { deleteSequenceMaster, enqueueSequenceStitch } from './stitchQueue';
import { notifyStoryBatchTerminal } from './storyDriver';

export type SequenceLogger = StructuredLogger;

export type SequenceMutationEffect =
  | { readonly kind: 'none' }
  | {
      readonly kind: 'restitch';
      readonly sequenceId: string;
      readonly batchId: string | null;
    }
  | {
      readonly kind: 'delete-master';
      readonly sequenceId: string;
      readonly userId: string;
    };

interface MembershipRow {
  readonly sequence_id: string;
  readonly sequence_index: number;
}

function deleteMasterEffect(sequence: { readonly id: string; readonly userId: string }): SequenceMutationEffect {
  return { kind: 'delete-master', sequenceId: sequence.id, userId: sequence.userId };
}

function dissolveToEffect(db: Database, userId: string, sequenceId: string): SequenceMutationEffect {
  const dissolved = dissolveSequence(db, userId, sequenceId);
  return dissolved.status === 'not-found' ? { kind: 'none' } : deleteMasterEffect(dissolved.sequence);
}

/**
 * Unlinks a known tail batch from `sequenceId`, keeping the sequence when at
 * least 2 segments remain or dissolving it otherwise.
 */
export function unlinkTailOrDissolve(
  db: Database,
  userId: string,
  sequenceId: string,
  batchId: string,
): SequenceMutationEffect {
  const unlinked = unlinkBatch(db, userId, sequenceId, batchId);
  if (unlinked.status === 'not-found') return { kind: 'none' };
  if (unlinked.remainingSegmentCount >= 2) {
    return { kind: 'restitch', sequenceId, batchId };
  }
  return dissolveToEffect(db, userId, sequenceId);
}

export function settleSequenceAfterBatchTerminal(
  db: Database,
  config: Config,
  logger: SequenceLogger,
  batchId: string,
  succeeded: boolean,
): void {
  try {
    notifyStoryBatchTerminal(batchId, succeeded);
  } catch (error) {
    reportOrLogError(error, logger, { phase: 'story_terminal', batchId }, 'story terminal lifecycle failed', { batchId });
  }
  try {
    const row = db.query<{ user_id: string; sequence_id: string }, [string]>(
      'SELECT user_id, sequence_id FROM batches WHERE id = ? AND sequence_id IS NOT NULL',
    ).get(batchId);
    if (!row) return;
    if (succeeded) {
      enqueueSequenceStitch(row.sequence_id, batchId);
      return;
    }
    const effect = autoUnlinkSequenceBatch(db, row.user_id, batchId);
    applySequenceMutationEffect(config, logger, effect);
  } catch (error) {
    reportOrLogError(
      error,
      logger,
      { phase: 'sequence_terminal', batchId },
      'video sequence terminal lifecycle failed',
      { batchId },
    );
  }
}

export function autoUnlinkSequenceBatch(
  db: Database,
  userId: string,
  batchId: string,
): SequenceMutationEffect {
  const result = autoUnlinkBatch(db, userId, batchId);
  if (result.status === 'dissolved') return deleteMasterEffect(result.sequence);
  if (result.status === 'unlinked') {
    return { kind: 'restitch', sequenceId: result.sequenceId, batchId };
  }
  return { kind: 'none' };
}

export function preparePermanentBatchDeletion(
  db: Database,
  userId: string,
  batchId: string,
): SequenceMutationEffect {
  const membership = db.query<MembershipRow, [string, string]>(
    `SELECT sequence_id, sequence_index
       FROM batches
      WHERE id = ? AND user_id = ?
        AND sequence_id IS NOT NULL
        AND sequence_index IS NOT NULL`,
  ).get(batchId, userId);
  if (!membership) return { kind: 'none' };
  const tail = getSequenceTail(db, userId, membership.sequence_id);
  if (!tail) return { kind: 'none' };

  if (tail.batch.id !== batchId) {
    return dissolveToEffect(db, userId, membership.sequence_id);
  }

  return unlinkTailOrDissolve(db, userId, membership.sequence_id, batchId);
}

/**
 * Collapses a batch of sequence mutation effects from one transaction:
 * drops `none`, drops any `restitch` superseded by a `delete-master` for the
 * same sequence, and deduplicates repeated effects per sequence (keeping the
 * last `restitch` so its `batchId` reflects the final triggering unlink).
 */
export function dedupeSequenceMutationEffects(
  effects: readonly SequenceMutationEffect[],
): Exclude<SequenceMutationEffect, { readonly kind: 'none' }>[] {
  const dissolved = new Set<string>();
  for (const effect of effects) {
    if (effect.kind === 'delete-master') dissolved.add(effect.sequenceId);
  }
  const seenDelete = new Set<string>();
  const lastRestitch = new Map<string, Extract<SequenceMutationEffect, { readonly kind: 'restitch' }>>();
  for (const effect of effects) {
    if (effect.kind === 'restitch' && !dissolved.has(effect.sequenceId)) {
      lastRestitch.set(effect.sequenceId, effect);
    }
  }
  const out: Exclude<SequenceMutationEffect, { readonly kind: 'none' }>[] = [];
  const emittedRestitch = new Set<string>();
  for (const effect of effects) {
    if (effect.kind === 'delete-master') {
      if (seenDelete.has(effect.sequenceId)) continue;
      seenDelete.add(effect.sequenceId);
      out.push(effect);
    } else if (effect.kind === 'restitch' && !dissolved.has(effect.sequenceId)) {
      if (emittedRestitch.has(effect.sequenceId)) continue;
      emittedRestitch.add(effect.sequenceId);
      const final = lastRestitch.get(effect.sequenceId);
      if (final) out.push(final);
    }
  }
  return out;
}

export function applySequenceMutationEffect(
  config: Pick<Config, 'DATA_DIR'>,
  logger: SequenceLogger,
  effect: SequenceMutationEffect,
): void {
  if (effect.kind === 'restitch') {
    enqueueSequenceStitch(effect.sequenceId, effect.batchId);
  } else if (effect.kind === 'delete-master') {
    deleteSequenceMaster(config.DATA_DIR, effect.userId, effect.sequenceId, logger);
  }
}

export function applySequenceMutationEffects(
  config: Pick<Config, 'DATA_DIR'>,
  logger: SequenceLogger,
  effects: readonly SequenceMutationEffect[],
): void {
  for (const effect of dedupeSequenceMutationEffects(effects)) {
    applySequenceMutationEffect(config, logger, effect);
  }
}
