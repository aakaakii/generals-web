import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { parseBanUserArg, runBanUserCli } from './adminBan.js';
import { Persistence } from './persistence/index.js';

const tempDirs: string[] = [];

afterEach(() => {
  for (const dir of tempDirs.splice(0)) {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

function tempDir(): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'generals-admin-ban-'));
  tempDirs.push(dir);
  return dir;
}

describe('--ban-user operations command', () => {
  it('parses the flag and bans by username against the configured database', async () => {
    const dir = tempDir();
    const databaseFile = path.join(dir, 'cli.db');
    const persistence = new Persistence(databaseFile);
    const code = persistence.ensureBootstrapInviteCodes()[0]!.code;
    const target = await persistence.register({
      username: 'CliTarget',
      password: 'Secret-123',
      inviteCode: code,
    });
    const session = persistence.createSession(target.id);
    persistence.close();

    const output: string[] = [];
    const stdout = {
      write(chunk: string): boolean {
        output.push(chunk);
        return true;
      },
    };
    const banned = runBanUserCli({
      username: 'clitarget',
      env: { DATABASE_FILE: databaseFile },
      cwd: dir,
      stdout: stdout as unknown as Pick<NodeJS.WriteStream, 'write'>,
    });
    expect(banned).toMatchObject({ username: 'CliTarget', rating: -1, banned: true });
    expect(output.join('')).toContain('已封禁用户 CliTarget');

    const reopened = new Persistence(databaseFile);
    expect(reopened.getUserByUsername('CliTarget')).toMatchObject({ rating: -1, banned: true });
    expect(reopened.verifySession(session.token)).toBeNull();
    reopened.close();

    expect(() =>
      runBanUserCli({
        username: 'MissingUser',
        env: { DATABASE_FILE: databaseFile },
        cwd: dir,
        stdout: stdout as unknown as Pick<NodeJS.WriteStream, 'write'>,
      }),
    ).toThrow(/用户不存在/);
    expect(() =>
      runBanUserCli({
        username: 'CliTarget',
        env: { DATABASE_FILE: ':memory:' },
        cwd: dir,
        stdout: stdout as unknown as Pick<NodeJS.WriteStream, 'write'>,
      }),
    ).toThrow(/:memory:/);
  });

  it('reports a usable error for a missing flag argument', () => {
    expect(parseBanUserArg(['--ban-user', 'Alice'])).toBe('Alice');
    expect(() => parseBanUserArg([])).toThrow(/--ban-user/);
    expect(() => parseBanUserArg(['--ban-user'])).toThrow(/用法/);
  });
});
