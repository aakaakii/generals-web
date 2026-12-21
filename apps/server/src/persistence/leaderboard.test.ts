import { describe, expect, it } from 'vitest';
import { Persistence, type PublicUser } from './store.js';

async function createUsers(persistence: Persistence, count: number): Promise<PublicUser[]> {
  const codes = persistence.ensureBootstrapInviteCodes();
  const users: PublicUser[] = [];
  for (let i = 0; i < count; i += 1) {
    users.push(
      await persistence.register({
        username: `Player${i + 1}`,
        password: 'pw',
        inviteCode: codes[i]!.code,
      }),
    );
  }
  return users;
}

describe('rating leaderboard persistence', () => {
  it('aggregates all settled matches and applies rating, wins, games, and userId ordering', async () => {
    const persistence = new Persistence();
    const users = await createUsers(persistence, 7);
    const [u1, u2, u3, u4, u5, u6, u7] = users;

    persistence.settleMatch({
      matchId: 'unrated-counted',
      durationMs: 1_000,
      mapSnapshot: { width: 4, height: 4 },
      rated: false,
      playedAt: 1_000,
      participants: [
        { userId: u1!.id, kills: 0, deathTick: 0, winner: true },
        { userId: u2!.id, kills: 0, deathTick: 4, winner: false },
      ],
    });
    persistence.settleMatch({
      matchId: 'rated-second',
      durationMs: 1_000,
      mapSnapshot: { width: 4, height: 4 },
      rated: true,
      playedAt: 2_000,
      participants: [
        { userId: u1!.id, kills: 0, deathTick: 0, winner: true },
        { userId: u3!.id, kills: 0, deathTick: 4, winner: false },
      ],
    });
    persistence.settleMatch({
      matchId: 'rated-third',
      durationMs: 1_000,
      mapSnapshot: { width: 4, height: 4 },
      rated: true,
      playedAt: 3_000,
      participants: [
        { userId: u2!.id, kills: 0, deathTick: 0, winner: true },
        { userId: u4!.id, kills: 0, deathTick: 4, winner: false },
      ],
    });

    const updateRating = persistence.database.connection.prepare(
      'UPDATE users SET rating = ? WHERE id = ?',
    );
    for (const user of [u1!, u2!, u3!, u4!, u5!]) updateRating.run(5, user.id);
    updateRating.run(0, u6!.id);
    updateRating.run(7.126, u7!.id);

    const entries = persistence.listRatingLeaderboard();
    expect(entries.map((entry) => entry.userId)).toEqual([
      u7!.id,
      u1!.id,
      u2!.id,
      u5!.id,
      u3!.id,
      u4!.id,
      u6!.id,
    ]);
    expect(entries.map((entry) => entry.rank)).toEqual([1, 2, 3, 4, 5, 6, 7]);
    expect(
      entries.map((entry) => ({ rating: entry.rating, games: entry.games, wins: entry.wins })),
    ).toEqual([
      { rating: 7.13, games: 0, wins: 0 },
      { rating: 5, games: 2, wins: 2 },
      { rating: 5, games: 2, wins: 1 },
      { rating: 5, games: 0, wins: 0 },
      { rating: 5, games: 1, wins: 0 },
      { rating: 5, games: 1, wins: 0 },
      { rating: 0, games: 0, wins: 0 },
    ]);
    expect(Object.keys(entries[0]!).sort()).toEqual([
      'banned',
      'games',
      'rank',
      'rating',
      'userId',
      'username',
      'wins',
    ]);
    expect(
      entries.every(
        (entry) =>
          typeof entry.userId === 'number' &&
          typeof entry.rating === 'number' &&
          typeof entry.games === 'number' &&
        typeof entry.wins === 'number' &&
        typeof entry.banned === 'boolean',
      ),
    ).toBe(true);
    persistence.close();
  });
});
