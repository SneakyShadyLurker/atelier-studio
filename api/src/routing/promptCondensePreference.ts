import type { Database } from 'bun:sqlite';
import { writeUserPreference } from '../db/userPreferences';

/**
 * Whether queued preparation may condense this user's over-budget Krea
 * prompts. On unless the user turned "Condense long prompts" off.
 */
export function readCondensePrompts(db: Database, userId: string): boolean {
  const row = db
    .query<{ condense_prompts: number | null }, [string]>(
      'SELECT condense_prompts FROM user_preferences WHERE user_id = ?',
    )
    .get(userId);
  // The DB CHECK admits 0 and 1; only 0 is written, and 1 reads as the default.
  return row?.condense_prompts !== 0;
}

export function writeCondensePrompts(db: Database, userId: string, enabled: boolean, now: number = Date.now()): void {
  writeUserPreference(db, userId, 'condense_prompts', enabled ? null : 0, now);
}
