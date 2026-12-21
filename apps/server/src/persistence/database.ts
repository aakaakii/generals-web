import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import type { DatabaseSync as DatabaseSyncInstance } from 'node:sqlite';
import { PersistenceError } from './errors.js';

const sqliteRequire = createRequire(import.meta.url);
const { DatabaseSync } = sqliteRequire('node:sqlite') as typeof import('node:sqlite');

export interface Migration {
  version: number;
  name: string;
  sql: string;
}

export interface PersistenceDatabaseOptions {
  busyTimeoutMs?: number;
  migrations?: readonly Migration[];
}

export const PERSISTENCE_SCHEMA_VERSION = 3;

export const PERSISTENCE_MIGRATIONS: readonly Migration[] = [
  {
    version: 1,
    name: 'initial persistence schema',
    sql: `
      CREATE TABLE users (
        id INTEGER PRIMARY KEY,
        username TEXT NOT NULL,
        username_normalized TEXT NOT NULL UNIQUE,
        password_hash TEXT NOT NULL,
        role TEXT NOT NULL DEFAULT 'user' CHECK (role IN ('user', 'admin')),
        rating REAL NOT NULL DEFAULT 0 CHECK (rating >= 0),
        created_at INTEGER NOT NULL
      );

      CREATE TRIGGER users_username_immutable
      BEFORE UPDATE OF username, username_normalized ON users
      FOR EACH ROW
      WHEN NEW.username IS NOT OLD.username
        OR NEW.username_normalized IS NOT OLD.username_normalized
      BEGIN
        SELECT RAISE(ABORT, 'USERNAME_IMMUTABLE');
      END;

      CREATE TABLE sessions (
        token_hash TEXT PRIMARY KEY CHECK (length(token_hash) = 64),
        user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        created_at INTEGER NOT NULL,
        expires_at INTEGER NOT NULL,
        CHECK (expires_at > created_at)
      );

      CREATE INDEX idx_sessions_user_id ON sessions(user_id);
      CREATE INDEX idx_sessions_expires_at ON sessions(expires_at);

      CREATE TABLE invite_codes (
        code TEXT PRIMARY KEY,
        kind TEXT NOT NULL CHECK (kind IN ('normal', 'admin')),
        created_by_user_id INTEGER REFERENCES users(id),
        created_at INTEGER NOT NULL,
        redeemed_by_user_id INTEGER REFERENCES users(id),
        redeemed_at INTEGER,
        CHECK (
          (kind = 'normal' AND length(code) = 6)
          OR (kind = 'admin' AND length(code) = 12 AND substr(code, 1, 4) = 'ADM-')
        ),
        CHECK (
          (redeemed_by_user_id IS NULL AND redeemed_at IS NULL)
          OR (redeemed_by_user_id IS NOT NULL AND redeemed_at IS NOT NULL)
        )
      );

      CREATE INDEX idx_invite_codes_creator ON invite_codes(created_by_user_id);
      CREATE INDEX idx_invite_codes_kind_redeemed ON invite_codes(kind, redeemed_at);

      CREATE TABLE app_meta (
        key TEXT PRIMARY KEY,
        value TEXT NOT NULL
      );

      CREATE TABLE matches (
        id TEXT PRIMARY KEY,
        played_at INTEGER NOT NULL CHECK (played_at >= 0),
        duration_ms INTEGER NOT NULL CHECK (duration_ms >= 0),
        map_snapshot TEXT NOT NULL,
        rated INTEGER NOT NULL CHECK (rated IN (0, 1)),
        created_at INTEGER NOT NULL
      );

      CREATE INDEX idx_matches_played_at ON matches(played_at DESC, id DESC);

      CREATE TABLE match_participants (
        match_id TEXT NOT NULL REFERENCES matches(id) ON DELETE CASCADE,
        user_id INTEGER NOT NULL REFERENCES users(id),
        username_snapshot TEXT NOT NULL,
        rank INTEGER NOT NULL CHECK (rank >= 1),
        kills INTEGER NOT NULL CHECK (kills >= 0),
        death_tick INTEGER NOT NULL CHECK (death_tick >= 0),
        winner INTEGER NOT NULL CHECK (winner IN (0, 1)),
        rating_before REAL NOT NULL CHECK (rating_before >= 0),
        rating_after REAL NOT NULL CHECK (rating_after >= 0),
        rating_delta REAL NOT NULL,
        PRIMARY KEY (match_id, user_id)
      );

      CREATE INDEX idx_match_participants_user ON match_participants(user_id, match_id);
    `,
  },
  {
    version: 2,
    name: 'retain finished room codes on matches',
    sql: `
      ALTER TABLE matches ADD COLUMN room_id TEXT;
      CREATE INDEX idx_matches_room_id ON matches(room_id);
    `,
  },
  {
    version: 3,
    name: 'add account bans with sentinel rating',
    sql: `
      CREATE TABLE users_next (
        id INTEGER PRIMARY KEY,
        username TEXT NOT NULL,
        username_normalized TEXT NOT NULL UNIQUE,
        password_hash TEXT NOT NULL,
        role TEXT NOT NULL DEFAULT 'user' CHECK (role IN ('user', 'admin')),
        rating REAL NOT NULL DEFAULT 0 CHECK (rating = -1 OR rating >= 0),
        banned INTEGER NOT NULL DEFAULT 0 CHECK (banned IN (0, 1)),
        created_at INTEGER NOT NULL,
        CHECK ((banned = 1 AND rating = -1) OR (banned = 0 AND rating >= 0))
      );

      INSERT INTO users_next (
        id, username, username_normalized, password_hash, role, rating, banned, created_at
      )
      SELECT id, username, username_normalized, password_hash, role, rating, 0, created_at
      FROM users;

      DROP TABLE users;
      ALTER TABLE users_next RENAME TO users;

      CREATE TRIGGER users_username_immutable
      BEFORE UPDATE OF username, username_normalized ON users
      FOR EACH ROW
      WHEN NEW.username IS NOT OLD.username
        OR NEW.username_normalized IS NOT OLD.username_normalized
      BEGIN
        SELECT RAISE(ABORT, 'USERNAME_IMMUTABLE');
      END;

      CREATE TABLE match_participants_next (
        match_id TEXT NOT NULL REFERENCES matches(id) ON DELETE CASCADE,
        user_id INTEGER NOT NULL REFERENCES users(id),
        username_snapshot TEXT NOT NULL,
        rank INTEGER NOT NULL CHECK (rank >= 1),
        kills INTEGER NOT NULL CHECK (kills >= 0),
        death_tick INTEGER NOT NULL CHECK (death_tick >= 0),
        winner INTEGER NOT NULL CHECK (winner IN (0, 1)),
        rating_before REAL NOT NULL CHECK (rating_before = -1 OR rating_before >= 0),
        rating_after REAL NOT NULL CHECK (rating_after = -1 OR rating_after >= 0),
        rating_delta REAL NOT NULL,
        PRIMARY KEY (match_id, user_id)
      );

      INSERT INTO match_participants_next (
        match_id, user_id, username_snapshot, rank, kills, death_tick, winner,
        rating_before, rating_after, rating_delta
      )
      SELECT
        match_id, user_id, username_snapshot, rank, kills, death_tick, winner,
        rating_before, rating_after, rating_delta
      FROM match_participants;

      DROP TABLE match_participants;
      ALTER TABLE match_participants_next RENAME TO match_participants;
      CREATE INDEX idx_match_participants_user ON match_participants(user_id, match_id);
    `,
  },
];

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

