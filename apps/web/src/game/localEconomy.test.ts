import { describe, expect, it } from 'vitest';
import { TileType } from '@generals/game-core';
import type { PlayerIncome, PlayerStanding } from '@generals/protocol';
import {
  advanceLocalEconomy,
  globalIncomeTicksBetween,
  normalizeIncomeRules,
  rollbackLocalEconomy,
} from './localEconomy.js';

function board() {
  const width = 4;
  const height = 2;
  const size = width * height;
  const terrain = new Uint8Array(size).fill(TileType.Empty);
  const owner = new Uint32Array(size).fill(0);
  const army = new Int32Array(size).fill(10);
  const visible = new Uint8Array(size).fill(0);
  const standings: PlayerStanding[] = [
    { playerId: 1, army: 40, land: 3 },
    { playerId: 2, army: 15, land: 2 },
  ];
  const set = (idx: number, tile: number, player: number, vis = 1) => {
    terrain[idx] = tile;
    owner[idx] = player;
    visible[idx] = vis;
  };
  set(0, TileType.Base, 1);
  set(1, TileType.City, 1);
  set(2, TileType.Empty, 1);
  set(3, TileType.Ocean, 1);
  set(4, TileType.City, 2);
  set(5, TileType.Base, 2, 0);
  return { width, height, terrain, owner, army, visible, standings };
}

const income: PlayerIncome[] = [
  { playerId: 1, baseCityIncome: 2, globalIncome: 3, oceanDecay: 0 },
  { playerId: 2, baseCityIncome: 1, globalIncome: 2, oceanDecay: 0 },
];

describe('local economy prediction', () => {
  it('adds base/city income only to visible owned tiles and reserves the global bonus for tick 24', () => {
    const game = board();
    const rules = normalizeIncomeRules({});
    advanceLocalEconomy(game, 0, 1, rules, income);
    expect(game.army[0]).toBe(11);
    expect(game.army[1]).toBe(11);
    expect(game.army[2]).toBe(10);
    expect(game.army[3]).toBe(10);
    expect(game.army[4]).toBe(11);
    expect(game.army[5]).toBe(10);
    expect(game.standings).toEqual([
      { playerId: 1, army: 42, land: 3 },
      { playerId: 2, army: 16, land: 2 },
    ]);

    advanceLocalEconomy(game, 1, 24, rules, income);
    expect(game.army[0]).toBe(11 + 23 + 1);
    expect(game.army[1]).toBe(11 + 23 + 1);
    expect(game.army[2]).toBe(10 + 1);
    expect(game.army[3]).toBe(10);
    expect(game.standings).toEqual([
      { playerId: 1, army: 42 + 23 * 2 + 3, land: 3 },
      { playerId: 2, army: 16 + 23 + 2, land: 2 },
    ]);
  });

  it('round-trips a local overrun so a late packet can rewind and replay cleanly', () => {
    const game = board();
    const rules = normalizeIncomeRules({});
    advanceLocalEconomy(game, 10, 50, rules, income);
    const afterOverrun = {
      army: Int32Array.from(game.army),
      standings: game.standings.map((standing) => ({ ...standing })),
    };
    rollbackLocalEconomy(game, 20, 50, rules, income);
    advanceLocalEconomy(game, 20, 50, rules, income);
    expect(Array.from(game.army)).toEqual(Array.from(afterOverrun.army));
    expect(game.standings).toEqual(afterOverrun.standings);
  });

  it('counts global income ticks exactly at the half-open endpoint', () => {
    expect(globalIncomeTicksBetween(0, 24, 24)).toBe(1);
    expect(globalIncomeTicksBetween(1, 24, 24)).toBe(1);
    expect(globalIncomeTicksBetween(23, 24, 24)).toBe(1);
    expect(globalIncomeTicksBetween(24, 47, 24)).toBe(0);
    expect(globalIncomeTicksBetween(24, 48, 24)).toBe(1);
    expect(globalIncomeTicksBetween(48, 48, 24)).toBe(0);
  });
});
