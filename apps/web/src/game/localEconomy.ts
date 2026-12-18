import { TileType } from '@generals/game-core';
import type { IncomeRules, PlayerIncome, PlayerStanding } from '@generals/protocol';
import type { ClientGameState } from './state.js';

export const DEFAULT_INCOME_RULES: Readonly<IncomeRules> = Object.freeze({
  baseIncome: 1,
  cityIncome: 1,
  globalEveryTicks: 24,
});

type EconomyGame = Pick<
  ClientGameState,
  'width' | 'height' | 'terrain' | 'owner' | 'army' | 'visible'
> & { standings: PlayerStanding[] };

export function normalizeIncomeRules(
  rules: Partial<IncomeRules> | null | undefined,
): IncomeRules {
  const positive = (value: number | undefined, fallback: number): number =>
    Number.isFinite(value) && (value as number) > 0 ? (value as number) : fallback;
  return {
    baseIncome: positive(rules?.baseIncome, DEFAULT_INCOME_RULES.baseIncome),
    cityIncome: positive(rules?.cityIncome, DEFAULT_INCOME_RULES.cityIncome),
    globalEveryTicks: Math.max(
      1,
      Math.floor(positive(rules?.globalEveryTicks, DEFAULT_INCOME_RULES.globalEveryTicks)),
    ),
  };
}

/** Number of global-income ticks in the half-open range (fromTick, toTick]. */
export function globalIncomeTicksBetween(
  fromTick: number,
  toTick: number,
  globalEveryTicks: number,
): number {
  if (
    !Number.isFinite(fromTick) ||
    !Number.isFinite(toTick) ||
    !Number.isFinite(globalEveryTicks) ||
    globalEveryTicks <= 0 ||
    toTick <= fromTick
  ) {
    return 0;
  }
  return Math.floor(toTick / globalEveryTicks) - Math.floor(fromTick / globalEveryTicks);
}

function applyLocalEconomy(
  game: EconomyGame,
  fromTick: number,
  toTick: number,
  rules: IncomeRules,
  income: readonly PlayerIncome[],
  direction: 1 | -1,
): void {
  const span = toTick - fromTick;
  if (!Number.isFinite(span) || span <= 0) return;
  const globalTicks = globalIncomeTicksBetween(fromTick, toTick, rules.globalEveryTicks);
  const size = Math.min(game.army.length, game.terrain.length, game.owner.length, game.visible.length);
  const terrainDelta = rules.baseIncome * span;
  const cityDelta = rules.cityIncome * span;
  const globalDelta = globalTicks;
  if (direction === 1) {
    for (let idx = 0; idx < size; idx += 1) {
      if (game.visible[idx] !== 1 || game.owner[idx] === 0) continue;
      const terrain = game.terrain[idx];
      let delta = 0;
      if (terrain === TileType.Base) delta += terrainDelta;
      else if (terrain === TileType.City) delta += cityDelta;
      if (terrain !== TileType.Ocean && terrain !== TileType.Neutral) delta += globalDelta;
      if (delta !== 0) game.army[idx] += delta;
    }
  } else {
    for (let idx = 0; idx < size; idx += 1) {
      if (game.visible[idx] !== 1 || game.owner[idx] === 0) continue;
      const terrain = game.terrain[idx];
      let delta = 0;
      if (terrain === TileType.Base) delta += terrainDelta;
      else if (terrain === TileType.City) delta += cityDelta;
      if (terrain !== TileType.Ocean && terrain !== TileType.Neutral) delta += globalDelta;
      if (delta !== 0) game.army[idx] -= delta;
    }
  }

  if (income.length === 0 || game.standings.length === 0) return;
  const byPlayer = new Map<number, PlayerIncome>();
  for (const entry of income) byPlayer.set(entry.playerId, entry);
  let changed = false;
  const next = game.standings.map((standing) => {
    const entry = byPlayer.get(standing.playerId);
    if (!entry) return standing;
    const delta =
      (entry.baseCityIncome - entry.oceanDecay) * span + entry.globalIncome * globalTicks;
    if (delta === 0) return standing;
    changed = true;
    return { ...standing, army: standing.army + delta * direction };
  });
  if (changed) game.standings = next;
}

/** Apply the same income phase as server advanceTick to currently visible tiles. */
export function advanceLocalEconomy(
  game: EconomyGame,
  fromTick: number,
  toTick: number,
  rules: IncomeRules,
  income: readonly PlayerIncome[] = [],
): void {
  applyLocalEconomy(game, fromTick, toTick, rules, income, 1);
}

/** Roll back a short local overrun before applying a late authoritative packet. */
export function rollbackLocalEconomy(
  game: EconomyGame,
  fromTick: number,
  toTick: number,
  rules: IncomeRules,
  income: readonly PlayerIncome[] = [],
): void {
  applyLocalEconomy(game, fromTick, toTick, rules, income, -1);
}
