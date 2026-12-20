import { describe, expect, test } from 'bun:test';
import { Database } from 'bun:sqlite';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { migrate } from '../db/migrate';
import {
  readModelStepsOverride,
  readModelStepsOverrides,
  writeModelStepsOverride,
} from './modelStepsPreference';

function withDb(run: (db: Database) => void): void {
  const dataDir = mkdtempSync(join(tmpdir(), 'atelier-model-steps-'));
  const db = new Database(':memory:');
  try {
    migrate(db, dataDir);
    run(db);
  } finally {
    db.close();
    rmSync(dataDir, { recursive: true, force: true });
  }
}

describe('model steps preference', () => {
  test('writes, reads and resets an override per user and model', () => {
    withDb((db) => {
      expect(readModelStepsOverride(db, 'alice', 'minimax-h3-image')).toBeUndefined();
      writeModelStepsOverride(db, 'alice', 'minimax-h3-image', 12, 8, 1);
      writeModelStepsOverride(db, 'alice', 'moss-base', 30, 50, 2);
      writeModelStepsOverride(db, 'bob', 'minimax-h3-image', 4, 8, 3);
      expect(readModelStepsOverride(db, 'alice', 'minimax-h3-image')).toBe(12);
      expect([...readModelStepsOverrides(db, 'alice')].sort()).toEqual([['minimax-h3-image', 12], ['moss-base', 30]]);

      writeModelStepsOverride(db, 'alice', 'minimax-h3-image', 16, 8, 4);
      expect(readModelStepsOverride(db, 'alice', 'minimax-h3-image')).toBe(16);

      writeModelStepsOverride(db, 'alice', 'minimax-h3-image', null, 8);
      expect(readModelStepsOverride(db, 'alice', 'minimax-h3-image')).toBeUndefined();
      expect(readModelStepsOverride(db, 'bob', 'minimax-h3-image')).toBe(4);
    });
  });

  test('a value equal to the default deletes the row instead of storing it', () => {
    withDb((db) => {
      writeModelStepsOverride(db, 'alice', 'moss-base', 30, 50);
      writeModelStepsOverride(db, 'alice', 'moss-base', 50, 50);
      expect(db.query('SELECT COUNT(*) AS count FROM user_model_steps').get()).toEqual({ count: 0 });
    });
  });

  test('the CHECK rejects values outside 1-100', () => {
    withDb((db) => {
      expect(() => { writeModelStepsOverride(db, 'alice', 'local-test-alpha', 0, 8); }).toThrow(/CHECK constraint failed/i);
      expect(() => { writeModelStepsOverride(db, 'alice', 'local-test-alpha', 101, 8); }).toThrow(/CHECK constraint failed/i);
      writeModelStepsOverride(db, 'alice', 'local-test-alpha', 1, 8);
      writeModelStepsOverride(db, 'alice', 'local-test-beta', 100, 11);
      expect(readModelStepsOverrides(db, 'alice').size).toBe(2);
    });
  });
});
