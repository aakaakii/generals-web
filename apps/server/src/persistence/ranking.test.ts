import { describe, expect, it } from 'vitest';
import { PersistenceError } from './errors.js';
import { calculateElo, rankPlayers } from './ranking.js';

describe('rankPlayers', () => {
  it('fixes the winner at rank 1, then sorts non-winners by kills and deathTick with ties', () => {
    const input = [
      { userId: 1, kills: 0, deathTick: 20, winner: true },
      { userId: 2, kills: 5, deathTick: 10, winner: false },
      { userId: 3, kills: 5, deathTick: 30, winner: false },
      { userId: 4, kills: 5, deathTick: 30, winner: false },
      { userId: 5, kills: 4, deathTick: 99, winner: false },
    ];
    const snapshot = structuredClone(input);

    const ranked = rankPlayers(input);
    expect(ranked.map((player) => player.userId)).toEqual([1, 3, 4, 2, 5]);
    expect(ranked.map((player) => player.rank)).toEqual([1, 2, 2, 4, 5]);
    expect(input).toEqual(snapshot);
  });

  it('gives all identical non-winners the same competition rank', () => {
    const ranked = rankPlayers([
      { userId: 'a', kills: 0, deathTick: 0, winner: false },
      { userId: 'b', kills: 0, deathTick: 0, winner: false },
      { userId: 'c', kills: 0, deathTick: 0, winner: false },
    ]);
    expect(ranked.map((player) => player.rank)).toEqual([1, 1, 1]);
  });

  it('rejects duplicate players and negative counters', () => {
    expect(() =>
      rankPlayers([
        { userId: 1, kills: 0, deathTick: 0, winner: false },
        { userId: 1, kills: 1, deathTick: 0, winner: false },
      ]),
    ).toThrowError(PersistenceError);

    expect(() =>
      rankPlayers([{ userId: 1, kills: -1, deathTick: 0, winner: false }]),
    ).toThrowError(PersistenceError);
  });
});

describe('calculateElo', () => {
  it('awards +1 to the winner in a 2-player 0-vs-0 game and floors the loser at 0', () => {
    const ranked = rankPlayers([
      { userId: 'winner', kills: 0, deathTick: 0, winner: true },
      { userId: 'loser', kills: 0, deathTick: 0, winner: false },
    ]);
    const results = calculateElo([
      { userId: ranked[0]!.userId, rating: 0, rank: ranked[0]!.rank },
      { userId: ranked[1]!.userId, rating: 0, rank: ranked[1]!.rank },
    ]);

    const winner = results.find((result) => result.userId === 'winner')!;
    const loser = results.find((result) => result.userId === 'loser')!;
    expect(winner).toMatchObject({ before: 0, delta: 1, after: 1 });
    expect(loser).toMatchObject({ before: 0, after: 0, delta: 0 });
  });

  it('updates all four players from 0 and floors negative results at 0', () => {
    const results = calculateElo([
      { userId: 1, rating: 0, rank: 1 },
      { userId: 2, rating: 0, rank: 2 },
      { userId: 3, rating: 0, rank: 3 },
      { userId: 4, rating: 0, rank: 4 },
    ]);

    expect(results.map((result) => result.after)).toEqual([1, 0.2333, 0, 0]);
    expect(results.map((result) => result.delta)).toEqual([1, 0.2333, 0, 0]);
    expect(results.map((result) => result.rank)).toEqual([1, 2, 3, 4]);
  });

  it('injects the configured first-place growth pool when no rating hits the floor', () => {
    const results = calculateElo([
      { userId: 1, rating: 20, rank: 1 },
      { userId: 2, rating: 20, rank: 2 },
      { userId: 3, rating: 20, rank: 3 },
      { userId: 4, rating: 20, rank: 4 },
    ]);

    expect(results.map((result) => result.delta)).toEqual([1, 0.2333, -0.2333, -0.7]);
    const sum = results.reduce((total, result) => total + result.delta, 0);
    expect(sum).toBeCloseTo(0.3, 4);
  });

  it('makes a lower-rated upset worth more than a higher-rated expected win', () => {
    const expectedWin = calculateElo([
      { userId: 'high', rating: 20, rank: 1 },
      { userId: 'low', rating: 0, rank: 2 },
    ]);
    const upset = calculateElo([
      { userId: 'low', rating: 0, rank: 1 },
      { userId: 'high', rating: 20, rank: 2 },
    ]);

    expect(expectedWin.find((r) => r.userId === 'high')!.delta).toBeCloseTo(0.4273, 4);
    expect(upset.find((r) => r.userId === 'low')!.delta).toBeCloseTo(1.5727, 4);
    expect(upset.find((r) => r.userId === 'low')!.delta).toBeGreaterThan(
      expectedWin.find((r) => r.userId === 'high')!.delta,
    );
    expect(upset.find((r) => r.userId === 'high')!.delta).toBeCloseTo(-1.2727, 4);
  });

  it('uses S=1/2 when ranks are tied', () => {
    const results = calculateElo([
      { userId: 'winner', rating: 10, rank: 1 },
      { userId: 'tie-a', rating: 10, rank: 2 },
      { userId: 'tie-b', rating: 10, rank: 2 },
    ]);

    expect(results.find((r) => r.userId === 'winner')!.delta).toBe(1);
    expect(results.find((r) => r.userId === 'tie-a')!.delta).toBe(-0.35);
    expect(results.find((r) => r.userId === 'tie-b')!.delta).toBe(-0.35);
  });

  it('keeps a 2-1 head-to-head leader ahead under the default positive-sum rule', () => {
    let a = 0;
    let b = 0;
    for (const winner of ['A', 'A', 'B'] as const) {
      const results = calculateElo([
        { userId: 'A', rating: a, rank: winner === 'A' ? 1 : 2 },
        { userId: 'B', rating: b, rank: winner === 'B' ? 1 : 2 },
      ]);
      a = results.find((result) => result.userId === 'A')!.after;
      b = results.find((result) => result.userId === 'B')!.after;
    }
    expect(a).toBeCloseTo(1.1811, 4);
    expect(b).toBeCloseTo(1.0786, 4);
    expect(a).toBeGreaterThan(b);
  });

  it('applies custom admin weights to future-like inputs and keeps the total delta positive', () => {
    const results = calculateElo(
      [
        { userId: 1, rating: 10, rank: 1 },
        { userId: 2, rating: 10, rank: 2 },
      ],
      { eloWeight: 0.5, firstPlaceBonus: 2 },
    );
    expect(results.map((result) => result.delta)).toEqual([2.5, -0.5]);
    expect(results.reduce((total, result) => total + result.delta, 0)).toBeCloseTo(2, 10);
  });
});