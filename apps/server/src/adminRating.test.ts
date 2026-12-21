import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { parseSetRatingArgs, runSetRatingCli } from './adminRating.js';
import { Persistence } from './persistence/index.js';

const tempDirs: string[] = [];

afterEach(() => {
  for (const dir of tempDirs.splice(0)) {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

function tempDir(): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'generals-admin-rating-'));
  tempDirs.push(dir);
  return dir;
}

function captureStdout(output: string[]): Pick<NodeJS.WriteStream, 'write'> {
  return {
    write(chunk: string): boolean {
      output.push(chunk);
      return true;
    },
  } as unknown as Pick<NodeJS.WriteStream, 'write'>;
}

describe('--set-rating operations command', () => {
  it('parses the username and non-negative rating arguments', () => {
    expect(parseSetRatingArgs(['--set-rating', 'Alice', '12.346'])).toEqual({
      username: 'Alice',
      rating: 12.346,
    });
    expect(() => parseSetRatingArgs([])).toThrow(/--set-rating/);
    expect(() => parseSetRatingArgs(['--set-rating', 'Alice'])).toThrow(/用法/);
    expect(() => parseSetRatingArgs(['--set-rating', 'Alice', 'not-a-number'])).toThrow(/有限数字/);
    expect(() => parseSetRatingArgs(['--set-rating', 'Alice', '-1'])).toThrow(/大于等于 0/);
  });

  it('persists a rounded manual rating without revoking the user session', async () => {
    const dir = tempDir();
    const databaseFile = path.join(dir, 'rating.db');
    const persistence = new Persistence(databaseFile);
    const codes = persistence.ensureBootstrapInviteCodes();
    const target = await persistence.register({
      username: 'RatingTarget',
      password: 'Secret-123',
      inviteCode: codes[0]!.code,
    });
    const session = persistence.createSession(target.id);
    // Use another account to prove a banned row cannot be manually raised.
    const other = await persistence.register({
      username: 'BannedTarget',
      password: 'Secret-123',
      inviteCode: codes[1]!.code,
    });
    persistence.banUser(other.id);
    persistence.close();

    const output: string[] = [];
    const updated = runSetRatingCli({
      username: 'RatingTarget',
      rating: 12.346,
      env: { DATABASE_FILE: databaseFile },
      cwd: dir,
      stdout: captureStdout(output),
    });
    expect(updated).toMatchObject({ username: 'RatingTarget', rating: 12.346, banned: false });
    expect(output.join('')).toContain('12.346');

    const reopened = new Persistence(databaseFile);
    expect(reopened.getUserById(target.id)).toMatchObject({ rating: 12.346, banned: false });
    expect(reopened.verifySession(session.token)).not.toBeNull();
    expect(reopened.getUserById(other.id)).toMatchObject({ rating: -1, banned: true });
    reopened.close();

    expect(() =>
      runSetRatingCli({
        username: 'BannedTarget',
        rating: 3,
        env: { DATABASE_FILE: databaseFile },
        cwd: dir,
        stdout: captureStdout(output),
      }),
    ).toThrow(/已封禁/);
  });
});