function validateMigrations(migrations: readonly Migration[]): Migration[] {
  const sorted = [...migrations].sort((a, b) => a.version - b.version);
  const seen = new Set<number>();
  for (const migration of sorted) {
    if (!Number.isSafeInteger(migration.version) || migration.version <= 0) {
      throw new PersistenceError('INVALID_INPUT', '数据库迁移版本必须是正整数');
    }
    if (seen.has(migration.version)) {
      throw new PersistenceError('INVALID_INPUT', `数据库迁移版本重复：${migration.version}`);
    }
    if (!migration.name.trim() || !migration.sql.trim()) {
      throw new PersistenceError('INVALID_INPUT', `数据库迁移 ${migration.version} 缺少名称或 SQL`);
    }
    seen.add(migration.version);
  }
  return sorted;
}

/**
 * SQLite connection wrapper. File databases use WAL, foreign keys and a busy
 * timeout; `:memory:` is supported for tests and ephemeral runs.
 */
export class PersistenceDatabase {
  readonly databasePath: string;
  readonly connection: DatabaseSyncInstance;
  private readonly filePath: string | null;
  private closed = false;

  constructor(databasePath = ':memory:', options: PersistenceDatabaseOptions = {}) {
    if (typeof databasePath !== 'string' || databasePath.trim() === '') {
      throw new PersistenceError('INVALID_DATABASE_PATH', '数据库路径不能为空');
    }

    const busyTimeoutMs = options.busyTimeoutMs ?? 5_000;
    if (!Number.isSafeInteger(busyTimeoutMs) || busyTimeoutMs < 1 || busyTimeoutMs > 600_000) {
      throw new PersistenceError('INVALID_INPUT', 'busy_timeout 必须是 1 到 600000 之间的整数毫秒');
    }

    const migrations = validateMigrations(options.migrations ?? PERSISTENCE_MIGRATIONS);
    if (databasePath.trim() === ':memory:') {
      this.databasePath = ':memory:';
      this.filePath = null;
    } else {
      const resolved = path.resolve(databasePath);
      fs.mkdirSync(path.dirname(resolved), { recursive: true });
      this.databasePath = resolved;
      this.filePath = resolved;
    }

    this.connection = new DatabaseSync(this.databasePath);
    try {
      this.configure(busyTimeoutMs);
      this.migrate(migrations);
    } catch (error) {
      try {
        this.connection.close();
      } catch {
        // Ignore cleanup failures while surfacing the original initialization error.
      }
      this.closed = true;
      if (error instanceof PersistenceError) throw error;
      throw new PersistenceError('DATABASE_ERROR', `数据库初始化失败：${errorMessage(error)}`, {
        cause: error,
      });
    }
  }

