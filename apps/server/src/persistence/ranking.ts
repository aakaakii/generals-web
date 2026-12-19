import {
  DEFAULT_ELO_WEIGHT,
  DEFAULT_FIRST_PLACE_BONUS,
} from '@generals/protocol';
import { PersistenceError } from './errors.js';

export type PlayerId = string | number;

export interface RankPlayerInput<Id extends PlayerId = PlayerId> {
  userId: Id;
  kills: number;
  deathTick: number;
  winner: boolean;
}

export interface RankedPlayer<Id extends PlayerId = PlayerId> extends RankPlayerInput<Id> {
  rank: number;
}

export interface EloPlayerInput<Id extends PlayerId = PlayerId> {
  userId: Id;
  rating: number;
  rank: number;
}

export interface EloCalculationOptions {
  /** Fraction of the zero-sum Elo term applied to every player. */
  eloWeight?: number;
  /** System-funded reward added only to rank 1. */
  firstPlaceBonus?: number;
}

export interface EloPlayerResult<Id extends PlayerId = PlayerId> {
  userId: Id;
  rank: number;
  before: number;
  delta: number;
  after: number;
}

export const RATING_DECIMAL_PLACES = 4;

export function roundRating(value: number): number {
  if (!Number.isFinite(value)) {
    throw new PersistenceError('INVALID_ELO_INPUT', '评分必须是有限数值');
  }
  const scaled = value * 10_000;
  if (!Number.isFinite(scaled)) {
    throw new PersistenceError('INVALID_ELO_INPUT', '评分超出可表示范围');
  }
  const rounded = Math.round(scaled) / 10_000;
  return Object.is(rounded, -0) ? 0 : rounded;
}

function validatePlayerId<Id extends PlayerId>(userId: Id, code: 'INVALID_RANKING_INPUT' | 'INVALID_ELO_INPUT'): void {
  if (typeof userId === 'string') {
    if (userId.length === 0 || userId.length > 128) {
      throw new PersistenceError(code, '玩家编号必须是非空字符串或安全整数');
    }
    return;
  }
  if (typeof userId !== 'number' || !Number.isSafeInteger(userId)) {
    throw new PersistenceError(code, '玩家编号必须是非空字符串或安全整数');
  }
}

function validateNonNegativeInteger(
  value: unknown,
  label: string,
  code: 'INVALID_RANKING_INPUT' | 'INVALID_ELO_INPUT',
): asserts value is number {
  if (typeof value !== 'number' || !Number.isSafeInteger(value) || value < 0) {
    throw new PersistenceError(code, `${label} 必须是非负安全整数`);
  }
}

/**
 * Ranks players without mutating the input. Winners are fixed at rank 1;
 * remaining players sort by kills desc, then deathTick desc. Non-winners with
 * identical kills and deathTick share the same competition rank.
 */
export function rankPlayers<Id extends PlayerId>(
  players: readonly RankPlayerInput<Id>[],
): RankedPlayer<Id>[] {
  if (!Array.isArray(players)) {
    throw new PersistenceError('INVALID_RANKING_INPUT', '排名输入必须是玩家数组');
  }

  const seen = new Set<Id>();
  const indexed = players.map((player, index) => {
    if (!player || typeof player !== 'object') {
      throw new PersistenceError('INVALID_RANKING_INPUT', `第 ${index + 1} 位玩家数据无效`);
    }
    validatePlayerId(player.userId, 'INVALID_RANKING_INPUT');
    validateNonNegativeInteger(player.kills, 'kills', 'INVALID_RANKING_INPUT');
    validateNonNegativeInteger(player.deathTick, 'deathTick', 'INVALID_RANKING_INPUT');
    if (typeof player.winner !== 'boolean') {
      throw new PersistenceError('INVALID_RANKING_INPUT', 'winner 必须是布尔值');
    }
    if (seen.has(player.userId)) {
      throw new PersistenceError('INVALID_RANKING_INPUT', `玩家编号重复：${String(player.userId)}`);
    }
    seen.add(player.userId);
    return {
      index,
      player: {
        userId: player.userId,
        kills: player.kills,
        deathTick: player.deathTick,
        winner: player.winner,
        rank: 0,
      },
    };
  });

  indexed.sort((a, b) => {
    if (a.player.winner !== b.player.winner) return a.player.winner ? -1 : 1;
    if (!a.player.winner) {
      if (a.player.kills !== b.player.kills) return a.player.kills > b.player.kills ? -1 : 1;
      if (a.player.deathTick !== b.player.deathTick) {
        return a.player.deathTick > b.player.deathTick ? -1 : 1;
      }
    }
    return a.index - b.index;
  });

  let currentRank = 1;
  for (let i = 0; i < indexed.length; i += 1) {
    const current = indexed[i]!;
    if (i > 0) {
      const previous = indexed[i - 1]!.player;
      const tied = current.player.winner
        ? previous.winner
        : !previous.winner &&
          current.player.kills === previous.kills &&
          current.player.deathTick === previous.deathTick;
      if (!tied) currentRank = i + 1;
    }
    current.player.rank = currentRank;
  }

  return indexed.map((entry) => entry.player);
}

