import type { Database } from 'bun:sqlite';
import { ensureUser } from './users';

/** Reset only the requested switch. A row is unnecessary once both switches are at their defaults. */
export function writeUserPreference(
  db: Database,
  userId: string,
  column: 'condense_prompts' | 'moss_fast_mode',
  value: 0 | 1 | null,
  now: number,
): void {
  if (value === null) {
    db.transaction(() => {
      db.query(`UPDATE user_preferences SET ${column} = NULL, updated_at = ? WHERE user_id = ?`).run(now, userId);
      db.query(`
        DELETE FROM user_preferences
        WHERE user_id = ? AND condense_prompts IS NULL AND moss_fast_mode IS NULL
      `).run(userId);
    })();
    return;
  }
  ensureUser(db, userId);
  db.query(`
    INSERT INTO user_preferences (user_id, ${column}, updated_at)
    VALUES (?, ?, ?)
    ON CONFLICT(user_id) DO UPDATE SET
      ${column} = excluded.${column},
      updated_at = excluded.updated_at
  `).run(userId, value, now);
}
