import type { Database } from 'bun:sqlite';
import { MOSS_FAST_MODE_STEPS } from '@atelier/shared';
import { ensureUser } from '../db/users';

export function readMossFastMode(db: Database, userId: string): boolean {
  return db.query<{ moss_fast_mode: number | null }, [string]>(
    'SELECT moss_fast_mode FROM user_preferences WHERE user_id = ?',
  ).get(userId)?.moss_fast_mode === 1;
}

export function writeMossFastMode(db: Database, userId: string, enabled: boolean): void {
  if (!enabled) {
    db.query('DELETE FROM user_preferences WHERE user_id = ?').run(userId);
    return;
  }
  ensureUser(db, userId);
  db.query(`
    INSERT INTO user_preferences (user_id, moss_fast_mode, updated_at)
    VALUES (?, 1, ?)
    ON CONFLICT(user_id) DO UPDATE SET moss_fast_mode = 1, updated_at = excluded.updated_at
  `).run(userId, Date.now());
}

/** Fast mode caps the base sampler without increasing a lower override or changing the saved value. */
export function mossFastSteps(defaultSteps: number, override: number | undefined): number {
  return Math.min(override ?? defaultSteps, MOSS_FAST_MODE_STEPS);
}

/** Per-user base-sampler step overrides. Absent rows mean the model default. */
export function readModelStepsOverrides(db: Database, userId: string): ReadonlyMap<string, number> {
  const rows = db
    .query<{ model_id: string; steps: number }, [string]>(
      'SELECT model_id, steps FROM user_model_steps WHERE user_id = ?',
    )
    .all(userId);
  return new Map(rows.map((row) => [row.model_id, row.steps]));
}

/** The user's override for one model, or undefined when the default applies. */
export function readModelStepsOverride(db: Database, userId: string, modelId: string): number | undefined {
  return db
    .query<{ steps: number }, [string, string]>(
      'SELECT steps FROM user_model_steps WHERE user_id = ? AND model_id = ?',
    )
    .get(userId, modelId)?.steps;
}

/**
 * Stores `steps` for `modelId`, or resets to the default: null, or a value
 * equal to `defaultSteps`, deletes the row so only real overrides persist.
 * Callers validate the model and the MODEL_STEPS_MIN/MAX bounds first; the
 * DB CHECK backs them.
 */
export function writeModelStepsOverride(
  db: Database,
  userId: string,
  modelId: string,
  steps: number | null,
  defaultSteps: number,
  now: number = Date.now(),
): void {
  if (steps === null || steps === defaultSteps) {
    db.query('DELETE FROM user_model_steps WHERE user_id = ? AND model_id = ?').run(userId, modelId);
    return;
  }
  // The FK to users(id) requires the row.
  ensureUser(db, userId);
  db.query(`
    INSERT INTO user_model_steps (user_id, model_id, steps, updated_at)
    VALUES (?, ?, ?, ?)
    ON CONFLICT(user_id, model_id) DO UPDATE SET
      steps = excluded.steps,
      updated_at = excluded.updated_at
  `).run(userId, modelId, steps, now);
}
