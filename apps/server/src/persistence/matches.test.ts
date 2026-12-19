import { describe, expect, it } from 'vitest';
import { PersistenceError } from './errors.js';
import { Persistence, type PublicUser } from './store.js';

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

const MAP_SNAPSHOT = {
  width: 50,
  height: 50,
  seed: 7,
  terrain: 'base64-terrain',
  baseColors: [0, 1, 2, 3],
};

describe('match settlement and history', () => {
  it('settles a rated match in one transaction with ranking, stats, snapshots, and Elo changes', async () => {
    const playedAt = 1_700_000_000_000;
    const persistence = new Persistence(':memory:', { clock: () => playedAt + 500 });
    const [winner, loser] = await createUsers(persistence, 2);

    const settled = persistence.settleMatch({
      matchId: 'match-rated-1',
      durationMs: 123_456,
      mapSnapshot: MAP_SNAPSHOT,
      rated: true,
      playedAt,
      participants: [
        { userId: winner!.id, kills: 2, deathTick: 0, winner: true },
        { userId: loser!.id, kills: 5, deathTick: 20, winner: false },
      ],
    });

    expect(settled).toMatchObject({
      matchId: 'match-rated-1',
      playedAt,
      durationMs: 123_456,
      mapSnapshot: MAP_SNAPSHOT,
      rated: true,
    });
    expect(settled.participants).toHaveLength(2);
    expect(settled.participants[0]).toMatchObject({
      userId: winner!.id,
      usernameSnapshot: 'Player1',
      rank: 1,
      kills: 2,
      deathTick: 0,
      winner: true,
      ratingBefore: 0,
      ratingAfter: 1,
      ratingDelta: 1,
    });
    expect(settled.participants[1]).toMatchObject({
      userId: loser!.id,
      usernameSnapshot: 'Player2',
      rank: 2,
      kills: 5,
      deathTick: 20,
      winner: false,
      ratingBefore: 0,
      ratingAfter: 0,
      ratingDelta: 0,
    });

    expect(persistence.getMatch('match-rated-1')).toEqual(settled);
    expect(persistence.getMatch('missing-match')).toBeUndefined();
    expect(persistence.getUserById(winner!.id)!.rating).toBe(1);
    expect(persistence.getUserById(loser!.id)!.rating).toBe(0);

    const raw = persistence.database.connection
      .prepare('SELECT map_snapshot, rated FROM matches WHERE id = ?')
      .get('match-rated-1') as { map_snapshot: string; rated: number };
    expect(JSON.parse(raw.map_snapshot)).toEqual(MAP_SNAPSHOT);
    expect(Number(raw.rated)).toBe(1);
    persistence.close();
  });

  it('is state-idempotent for a repeated match id and reports MATCH_ALREADY_SETTLED', async () => {
    const persistence = new Persistence();
    const [winner, loser] = await createUsers(persistence, 2);
    const input = {
      matchId: 'match-idempotent',
      durationMs: 2_000,
      mapSnapshot: { width: 4, height: 4 },
      rated: true,
      playedAt: 10_000,
      participants: [
        { userId: winner!.id, kills: 1, deathTick: 0, winner: true },
        { userId: loser!.id, kills: 0, deathTick: 30, winner: false },
      ],
    } as const;

    persistence.settleMatch(input);
    expect(persistence.getUserById(winner!.id)!.rating).toBe(1);
    expect(persistence.getUserById(loser!.id)!.rating).toBe(0);

    expectPersistenceError(() => persistence.settleMatch(input), 'MATCH_ALREADY_SETTLED');
    expect(persistence.getUserById(winner!.id)!.rating).toBe(1);
    expect(persistence.getUserById(loser!.id)!.rating).toBe(0);

    const matchCount = persistence.database.connection
      .prepare('SELECT COUNT(*) AS count FROM matches')
      .get() as { count: number };
    const participantCount = persistence.database.connection
      .prepare('SELECT COUNT(*) AS count FROM match_participants')
      .get() as { count: number };
    expect(Number(matchCount.count)).toBe(1);
    expect(Number(participantCount.count)).toBe(2);
    persistence.close();
  });

  it('records ranking but leaves existing ratings untouched when rated=false', async () => {
    const persistence = new Persistence();
    const [first, second] = await createUsers(persistence, 2);

    persistence.settleMatch({
      matchId: 'rated-warmup',
      durationMs: 1_000,
      mapSnapshot: { width: 4, height: 4 },
      rated: true,
      playedAt: 10_000,
      participants: [
        { userId: first!.id, kills: 1, deathTick: 0, winner: true },
        { userId: second!.id, kills: 0, deathTick: 20, winner: false },
      ],
    });
    expect(persistence.getUserById(first!.id)!.rating).toBe(1);
    expect(persistence.getUserById(second!.id)!.rating).toBe(0);

    const settled = persistence.settleMatch({
      matchId: 'match-unrated',
      durationMs: 3_000,
      mapSnapshot: { width: 5, height: 5 },
      rated: false,
      playedAt: 20_000,
      participants: [
        { userId: first!.id, kills: 0, deathTick: 0, winner: false },
        { userId: second!.id, kills: 3, deathTick: 0, winner: true },
      ],
    });

    expect(settled.rated).toBe(false);
    expect(settled.participants[0]).toMatchObject({
      userId: second!.id,
      rank: 1,
      ratingBefore: 0,
      ratingAfter: 0,
      ratingDelta: 0,
    });
    expect(settled.participants[1]).toMatchObject({
      userId: first!.id,
      rank: 2,
      ratingBefore: 1,
      ratingAfter: 1,
      ratingDelta: 0,
    });
    expect(persistence.getUserById(first!.id)!.rating).toBe(1);
    expect(persistence.getUserById(second!.id)!.rating).toBe(0);
    persistence.close();
  });

  it('rolls back the whole settlement on missing users or duplicate participants', async () => {
    const persistence = new Persistence();
    const [first, second] = await createUsers(persistence, 2);

    expectPersistenceError(
      () =>
        persistence.settleMatch({
          matchId: 'rollback-match',
          durationMs: 1_000,
          mapSnapshot: { width: 4, height: 4 },
          rated: true,
          participants: [
            { userId: first!.id, kills: 0, deathTick: 0, winner: true },
            { userId: 999_999, kills: 0, deathTick: 0, winner: false },
          ],
        }),
      'USER_NOT_FOUND',
    );

    expectPersistenceError(
      () =>
        persistence.settleMatch({
          matchId: 'rollback-match',
          durationMs: 1_000,
          mapSnapshot: { width: 4, height: 4 },
          rated: true,
          participants: [
            { userId: first!.id, kills: 0, deathTick: 0, winner: true },
            { userId: first!.id, kills: 0, deathTick: 0, winner: false },
          ],
        }),
      'DUPLICATE_PARTICIPANT',
    );

    const beforeRetry = persistence.database.connection
      .prepare('SELECT COUNT(*) AS count FROM matches')
      .get() as { count: number };
    expect(Number(beforeRetry.count)).toBe(0);
    expect(persistence.getUserById(first!.id)!.rating).toBe(0);

    const settled = persistence.settleMatch({
      matchId: 'rollback-match',
      durationMs: 1_000,
      mapSnapshot: { width: 4, height: 4 },
      rated: true,
      participants: [
        { userId: first!.id, kills: 0, deathTick: 0, winner: true },
        { userId: second!.id, kills: 0, deathTick: 0, winner: false },
      ],
    });
    expect(settled.matchId).toBe('rollback-match');
    expect(persistence.getUserById(first!.id)!.rating).toBe(1);
    persistence.close();
  });

  it('updates four zero-rated players with strict ranks and floors negative ratings', async () => {
    const persistence = new Persistence();
    const users = await createUsers(persistence, 4);

    const settled = persistence.settleMatch({
      matchId: 'match-four',
      durationMs: 9_000,
      mapSnapshot: { width: 8, height: 8 },
      rated: true,
      playedAt: 30_000,
      participants: [
        { userId: users[0]!.id, kills: 0, deathTick: 0, winner: true },
        { userId: users[1]!.id, kills: 3, deathTick: 0, winner: false },
        { userId: users[2]!.id, kills: 2, deathTick: 0, winner: false },
        { userId: users[3]!.id, kills: 1, deathTick: 0, winner: false },
      ],
    });

    expect(settled.participants.map((participant) => participant.rank)).toEqual([1, 2, 3, 4]);
    expect(settled.participants.map((participant) => participant.ratingDelta)).toEqual([
      1, 0.3333, 0, 0,
    ]);
    expect(settled.participants.map((participant) => participant.ratingAfter)).toEqual([
      1, 0.3333, 0, 0,
    ]);
    expect(persistence.getUserById(users[1]!.id)!.rating).toBe(0.3333);
    expect(persistence.getUserById(users[2]!.id)!.rating).toBe(0);
    expect(persistence.getUserById(users[3]!.id)!.rating).toBe(0);
    persistence.close();
  });

  it('paginates match history by user newest first with stable totals', async () => {
    const persistence = new Persistence();
    const [first, second] = await createUsers(persistence, 2);

    for (let i = 1; i <= 3; i += 1) {
      persistence.settleMatch({
        matchId: `history-${i}`,
        durationMs: i * 1_000,
        mapSnapshot: { width: 6, height: 6, seed: i },
        rated: true,
        playedAt: i * 10_000,
        participants: [
          { userId: first!.id, kills: i, deathTick: 0, winner: true },
          { userId: second!.id, kills: 0, deathTick: i * 5, winner: false },
        ],
      });
    }

    const page1 = persistence.listUserMatches(first!.id, { limit: 2, offset: 0 });
    expect(page1.total).toBe(3);
    expect(page1.limit).toBe(2);
    expect(page1.offset).toBe(0);
    expect(page1.hasMore).toBe(true);
    expect(page1.items.map((item) => item.matchId)).toEqual(['history-3', 'history-2']);
    expect(page1.items[0]).toMatchObject({
      durationMs: 3_000,
      playedAt: 30_000,
      participantCount: 2,
      usernameSnapshot: 'Player1',
      rank: 1,
      kills: 3,
      winner: true,
    });
    expect(page1.items[0]!.mapSnapshot).toEqual({ width: 6, height: 6, seed: 3 });

    const page2 = persistence.listUserMatches(first!.id, { limit: 2, offset: 2 });
    expect(page2.items.map((item) => item.matchId)).toEqual(['history-1']);
    expect(page2.hasMore).toBe(false);

    const secondPage = persistence.listUserMatches(second!.id, { limit: 1, offset: 0 });
    expect(secondPage.total).toBe(3);
    expect(secondPage.items[0]!.usernameSnapshot).toBe('Player2');
    expect(secondPage.items[0]!.rank).toBe(2);
    expect(secondPage.hasMore).toBe(true);

    expectPersistenceError(
      () => persistence.listUserMatches(first!.id, { limit: 0 }),
      'INVALID_PAGINATION',
    );
    expectPersistenceError(
      () => persistence.listUserMatches(first!.id, { limit: 101 }),
      'INVALID_PAGINATION',
    );
    expectPersistenceError(
      () => persistence.listUserMatches(first!.id, { offset: -1 }),
      'INVALID_PAGINATION',
    );
    expectPersistenceError(() => persistence.listUserMatches(999_999), 'USER_NOT_FOUND');
    persistence.close();
  });
});