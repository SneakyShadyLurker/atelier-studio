// One-shot migration of a plaintext Atelier DATA_DIR into a fresh, per-user
// encrypted DATA_DIR (docs/deployment.md § Artifact encryption, migration).
// All-or-nothing: the destination must be empty, every artifact is verified
// by decrypting it back and comparing SHA-256 with its source, any failure
// exits non-zero, and the data-volume marker is written last. Re-running
// means emptying the destination first; the source is only ever read.
//
// Needs only the public STORAGE_ROOT_RECIPIENT: user identities are created
// here, so this process can verify its own output without the root secret.
//
//   STORAGE_ROOT_RECIPIENT=age1pq1… bun scripts/encrypt-migrate.ts \
//     --source /src --dest /app/data
import { Database } from 'bun:sqlite';
import { copyFileSync, existsSync, fsyncSync, mkdtempSync, openSync, closeSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { MEDIA_EXT_MIME, type MediaExt, type TileExt } from '@atelier/shared';
import { dbPath, openDb } from '../src/db/client';
import { checkDbIntegrity } from '../src/db/integrity';
import { migrate } from '../src/db/migrate';
import {
  DbUserKeyStore,
  StorageKeyring,
  configureStorageKeyring,
  hasAgeMagic,
  verifyOrSeedStorageRoot,
} from '../src/storage/crypto';
import { DATA_VOLUME_MARKER } from '../src/storage/encryptionBoot';
import {
  ARTIFACT_NAME_RE,
  ARTIFACT_ROOT_LIST,
  readArtifactBytes,
  walkArtifactFiles,
  writeAtomic,
  type ArtifactRoot,
} from '../src/storage/files';
import { findMissingReferencedArtifacts } from '../src/storage/verify';

export class EncryptMigrationError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'EncryptMigrationError';
  }
}

export interface EncryptMigrationOptions {
  readonly source: string;
  readonly dest: string;
  readonly rootRecipient: string;
  readonly log?: (line: string) => void;
}

export interface EncryptMigrationSummary {
  readonly users: number;
  readonly files: Record<ArtifactRoot, number>;
  readonly bytes: number;
  readonly batches: number;
  readonly tiles: number;
}

const NO_ABORT = new AbortController().signal;

function sha256(bytes: Uint8Array): string {
  return new Bun.CryptoHasher('sha256').update(bytes).digest('hex');
}

function fsyncPath(path: string): void {
  const fd = openSync(path, 'r');
  try {
    fsyncSync(fd);
  } finally {
    closeSync(fd);
  }
}

// VACUUM INTO from a private copy of the (stopped) source database: the
// source mount is read-only and SQLite cannot open a WAL database there.
function snapshotDatabase(source: string, dest: string, log: (line: string) => void): void {
  const sourceDb = dbPath(source);
  if (!existsSync(sourceDb)) throw new EncryptMigrationError(`${sourceDb} not found`);
  const scratch = mkdtempSync(join(tmpdir(), 'atelier-migrate-db-'));
  try {
    const scratchDb = dbPath(scratch);
    for (const suffix of ['', '-wal', '-shm']) {
      if (existsSync(sourceDb + suffix)) copyFileSync(sourceDb + suffix, scratchDb + suffix);
    }
    const copy = new Database(scratchDb);
    try {
      const integrity = checkDbIntegrity(copy);
      if (!integrity.ok) throw new EncryptMigrationError(`source database integrity_check: ${integrity.problems.join('; ')}`);
      copy.query('VACUUM INTO ?').run(dbPath(dest));
    } finally {
      copy.close();
    }
  } finally {
    rmSync(scratch, { recursive: true, force: true });
  }
  log('database snapshot written (VACUUM INTO)');
}

// VACUUM renumbers batches.rowid; the prompt FTS index is keyed on it
// (docs/deployment.md § WAL grows unexpectedly). Rebuild it from batches exactly
// as the insert triggers would, then prove every row lines up.
function resyncPromptIndex(db: Database): void {
  db.transaction(() => {
    db.run('DELETE FROM batch_prompt_fts');
    db.run(
      'INSERT INTO batch_prompt_fts(rowid, user_id, batch_id, prompt) SELECT rowid, user_id, id, prompt FROM batches WHERE archived_at IS NULL',
    );
  })();
  const mismatched = db
    .query<{ n: number }, []>(
      'SELECT count(*) AS n FROM batch_prompt_fts_content c JOIN batches b ON b.rowid = c.id WHERE b.id <> c.c1',
    )
    .get()?.n ?? -1;
  const indexed = db.query<{ n: number }, []>('SELECT count(*) AS n FROM batch_prompt_fts_content').get()?.n ?? -1;
  const live = db.query<{ n: number }, []>('SELECT count(*) AS n FROM batches WHERE archived_at IS NULL').get()?.n ?? -2;
  if (mismatched !== 0 || indexed !== live) {
    throw new EncryptMigrationError(`prompt index re-sync failed (mismatched=${mismatched}, indexed=${indexed}, live=${live})`);
  }
}

function sourceFiles(source: string, root: ArtifactRoot): { userId: string; name: string; id: string; ext: MediaExt }[] {
  const files: { userId: string; name: string; id: string; ext: MediaExt }[] = [];
  try {
    for (const entry of walkArtifactFiles(source, root, { onInvalidUserDir: 'throw' })) {
      const match = ARTIFACT_NAME_RE.exec(entry.fileName);
      const id = match?.groups?.artifactId;
      const ext = match?.groups?.ext as MediaExt | undefined;
      if (!match || match.groups?.tmp || !id || !ext) continue;
      files.push({ userId: entry.userId, name: entry.fileName, id, ext });
    }
  } catch (error) {
    throw new EncryptMigrationError(error instanceof Error ? error.message : String(error));
  }
  return files;
}

