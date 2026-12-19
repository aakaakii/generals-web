import { describe, expect, it } from 'vitest';
import {
  DEFAULT_ELO_WEIGHT,
  DEFAULT_FIRST_PLACE_BONUS,
  DEFAULT_INVITE_PRICE,
} from '@generals/protocol';
import { PersistenceError } from './errors.js';
import { Persistence } from './store.js';

async function createUsers(persistence: Persistence, count: number) {
  const codes = persistence.ensureBootstrapInviteCodes();
  const users = [];
  for (let i = 0; i < count; i += 1) {
    users.push(
      await persistence.register({
        username: `RulePlayer${i + 1}`,
        password: 'pw',
        inviteCode: codes[i]!.code,
      }),
    );
  }
  return users;
}

describe('configurable rating and invite settings', () => {
  it('starts at the positive-sum defaults and persists validated admin updates', () => {
    const persistence = new Persistence(':memory:', { clock: () => 12_345 });
    expect(persistence.getRatingSettings()).toEqual({
      eloWeight: DEFAULT_ELO_WEIGHT,
      firstPlaceBonus: DEFAULT_FIRST_PLACE_BONUS,
      invitePrice: DEFAULT_INVITE_PRICE,
      updatedAt: 0,
    });

    expect(
      persistence.updateRatingSettings({
        eloWeight: 0.5,
        firstPlaceBonus: 2,
        invitePrice: 0.25,
      }),
    ).toEqual({
      eloWeight: 0.5,
      firstPlaceBonus: 2,
      invitePrice: 0.25,
      updatedAt: 12_345,
    });
    expect(persistence.getRatingSettings()).toMatchObject({
      eloWeight: 0.5,
      firstPlaceBonus: 2,
      invitePrice: 0.25,
      updatedAt: 12_345,
    });
    expect(() =>
      persistence.updateRatingSettings({ eloWeight: 1.1, firstPlaceBonus: 0, invitePrice: 1 }),
    ).toThrowError(PersistenceError);
    expect(() =>
      persistence.updateRatingSettings({ eloWeight: 0.7, firstPlaceBonus: -1, invitePrice: 1 }),
    ).toThrowError(PersistenceError);
    persistence.close();
  });

  it('applies new Elo weights only to future settlements and leaves old match rows untouched', async () => {
    const persistence = new Persistence();
    const [first, second] = await createUsers(persistence, 2);

    const firstMatch = persistence.settleMatch({
      matchId: 'before-admin-change',
      roomId: 'OLD1',
      durationMs: 1_000,
      mapSnapshot: { name: 'Old Map' },
      rated: true,
      playedAt: 10_000,
      participants: [
        { userId: first!.id, kills: 0, deathTick: 0, winner: true },
        { userId: second!.id, kills: 0, deathTick: 10, winner: false },
      ],
    });
    expect(firstMatch.participants[0]).toMatchObject({ ratingDelta: 1, ratingAfter: 1 });
    expect(firstMatch.roomId).toBe('OLD1');

    persistence.updateRatingSettings({ eloWeight: 1, firstPlaceBonus: 0, invitePrice: 1 });
    const secondMatch = persistence.settleMatch({
      matchId: 'after-admin-change',
      roomId: 'NEW2',
      durationMs: 1_000,
      mapSnapshot: { name: 'New Map' },
      rated: true,
      playedAt: 20_000,
      participants: [
        { userId: first!.id, kills: 0, deathTick: 0, winner: true },
        { userId: second!.id, kills: 0, deathTick: 10, winner: false },
      ],
    });
    expect(secondMatch.participants[0]).toMatchObject({
      ratingBefore: 1,
      ratingDelta: 0.9425,
      ratingAfter: 1.9425,
    });
    expect(persistence.getMatch('before-admin-change')!.participants[0]).toMatchObject({
      ratingDelta: 1,
      ratingAfter: 1,
    });

    const recent = persistence.listRecentMatches(20);
    expect(recent.map((match) => match.matchId)).toEqual([
      'after-admin-change',
      'before-admin-change',
    ]);
    persistence.close();
  });

  it('charges the configured invite price, including fractional and free prices', async () => {
    const persistence = new Persistence();
    const [first, second] = await createUsers(persistence, 2);
    persistence.settleMatch({
      matchId: 'earn-for-priced-invites',
      durationMs: 1_000,
      mapSnapshot: { width: 4, height: 4 },
      rated: true,
      participants: [
        { userId: first!.id, kills: 0, deathTick: 0, winner: true },
        { userId: second!.id, kills: 0, deathTick: 5, winner: false },
      ],
    });
    expect(persistence.getUserById(first!.id)!.rating).toBe(1);

    persistence.updateRatingSettings({ eloWeight: 0.7, firstPlaceBonus: 0.3, invitePrice: 0.25 });
    persistence.createInviteCode(first!.id);
    expect(persistence.getUserById(first!.id)!.rating).toBe(0.75);

    persistence.updateRatingSettings({ eloWeight: 0.7, firstPlaceBonus: 0.3, invitePrice: 3 });
    expect(() => persistence.createInviteCode(first!.id)).toThrowError(PersistenceError);

    persistence.updateRatingSettings({ eloWeight: 0.7, firstPlaceBonus: 0.3, invitePrice: 0 });
    persistence.createInviteCode(second!.id);
    expect(persistence.getUserById(second!.id)!.rating).toBe(0);
    persistence.close();
  });
});
