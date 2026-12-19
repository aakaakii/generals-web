import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { PersistenceDatabase } from './database.js';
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
    expect(Number(migrations.count)).toBe(2);
    const matchColumns = second.connection.prepare('PRAGMA table_info(matches)').all().map((column) => String(column.name));
    expect(matchColumns).toContain('room_id');
    const journalAgain = second.connection.prepare('PRAGMA journal_mode').get() as { journal_mode: string };
    expect(String(journalAgain.journal_mode).toLowerCase()).toBe('wal');
    second.close();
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