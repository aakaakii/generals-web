import { describe, expect, it } from 'vitest';
import { PersistenceError } from './errors.js';
import {
  ADMIN_INVITE_CODE_PREFIX,
  BOOTSTRAP_INVITE_COUNT,
  Persistence,
  ROOM_CODE_ALPHABET,
} from './store.js';

const NORMAL_PATTERN = new RegExp(`^[${ROOM_CODE_ALPHABET}]{6}$`);
const ADMIN_PATTERN = new RegExp(`^${ADMIN_INVITE_CODE_PREFIX}[${ROOM_CODE_ALPHABET}]{8}$`);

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

describe('invite codes', () => {
  it('generates exactly 10 bootstrap normal codes once on first startup', () => {
    expect(ROOM_CODE_ALPHABET).toBe('ABCDEFGHJKLMNPQRSTUVWXYZ23456789');
    expect(ROOM_CODE_ALPHABET).toHaveLength(32);
    const persistence = new Persistence();
    const codes = persistence.ensureBootstrapInviteCodes();
    expect(codes).toHaveLength(BOOTSTRAP_INVITE_COUNT);
    expect(new Set(codes.map((code) => code.code)).size).toBe(BOOTSTRAP_INVITE_COUNT);
    for (const code of codes) {
      expect(code.code).toMatch(NORMAL_PATTERN);
      expect(code.kind).toBe('normal');
      expect(code.createdByUserId).toBeNull();
      expect(code.redeemedAt).toBeNull();
    }
    expect(persistence.ensureBootstrapInviteCodes()).toEqual([]);
    const count = persistence.database.connection
      .prepare('SELECT COUNT(*) AS count FROM invite_codes')
      .get() as { count: number };
    expect(Number(count.count)).toBe(BOOTSTRAP_INVITE_COUNT);
    persistence.close();
  });

  it('keeps unused codes valid indefinitely', async () => {
    let now = 1_000;
    const persistence = new Persistence(':memory:', { clock: () => now });
    const [code] = persistence.ensureBootstrapInviteCodes();
    now += 100 * 365 * 24 * 60 * 60 * 1_000;
    const user = await persistence.register({
      username: 'Patient',
      password: 'pw',
      inviteCode: code!.code,
    });
    expect(user.role).toBe('user');
    persistence.close();
  });

  it('generates operations-only admin codes with the ADM-XXXXXXXX format', async () => {
    const persistence = new Persistence();
    const adminCode = persistence.createAdminInviteCode();
    expect(adminCode.code).toMatch(ADMIN_PATTERN);
    expect(adminCode.kind).toBe('admin');
    expect(adminCode.createdByUserId).toBeNull();

    const admin = await persistence.register({
      username: 'OperationsAdmin',
      password: 'pw',
      inviteCode: adminCode.code,
    });
    expect(admin.role).toBe('admin');
    persistence.close();
  });

  it('requires rating >= 1 and deducts exactly 1 in the invite-creation transaction', async () => {
    const persistence = new Persistence();
    const codes = persistence.ensureBootstrapInviteCodes();
    const first = await persistence.register({
      username: 'Creator',
      password: 'pw',
      inviteCode: codes[0]!.code,
    });
    const second = await persistence.register({
      username: 'Opponent',
      password: 'pw',
      inviteCode: codes[1]!.code,
    });

    expectPersistenceError(() => persistence.createInviteCode(first.id), 'INSUFFICIENT_RATING');
    expect(persistence.getUserById(first.id)!.rating).toBe(0);
    const inviteCountBefore = persistence.database.connection
      .prepare('SELECT COUNT(*) AS count FROM invite_codes')
      .get() as { count: number };
    expect(Number(inviteCountBefore.count)).toBe(BOOTSTRAP_INVITE_COUNT);

    persistence.settleMatch({
      matchId: 'rating-for-invite',
      durationMs: 1_000,
      mapSnapshot: { width: 4, height: 4 },
      rated: true,
      participants: [
        { userId: first.id, kills: 0, deathTick: 0, winner: true },
        { userId: second.id, kills: 0, deathTick: 0, winner: false },
      ],
    });
    expect(persistence.getUserById(first.id)!.rating).toBe(1);

    const created = persistence.createInviteCode(first.id);
    expect(created.code).toMatch(NORMAL_PATTERN);
    expect(created.kind).toBe('normal');
    expect(created.createdByUserId).toBe(first.id);
    expect(created.redeemedAt).toBeNull();
    expect(persistence.getUserById(first.id)!.rating).toBe(0);

    expectPersistenceError(() => persistence.createInviteCode(first.id), 'INSUFFICIENT_RATING');
    const inviteCountAfter = persistence.database.connection
      .prepare('SELECT COUNT(*) AS count FROM invite_codes')
      .get() as { count: number };
    expect(Number(inviteCountAfter.count)).toBe(BOOTSTRAP_INVITE_COUNT + 1);

    const redeemed = await persistence.register({
      username: 'Invited',
      password: 'pw',
      inviteCode: created.code,
    });
    expect(redeemed.role).toBe('user');
    const row = persistence.database.connection
      .prepare('SELECT redeemed_by_user_id, redeemed_at FROM invite_codes WHERE code = ?')
      .get(created.code) as { redeemed_by_user_id: number; redeemed_at: number };
    expect(Number(row.redeemed_by_user_id)).toBe(redeemed.id);
    expect(Number(row.redeemed_at)).toBeGreaterThanOrEqual(0);
    persistence.close();
  });

  it('keeps admin code issuance out of the admin-user invite path', async () => {
    const persistence = new Persistence();
    const adminCode = persistence.createAdminInviteCode();
    const admin = await persistence.register({
      username: 'AdminInviter',
      password: 'pw',
      inviteCode: adminCode.code,
    });
    const [code] = persistence.ensureBootstrapInviteCodes();
    const opponent = await persistence.register({
      username: 'AdminOpponent',
      password: 'pw',
      inviteCode: code!.code,
    });

    persistence.settleMatch({
      matchId: 'admin-earns-rating',
      durationMs: 1_000,
      mapSnapshot: { width: 4, height: 4 },
      rated: true,
      participants: [
        { userId: admin.id, kills: 0, deathTick: 0, winner: true },
        { userId: opponent.id, kills: 0, deathTick: 0, winner: false },
      ],
    });

    // Even for an admin account, the ordinary invite method only creates a normal code.
    const normal = persistence.createInviteCode(admin.id);
    expect(normal.kind).toBe('normal');
    const invited = await persistence.register({
      username: 'StillNormal',
      password: 'pw',
      inviteCode: normal.code,
    });
    expect(invited.role).toBe('user');
    persistence.close();
  });

  it('redeems an invite atomically and only once under concurrent registrations', async () => {
    const persistence = new Persistence();
    const codes = persistence.ensureBootstrapInviteCodes();
    const inviteCode = codes[0]!.code;

    const results = await Promise.allSettled([
      persistence.register({ username: 'RaceA', password: 'pw', inviteCode }),
      persistence.register({ username: 'RaceB', password: 'pw', inviteCode }),
    ]);
    const fulfilled = results.filter((result) => result.status === 'fulfilled');
    const rejected = results.filter((result) => result.status === 'rejected');
    expect(fulfilled).toHaveLength(1);
    expect(rejected).toHaveLength(1);
    expect((rejected[0] as PromiseRejectedResult).reason).toMatchObject({
      code: 'INVITE_ALREADY_REDEEMED',
    });

    const users = persistence.database.connection.prepare('SELECT COUNT(*) AS count FROM users').get() as {
      count: number;
    };
    expect(Number(users.count)).toBe(1);

    await expect(
      persistence.register({ username: 'Third', password: 'pw', inviteCode }),
    ).rejects.toMatchObject({ code: 'INVITE_ALREADY_REDEEMED' });
    persistence.close();
  });
});