  get isClosed(): boolean {
    return this.closed;
  }

  private configure(busyTimeoutMs: number): void {
    const journalRow = this.connection.prepare('PRAGMA journal_mode = WAL').get();
    const journalMode = String(journalRow?.journal_mode ?? '').toLowerCase();
    if (this.filePath !== null && journalMode !== 'wal') {
      throw new PersistenceError('DATABASE_ERROR', `无法为数据库开启 WAL 模式，当前为 ${journalMode || 'unknown'}`);
    }

    this.connection.exec('PRAGMA foreign_keys = ON;');
    const foreignKeysRow = this.connection.prepare('PRAGMA foreign_keys').get();
    if (Number(foreignKeysRow?.foreign_keys) !== 1) {
      throw new PersistenceError('DATABASE_ERROR', '无法开启 SQLite 外键约束');
    }

    // busyTimeoutMs is a validated integer, so interpolation is safe here.
    this.connection.exec(`PRAGMA busy_timeout = ${busyTimeoutMs};`);
    const timeoutRow = this.connection.prepare('PRAGMA busy_timeout').get();
    if (Number(timeoutRow?.timeout) !== busyTimeoutMs) {
      throw new PersistenceError('DATABASE_ERROR', '无法设置 SQLite busy_timeout');
    }
  }

  private migrate(migrations: readonly Migration[]): void {
    this.connection.exec(`
      CREATE TABLE IF NOT EXISTS schema_migrations (
        version INTEGER PRIMARY KEY,
        name TEXT NOT NULL,
        applied_at INTEGER NOT NULL
      );
    `);

    const appliedRows = this.connection.prepare('SELECT version FROM schema_migrations').all();
    const applied = new Set(appliedRows.map((row) => Number(row.version)));
    const insertMigration = this.connection.prepare(
      'INSERT INTO schema_migrations (version, name, applied_at) VALUES (?, ?, ?)',
    );

    const pending = migrations.filter((migration) => !applied.has(migration.version));
    if (pending.length === 0) return;

    // SQLite requires foreign_keys=OFF outside the transaction to rebuild a
    // parent table (users) without rewriting child-table REFERENCES targets.
    // Startup is single-connection, so disable briefly, verify the entire
    // schema after every pending migration, then restore enforcement.
    this.connection.exec('PRAGMA foreign_keys = OFF;');
    try {
      for (const migration of pending) {
        this.connection.exec('BEGIN IMMEDIATE');
        try {
          this.connection.exec(migration.sql);
          insertMigration.run(migration.version, migration.name, Date.now());
          this.connection.exec('COMMIT');
        } catch (error) {
          try {
            this.connection.exec('ROLLBACK');
          } catch {
            // Preserve the original migration failure.
          }
          throw error;
        }
      }
      const violations = this.connection.prepare('PRAGMA foreign_key_check').all();
      if (violations.length > 0) {
        throw new PersistenceError('DATABASE_ERROR', '数据库迁移后外键校验失败');
      }
    } finally {
      this.connection.exec('PRAGMA foreign_keys = ON;');
    }
  }

  transaction<T>(work: () => T): T {
    if (this.closed) {
      throw new PersistenceError('DATABASE_ERROR', '数据库连接已关闭');
    }
    this.connection.exec('BEGIN IMMEDIATE');
    try {
      const result = work();
      this.connection.exec('COMMIT');
      return result;
    } catch (error) {
      try {
        this.connection.exec('ROLLBACK');
      } catch {
        // Preserve the original transaction failure.
      }
      throw error;
    }
  }

  close(): void {
    if (this.closed) return;
    this.connection.close();
    this.closed = true;
  }
}

export function openPersistenceDatabase(
  databasePath = ':memory:',
  options?: PersistenceDatabaseOptions,
): PersistenceDatabase {
  return new PersistenceDatabase(databasePath, options);
}