/**
 * Configurable positive-sum multiplayer Elo:
 * E_ij = 1 / (1 + 10^((r_j - r_i) / 20)),
 * S_ij in {0, 1/2, 1} by rank,
 * delta_i = eloWeight * 2/(n-1) * sum_{j != i}(S_ij - E_ij)
 *           + firstPlaceBonus * [rank_i = 1].
 * Ratings are floored at 0 and quantized to 4 decimal places; the returned
 * delta is always rating_after - rating_before.
 */
export function calculateElo<Id extends PlayerId>(
  players: readonly EloPlayerInput<Id>[],
  options: EloCalculationOptions = {},
): EloPlayerResult<Id>[] {
  if (!Array.isArray(players) || players.length < 2) {
    throw new PersistenceError('INVALID_ELO_INPUT', 'Elo 计算至少需要 2 名玩家');
  }
  const eloWeight = options.eloWeight ?? DEFAULT_ELO_WEIGHT;
  const firstPlaceBonus = options.firstPlaceBonus ?? DEFAULT_FIRST_PLACE_BONUS;
  if (typeof eloWeight !== 'number' || !Number.isFinite(eloWeight) || eloWeight < 0 || eloWeight > 1) {
    throw new PersistenceError('INVALID_ELO_INPUT', 'ELO 权重必须在 0 到 1 之间');
  }
  if (
    typeof firstPlaceBonus !== 'number' ||
    !Number.isFinite(firstPlaceBonus) ||
    firstPlaceBonus < 0 ||
    firstPlaceBonus > 10
  ) {
    throw new PersistenceError('INVALID_ELO_INPUT', '第一名加分必须在 0 到 10 之间');
  }

  const seen = new Set<Id>();
  const normalized = players.map((player, index) => {
    if (!player || typeof player !== 'object') {
      throw new PersistenceError('INVALID_ELO_INPUT', `第 ${index + 1} 位玩家数据无效`);
    }
    validatePlayerId(player.userId, 'INVALID_ELO_INPUT');
    if (seen.has(player.userId)) {
      throw new PersistenceError('INVALID_ELO_INPUT', `玩家编号重复：${String(player.userId)}`);
    }
    seen.add(player.userId);
    if (typeof player.rating !== 'number' || !Number.isFinite(player.rating) || player.rating < 0) {
      throw new PersistenceError('INVALID_ELO_INPUT', 'rating 必须是非负有限数值');
    }
    if (!Number.isSafeInteger(player.rank) || player.rank < 1) {
      throw new PersistenceError('INVALID_ELO_INPUT', 'rank 必须是正整数');
    }
    return {
      userId: player.userId,
      rank: player.rank,
      before: roundRating(player.rating),
    };
  });

  const n = normalized.length;
  return normalized.map((player, i) => {
    let scoreDeltaSum = 0;
    for (let j = 0; j < n; j += 1) {
      if (i === j) continue;
      const opponent = normalized[j]!;
      const expected = 1 / (1 + 10 ** ((opponent.before - player.before) / 20));
      const score = player.rank < opponent.rank ? 1 : player.rank > opponent.rank ? 0 : 0.5;
      scoreDeltaSum += score - expected;
    }
    const eloDelta = (2 / (n - 1)) * scoreDeltaSum;
    const rawDelta = eloWeight * eloDelta + (player.rank === 1 ? firstPlaceBonus : 0);
    const after = Math.max(0, roundRating(player.before + rawDelta));
    const delta = roundRating(after - player.before);
    return {
      userId: player.userId,
      rank: player.rank,
      before: player.before,
      delta,
      after,
    };
  });
}