async function migrateArtifact(
  source: string,
  dest: string,
  root: ArtifactRoot,
  file: { userId: string; name: string; id: string; ext: MediaExt },
): Promise<number> {
  const plaintext = new Uint8Array(await Bun.file(join(source, root, file.userId, file.name)).arrayBuffer());
  if (hasAgeMagic(plaintext)) {
    throw new EncryptMigrationError(`${root}/${file.userId}/${file.name} is already age-encrypted`);
  }
  const mime = MEDIA_EXT_MIME[file.ext];
  let stored;
  if (root === 'images') {
    await writeAtomic(dest, 'images', file.userId, file.id, file.ext, plaintext);
    stored = await readArtifactBytes(dest, 'images', file.userId, file.id, file.ext, mime, { signal: NO_ABORT });
  } else {
    if (file.ext === 'mp4') throw new EncryptMigrationError(`${root}/${file.userId}/${file.name}: video outside images/`);
    const ext: TileExt = file.ext;
    const tileMime = MEDIA_EXT_MIME[ext];
    await writeAtomic(dest, root, file.userId, file.id, ext, plaintext);
    stored = await readArtifactBytes(dest, root, file.userId, file.id, ext, tileMime, { signal: NO_ABORT });
  }
  if (!stored || sha256(stored.bytes) !== sha256(plaintext)) {
    throw new EncryptMigrationError(`${root}/${file.userId}/${file.name}: decrypted copy does not match the source`);
  }
  return plaintext.length;
}

function assertReferencedArtifactsPresent(db: Database, dest: string): void {
  const missing = findMissingReferencedArtifacts(db, dest).map((item) => {
    const label = item.kind === 'sequence-master' ? 'sequence master' : item.kind;
    return `${label} ${item.id}`;
  });
  if (missing.length > 0) {
    throw new EncryptMigrationError(`database references ${missing.length} missing artifact(s): ${missing.slice(0, 10).join(', ')}`);
  }
}

export async function runEncryptMigration(options: EncryptMigrationOptions): Promise<EncryptMigrationSummary> {
  const log = options.log ?? ((line: string) => { console.error(line); });
  const { source, dest } = options;
  if (!existsSync(dest)) throw new EncryptMigrationError(`destination ${dest} does not exist`);
  const leftovers = readdirSync(dest);
  if (leftovers.length > 0) {
    throw new EncryptMigrationError(`destination ${dest} is not empty (${leftovers.slice(0, 5).join(', ')}); empty it to retry`);
  }

  snapshotDatabase(source, dest, log);
  const db = openDb({ dataDir: dest });
  try {
    migrate(db, dest);
    resyncPromptIndex(db);
    const integrity = checkDbIntegrity(db);
    if (!integrity.ok) throw new EncryptMigrationError(`destination integrity_check: ${integrity.problems.join('; ')}`);
    if (db.query('PRAGMA foreign_key_check').all().length > 0) {
      throw new EncryptMigrationError('destination foreign_key_check reported violations');
    }
    log('database migrated, prompt index re-synced, integrity ok');

    verifyOrSeedStorageRoot(db, options.rootRecipient);
    configureStorageKeyring(new StorageKeyring({ rootRecipient: options.rootRecipient, store: new DbUserKeyStore(db) }));

    const files: Record<ArtifactRoot, number> = { images: 0, uploads: 0, thumbs: 0 };
    let bytes = 0;
    for (const root of ARTIFACT_ROOT_LIST) {
      for (const file of sourceFiles(source, root)) {
        bytes += await migrateArtifact(source, dest, root, file);
        files[root]++;
      }
      log(`${root}: ${files[root]} artifact(s) encrypted and verified`);
    }
    assertReferencedArtifactsPresent(db, dest);

    const users = db.query<{ n: number }, []>('SELECT count(*) AS n FROM user_storage_keys').get()?.n ?? 0;
    const batches = db.query<{ n: number }, []>('SELECT count(*) AS n FROM batches').get()?.n ?? 0;
    const tiles = db.query<{ n: number }, []>('SELECT count(*) AS n FROM tiles').get()?.n ?? 0;
    db.run('PRAGMA wal_checkpoint(TRUNCATE)');
    const summary: EncryptMigrationSummary = { users, files, bytes, batches, tiles };

    // Last: the marker is what lets production boot on this directory.
    const marker = join(dest, DATA_VOLUME_MARKER);
    writeFileSync(marker, `${JSON.stringify({ migratedAt: new Date().toISOString(), ...summary })}\n`, { flag: 'wx' });
    fsyncPath(marker);
    fsyncPath(dest);
    return summary;
  } finally {
    configureStorageKeyring(null);
    db.close();
  }
}

function argValue(name: string, fallback: string): string {
  const index = process.argv.indexOf(name);
  const value = index === -1 ? undefined : process.argv[index + 1];
  return value ?? fallback;
}

if (import.meta.main) {
  const rootRecipient = process.env.STORAGE_ROOT_RECIPIENT?.trim();
  if (!rootRecipient) {
    console.error('STORAGE_ROOT_RECIPIENT is required');
    process.exit(1);
  }
  try {
    const summary = await runEncryptMigration({
      source: argValue('--source', '/src'),
      dest: argValue('--dest', '/app/data'),
      rootRecipient,
    });
    console.log(JSON.stringify(summary));
  } catch (error) {
    console.error(error instanceof EncryptMigrationError ? `migration failed: ${error.message}` : error);
    process.exit(1);
  }
}
