import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { PERSISTENCE_MIGRATIONS, PersistenceDatabase } from './database.js';
import { PersistenceError } from './errors.js';

const tempDirs: string[] = [];

function tempDir(): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'generals-persistence-db-'));
  tempDirs.push(dir);
  return dir;
}

afterEach(() => {
  for (const dir of tempDirs.splice(0)) {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

describe('PersistenceDatabase initialization and migrations', () => {
  it('opens :memory:, enables foreign_keys and busy_timeout, and creates all tables', () => {
    const database = new PersistenceDatabase(':memory:');
    expect(database.isClosed).toBe(false);

    const foreignKeys = database.connection.prepare('PRAGMA foreign_keys').get() as { foreign_keys: number };
    const busyTimeout = database.connection.prepare('PRAGMA busy_timeout').get() as { timeout: number };
    const journal = database.connection.prepare('PRAGMA journal_mode = WAL').get() as { journal_mode: string };
    expect(Number(foreignKeys.foreign_keys)).toBe(1);
    expect(Number(busyTimeout.timeout)).toBe(5_000);
    expect(String(journal.journal_mode).toLowerCase()).toBe('memory');

    const tables = database.connection
      .prepare("SELECT name FROM sqlite_master WHERE type = 'table' ORDER BY name")
      .all()
      .map((row) => String(row.name));
    expect(tables).toEqual(
      expect.arrayContaining([
        'app_meta',
        'invite_codes',
        'match_participants',
        'matches',
        'schema_migrations',
        'sessions',
        'users',
      ]),
    );

    expect(() =>
      database.connection
        .prepare('INSERT INTO sessions (token_hash, user_id, created_at, expires_at) VALUES (?, ?, ?, ?)')
        .run('a'.repeat(64), 999, 1, 2),
    ).toThrow(/FOREIGN KEY constraint failed/);

    database.close();
    database.close();
    expect(database.isClosed).toBe(true);
  });

  it('uses WAL for file databases, migrates once, and persists data across reopens', () => {
    const dir = tempDir();
    const file = path.join(dir, 'nested', 'generals.sqlite');
    const first = new PersistenceDatabase(file);

    const journal = first.connection.prepare('PRAGMA journal_mode').get() as { journal_mode: string };
    expect(String(journal.journal_mode).toLowerCase()).toBe('wal');
    first.connection.prepare('INSERT INTO app_meta (key, value) VALUES (?, ?)').run('probe', 'persisted');
    first.close();

    const second = new PersistenceDatabase(file);
    expect(second.databasePath).toBe(file);
    const row = second.connection.prepare('SELECT value FROM app_meta WHERE key = ?').get('probe') as { value: string };
    expect(row.value).toBe('persisted');
    const migrations = second.connection.prepare('SELECT COUNT(*) AS count FROM schema_migrations').get() as { count: number };
    expect(Number(migrations.count)).toBe(3);
    const matchColumns = second.connection.prepare('PRAGMA table_info(matches)').all().map((column) => String(column.name));
    expect(matchColumns).toContain('room_id');
    const journalAgain = second.connection.prepare('PRAGMA journal_mode').get() as { journal_mode: string };
    expect(String(journalAgain.journal_mode).toLowerCase()).toBe('wal');
    second.close();
  });

  it('upgrades a v2 database to ban support without losing users, sessions, or match rows', () => {
    const dir = tempDir();
    const file = path.join(dir, 'upgrade.sqlite');
    const old = new PersistenceDatabase(file, {
      migrations: PERSISTENCE_MIGRATIONS.filter((migration) => migration.version <= 2),
    });
    old.connection
      .prepare(
        `INSERT INTO users (
           id, username, username_normalized, password_hash, role, rating, created_at
         ) VALUES (7, 'Legacy', 'legacy', 'hash', 'user', 12.5, 100)`,
      )
      .run();
    old.connection
      .prepare(
        `INSERT INTO sessions (token_hash, user_id, created_at, expires_at)
         VALUES (?, 7, 100, 999999)`,
      )
      .run('a'.repeat(64));
    old.connection
      .prepare(
        `INSERT INTO matches (id, played_at, duration_ms, map_snapshot, rated, created_at, room_id)
         VALUES ('legacy-match', 200, 100, '{}', 1, 200, 'OLD1')`,
      )
      .run();
    old.connection
      .prepare(
        `INSERT INTO match_participants (
           match_id, user_id, username_snapshot, rank, kills, death_tick, winner,
           rating_before, rating_after, rating_delta
         ) VALUES ('legacy-match', 7, 'Legacy', 1, 2, 0, 1, 12.5, 13.5, 1)`,
      )
      .run();
    old.close();

    const upgraded = new PersistenceDatabase(file);
    const migrations = upgraded.connection
      .prepare('SELECT COUNT(*) AS count FROM schema_migrations')
      .get() as { count: number };
    expect(Number(migrations.count)).toBe(3);
    expect(
      upgraded.connection
        .prepare('SELECT username, rating, banned FROM users WHERE id = 7')
        .get(),
    ).toMatchObject({ username: 'Legacy', rating: 12.5, banned: 0 });
    expect(
      upgraded.connection
        .prepare('SELECT user_id FROM sessions WHERE token_hash = ?')
        .get('a'.repeat(64)),
    ).toMatchObject({ user_id: 7 });
    expect(
      upgraded.connection
        .prepare('SELECT room_id FROM matches WHERE id = ?')
        .get('legacy-match'),
    ).toMatchObject({ room_id: 'OLD1' });
    expect(
      upgraded.connection
        .prepare('SELECT rating_after, user_id FROM match_participants WHERE match_id = ?')
        .get('legacy-match'),
    ).toMatchObject({ rating_after: 13.5, user_id: 7 });

    // The sentinel is allowed only together with banned=1.
    expect(() =>
      upgraded.connection.prepare('UPDATE users SET rating = -1 WHERE id = 7').run(),
    ).toThrow(/CHECK constraint failed/);
    expect(() =>
      upgraded.connection
        .prepare('UPDATE users SET banned = 1, rating = -1 WHERE id = 7')
        .run(),
    ).not.toThrow();
    expect(() =>
      upgraded.connection
        .prepare(
          `INSERT INTO match_participants (
             match_id, user_id, username_snapshot, rank, kills, death_tick, winner,
             rating_before, rating_after, rating_delta
           ) VALUES ('legacy-match', 999, 'Ghost', 2, 0, 5, 0, 0, 0, 0)`,
        )
        .run(),
    ).toThrow(/FOREIGN KEY constraint failed/);
    expect(() =>
      upgraded.connection.prepare('UPDATE users SET username = ? WHERE id = 7').run('Renamed'),
    ).toThrow(/USERNAME_IMMUTABLE/);
    expect(upgraded.connection.prepare('PRAGMA foreign_keys').get()).toMatchObject({
      foreign_keys: 1,
    });
    upgraded.close();
  });

  it('rejects invalid paths and invalid busy timeout values with clear errors', () => {
    expect(() => new PersistenceDatabase('   ')).toThrowError(PersistenceError);
    try {
      new PersistenceDatabase(':memory:', { busyTimeoutMs: 0 });
      throw new Error('expected invalid busyTimeoutMs to throw');
    } catch (error) {
      expect(error).toBeInstanceOf(PersistenceError);
      expect((error as PersistenceError).code).toBe('INVALID_INPUT');
    }
  });
});
