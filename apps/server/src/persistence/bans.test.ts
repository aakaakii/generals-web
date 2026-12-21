import { describe, expect, it } from 'vitest';
import { PersistenceError } from './errors.js';
import { Persistence, type PublicUser } from './store.js';

async function setupUsers(count: number) {
  const persistence = new Persistence();
  const codes = persistence.ensureBootstrapInviteCodes();
  const users: PublicUser[] = [];
  for (let i = 0; i < count; i += 1) {
    users.push(
      await persistence.register({
        username: `BanTest${i + 1}`,
        password: 'Secret-123',
        inviteCode: codes[i]!.code,
      }),
    );
  }
  return { persistence, users };
}

function expectPersistenceError(fn: () => unknown, code: string): void {
  try {
    fn();
  } catch (error) {
    expect(error).toBeInstanceOf(PersistenceError);
    expect((error as PersistenceError).code).toBe(code);
    return;
  }
  throw new Error(`expected PersistenceError ${code}`);
}

describe('account bans', () => {
  it('persists banned + rating -1, revokes every session, and blocks authentication', async () => {
    const { persistence, users } = await setupUsers(2);
    const [target, other] = users;
    const setRating = persistence.database.connection.prepare('UPDATE users SET rating = ? WHERE id = ?');
    setRating.run(12.34, target!.id);

    const targetSessionOne = persistence.createSession(target!.id);
    const targetSessionTwo = persistence.createSession(target!.id);
    const otherSession = persistence.createSession(other!.id);

    expect(persistence.banUser(target!.id)).toMatchObject({
      id: target!.id,
      username: 'BanTest1',
      rating: -1,
      banned: true,
    });
    expect(persistence.getUserById(target!.id)).toMatchObject({ rating: -1, banned: true });
    expect(persistence.verifySession(targetSessionOne.token)).toBeNull();
    expect(persistence.verifySession(targetSessionTwo.token)).toBeNull();
    expect(persistence.verifySession(otherSession.token)).not.toBeNull();
    await expect(
      persistence.authenticate({ username: 'bantest1', password: 'Secret-123' }),
    ).rejects.toMatchObject({ code: 'ACCOUNT_BANNED' });
    await expect(
      persistence.authenticate({ username: 'BanTest1', password: 'wrong-password' }),
    ).rejects.toMatchObject({ code: 'INVALID_CREDENTIALS' });
    expectPersistenceError(() => persistence.createSession(target!.id), 'ACCOUNT_BANNED');

    // Repeating a ban is idempotent and does not touch another account.
    expect(persistence.banUser(target!.id)).toMatchObject({ rating: -1, banned: true });
    expect(persistence.getUserById(other!.id)).toMatchObject({ rating: 0, banned: false });
    expectPersistenceError(() => persistence.banUser(999_999), 'USER_NOT_FOUND');

    const entries = persistence.listRatingLeaderboard();
    expect(entries.at(-1)).toMatchObject({
      userId: target!.id,
      rating: -1,
      banned: true,
    });
    expect(entries.find((entry) => entry.userId === other!.id)).toMatchObject({
      rating: 0,
      banned: false,
    });
    expect(() => setRating.run(0, target!.id)).toThrow(/CHECK constraint failed/);

    persistence.close();
  });

  it('keeps a banned participant at -1 during later rated and unrated settlements', async () => {
    const { persistence, users } = await setupUsers(3);
    const [target, opponentOne, opponentTwo] = users;
    persistence.database.connection.prepare('UPDATE users SET rating = 8 WHERE id = ?').run(target!.id);
    persistence.banUser(target!.id);

    const rated = persistence.settleMatch({
      matchId: 'settle-with-banned',
      durationMs: 1_000,
      mapSnapshot: { width: 4, height: 4 },
      rated: true,
      playedAt: 10_000,
      participants: [
        { userId: opponentOne!.id, kills: 0, deathTick: 0, winner: true },
        { userId: target!.id, kills: 0, deathTick: 10, winner: false },
      ],
    });
    expect(rated.participants.find((participant) => participant.userId === target!.id)).toMatchObject({
      banned: true,
      ratingBefore: -1,
      ratingAfter: -1,
      ratingDelta: 0,
    });
    const winner = rated.participants.find((participant) => participant.userId === opponentOne!.id)!;
    expect(winner.ratingAfter).toBeGreaterThan(0);
    expect(persistence.getUserById(target!.id)).toMatchObject({ rating: -1, banned: true });

    const unrated = persistence.settleMatch({
      matchId: 'casual-with-banned',
      durationMs: 1_000,
      mapSnapshot: { width: 4, height: 4 },
      rated: false,
      playedAt: 20_000,
      participants: [
        { userId: opponentTwo!.id, kills: 0, deathTick: 0, winner: true },
        { userId: target!.id, kills: 0, deathTick: 10, winner: false },
      ],
    });
    expect(unrated.participants.find((participant) => participant.userId === target!.id)).toMatchObject({
      banned: true,
      ratingBefore: -1,
      ratingAfter: -1,
      ratingDelta: 0,
    });
    expect(persistence.getUserById(target!.id)).toMatchObject({ rating: -1, banned: true });
    expect(
      persistence.getMatch('settle-with-banned')!.participants.find(
        (participant) => participant.userId === target!.id,
      ),
    ).toMatchObject({ banned: true, ratingAfter: -1 });

    persistence.close();
  });
});
