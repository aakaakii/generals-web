import { createHash } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { PersistenceError } from './errors.js';
import { hashPassword, verifyPassword, MAX_PASSWORD_BYTES } from './password.js';
import { Persistence } from './store.js';

function expectPersistenceError(fn: () => unknown, code: string): PersistenceError {
  try {
    fn();
  } catch (error) {
    expect(error).toBeInstanceOf(PersistenceError);
    expect((error as PersistenceError).code).toBe(code);
    return error as PersistenceError;
  }
  throw new Error(`expected PersistenceError ${code}`);
}

describe('password hashing', () => {
  it('uses asynchronous scrypt with an independent random salt and constant-time verification', async () => {
    const first = await hashPassword('正确的密码-Aa1!');
    const second = await hashPassword('正确的密码-Aa1!');

    expect(first).not.toBe(second);
    expect(first).toMatch(/^scrypt\$16384\$8\$1\$[A-Za-z0-9_-]+\$[A-Za-z0-9_-]+$/);
    expect(await verifyPassword('正确的密码-Aa1!', first)).toBe(true);
    expect(await verifyPassword('错误密码', first)).toBe(false);
    expect(await verifyPassword('anything', 'malformed-hash')).toBe(false);
  });

  it('rejects empty and over-limit passwords', async () => {
    await expect(hashPassword('')).rejects.toMatchObject({ code: 'PASSWORD_REQUIRED' });
    const tooLong = 'a'.repeat(MAX_PASSWORD_BYTES + 1);
    await expect(hashPassword(tooLong)).rejects.toMatchObject({ code: 'PASSWORD_TOO_LONG' });
    expect(await verifyPassword(tooLong, await hashPassword('valid'))).toBe(false);
  });
});

describe('users and authentication', () => {
  it('registers with a one-time invite, enforces case-insensitive unique immutable usernames, and authenticates', async () => {
    const persistence = new Persistence();
    const codes = persistence.ensureBootstrapInviteCodes();
    expect(codes).toHaveLength(10);

    const alice = await persistence.register({
      username: '  Alice  ',
      password: 'Secret-123',
      inviteCode: codes[0]!.code.toLowerCase(),
    });
    expect(alice).toMatchObject({ username: 'Alice', role: 'user', rating: 0 });

    const stored = persistence.database.connection
      .prepare('SELECT password_hash FROM users WHERE id = ?')
      .get(alice.id) as { password_hash: string };
    expect(stored.password_hash).not.toContain('Secret-123');
    expect(stored.password_hash.startsWith('scrypt$')).toBe(true);

    await expect(
      persistence.register({
        username: 'alice',
        password: 'Another-123',
        inviteCode: codes[1]!.code,
      }),
    ).rejects.toMatchObject({ code: 'USERNAME_TAKEN' });

    // The failed duplicate registration must not consume the invite.
    const bob = await persistence.register({
      username: 'ＢＯＢ',
      password: 'Another-123',
      inviteCode: codes[1]!.code,
    });
    expect(bob.username).toBe('BOB');

    expect(() =>
      persistence.database.connection
        .prepare('UPDATE users SET username = ? WHERE id = ?')
        .run('Alice2', alice.id),
    ).toThrow(/USERNAME_IMMUTABLE/);

    const authenticated = await persistence.authenticate({
      username: 'ALICE',
      password: 'Secret-123',
    });
    expect(authenticated.id).toBe(alice.id);
    await expect(
      persistence.authenticate({ username: 'alice', password: 'wrong-password' }),
    ).rejects.toMatchObject({ code: 'INVALID_CREDENTIALS' });
    persistence.close();
  });

  it('rejects malformed, unknown, and already redeemed invite codes clearly', async () => {
    const persistence = new Persistence();
    const codes = persistence.ensureBootstrapInviteCodes();

    await expect(
      persistence.register({ username: 'BadCode', password: 'pw', inviteCode: 'ABC' }),
    ).rejects.toMatchObject({ code: 'INVALID_INVITE_CODE' });

    const exists = persistence.database.connection.prepare('SELECT 1 FROM invite_codes WHERE code = ?');
    const alphabet = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
    let missing = '';
    for (let n = 0; n < 1_000; n += 1) {
      const candidate = `${alphabet[Math.floor(n / 32) % 32]}${alphabet[n % 32]}AAAA`;
      if (!exists.get(candidate)) {
        missing = candidate;
        break;
      }
    }
    expect(missing).not.toBe('');
    await expect(
      persistence.register({ username: 'MissingCode', password: 'pw', inviteCode: missing }),
    ).rejects.toMatchObject({ code: 'INVITE_NOT_FOUND' });

    await persistence.register({ username: 'First', password: 'pw', inviteCode: codes[0]!.code });
    await expect(
      persistence.register({ username: 'Second', password: 'pw', inviteCode: codes[0]!.code }),
    ).rejects.toMatchObject({ code: 'INVITE_ALREADY_REDEEMED' });
    expect(persistence.getUserByUsername('Second')).toBeUndefined();
    persistence.close();
  });
});

describe('sessions', () => {
  it('stores only SHA-256 token hashes and supports verify, revoke, and expiry', async () => {
    let now = 1_700_000_000_000;
    const persistence = new Persistence(':memory:', { clock: () => now });
    const [code] = persistence.ensureBootstrapInviteCodes();
    const user = await persistence.register({
      username: 'SessionUser',
      password: 'pw',
      inviteCode: code!.code,
    });

    const created = persistence.createSession(user.id, { ttlMs: 1_000 });
    expect(created.expiresAt).toBe(now + 1_000);

    const stored = persistence.database.connection
      .prepare('SELECT token_hash FROM sessions')
      .all() as Array<{ token_hash: string }>;
    expect(stored).toHaveLength(1);
    expect(stored[0]!.token_hash).toBe(createHash('sha256').update(created.token).digest('hex'));
    expect(stored[0]!.token_hash).not.toBe(created.token);

    const verified = persistence.verifySession(created.token, now + 999);
    expect(verified?.user.id).toBe(user.id);
    expect(verified?.expiresAt).toBe(created.expiresAt);
    expect(persistence.verifySession('not-a-real-token', now)).toBeNull();

    now += 1_000;
    expect(persistence.verifySession(created.token)).toBeNull();
    const remaining = persistence.database.connection
      .prepare('SELECT COUNT(*) AS count FROM sessions')
      .get() as { count: number };
    expect(Number(remaining.count)).toBe(0);

    const second = persistence.createSession(user.id, { ttlMs: 5_000, now: 100_000 });
    const third = persistence.createSession(user.id, { ttlMs: 5_000, now: 100_000 });
    expect(second.token).not.toBe(third.token);
    expect(persistence.revokeSession(second.token)).toBe(true);
    expect(persistence.revokeSession(second.token)).toBe(false);
    expect(persistence.verifySession(second.token, 100_001)).toBeNull();
    expect(persistence.verifySession(third.token, 100_001)?.user.id).toBe(user.id);

    const short = persistence.createSession(user.id, { ttlMs: 10, now: 200_000 });
    expect(persistence.verifySession(short.token, 200_009)?.user.id).toBe(user.id);
    expect(persistence.purgeExpiredSessions(200_010)).toBeGreaterThanOrEqual(1);
    expect(persistence.verifySession(short.token, 200_009)).toBeNull();
    persistence.close();
  });

  it('returns USER_NOT_FOUND when creating a session for a missing user', () => {
    const persistence = new Persistence();
    expectPersistenceError(() => persistence.createSession(999), 'USER_NOT_FOUND');
    persistence.close();
  });
});