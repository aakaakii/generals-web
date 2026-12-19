import { TileType, type GameState, type Position } from '@generals/game-core';
import type {
  MatchRankingEntry,
  PlayerIncome,
  PlayerStanding,
  RoomListPlayer,
  RoomPhase,
  RoomPlayerSummary,
  RoomSettings,
  RoomState,
  RoomSummary,
} from '@generals/protocol';

export interface RoomListProjectionPlayer {
  id: number;
  userId: number;
  nickname: string;
  rating: number;
  color: string;
}

export interface RoomSummaryProjectionInput {
  id: string;
  phase: RoomPhase;
  rated: boolean;
  createdAt: number;
  startedAt: number | null;
  hostId: number | null;
  maxPlayers: number;
  mapName: string | null;
  players: Iterable<RoomListProjectionPlayer>;
}

export interface RoomStateProjectionPlayer extends RoomListProjectionPlayer {
  connected: boolean;
  voted: boolean;
  eliminated: boolean;
  spectating: boolean;
  kills: number;
  deathTick: number | null;
}

export interface RoomStateProjectionInput {
  id: string;
  phase: RoomPhase;
  rated: boolean;
  createdAt: number;
  startedAt: number | null;
  hostId: number | null;
  maxPlayers: number;
  tickMs: number;
  baseTickMs: number;
  settings: RoomSettings;
  mapId: string | null;
  mapName: string | null;
  players: Iterable<RoomStateProjectionPlayer>;
  requiredVotes: number;
  countdownRemainingMs: number | null;
  canStart: boolean;
}

export interface FallbackRankingPlayer {
  id: number;
  userId: number;
  nickname: string;
  rating: number;
  kills: number;
  deathTick: number | null;
}

export interface ReplaySnapshotPlayer {
  id: number;
  connected: boolean;
  eliminated: boolean;
  pendingMoves: readonly { to: Position }[];
}

export function projectRoomSummary(input: RoomSummaryProjectionInput): RoomSummary {
  const players = [...input.players];
  const host = input.hostId !== null ? players.find((player) => player.id === input.hostId) : undefined;
  const listPlayers: RoomListPlayer[] = players
    .sort((a, b) => a.id - b.id)
    .map((player) => ({
      id: player.id,
      userId: player.userId,
      username: player.nickname,
      rating: player.rating,
      color: player.color,
      isHost: player.id === input.hostId,
    }));
  return {
    id: input.id,
    phase: input.phase,
    rated: input.rated,
    createdAt: input.createdAt,
    startedAt: input.startedAt,
    playerCount: listPlayers.length,
    maxPlayers: input.maxPlayers,
    hostName: host?.nickname ?? '—',
    mapName: input.mapName,
    players: listPlayers,
  };
}

export function projectRoomState(input: RoomStateProjectionInput): RoomState {
  const players = [...input.players];
  const voted = players.filter((player) => player.connected && player.voted).length;
  const total = players.length;
  const playerSummaries: RoomPlayerSummary[] = players
    .sort((a, b) => a.id - b.id)
    .map((player) => ({
      id: player.id,
      userId: player.userId,
      nickname: player.nickname,
      rating: player.rating,
      color: player.color,
      connected: player.connected,
      voted: player.voted,
      isHost: player.id === input.hostId,
      eliminated: player.eliminated,
      spectating: player.spectating || input.phase === 'ended',
      kills: player.kills,
      deathTick: player.deathTick,
    }));
  return {
    id: input.id,
    phase: input.phase,
    rated: input.rated,
    createdAt: input.createdAt,
    startedAt: input.startedAt,
    hostId: input.hostId,
    maxPlayers: input.maxPlayers,
    tickMs: input.tickMs,
    baseTickMs: input.baseTickMs,
    settings: { ...input.settings },
    mapId: input.mapId,
    mapName: input.mapName,
    players: playerSummaries,
    votes: { voted, required: input.requiredVotes, total },
    countdownRemainingMs: input.countdownRemainingMs,
    canStart: input.canStart,
  };
}

/** Derive whole-map standings and sparse local-income inputs from one game state. */
export function computeAuthoritativeSummary(source: GameState | null): {
  standings: PlayerStanding[];
  income: PlayerIncome[];
} {
  if (!source) return { standings: [], income: [] };
  const totals = new Map<
    number,
    PlayerStanding & {
      baseCityIncome: number;
      globalIncome: number;
      oceanDecay: number;
    }
  >();
  for (const player of source.players) {
    totals.set(player.id, {
      playerId: player.id,
      army: 0,
      land: 0,
      baseCityIncome: 0,
      globalIncome: 0,
      oceanDecay: 0,
    });
  }
  const size = Math.min(source.owner.length, source.army.length, source.terrain.length);
  for (let idx = 0; idx < size; idx += 1) {
    const ownerId = source.owner[idx];
    if (ownerId === 0) continue;
    const total = totals.get(ownerId);
    if (!total) continue;
    total.land += 1;
    total.army += Math.max(0, source.army[idx]);
    const terrain = source.terrain[idx];
    if (terrain === TileType.Ocean) {
      total.oceanDecay += 1;
    } else if (terrain !== TileType.Neutral) {
      total.globalIncome += 1;
      if (terrain === TileType.Base) total.baseCityIncome += source.config.baseIncome;
      else if (terrain === TileType.City) total.baseCityIncome += source.config.cityIncome;
    }
  }
  const standings: PlayerStanding[] = [];
  const income: PlayerIncome[] = [];
  for (const total of totals.values()) {
    standings.push({ playerId: total.playerId, army: total.army, land: total.land });
    income.push({
      playerId: total.playerId,
      baseCityIncome: total.baseCityIncome,
      globalIncome: total.globalIncome,
      oceanDecay: total.oceanDecay,
    });
  }
  return { standings, income };
}

export function buildFallbackRanking(
  players: Iterable<FallbackRankingPlayer>,
  winnerId: number | null,
): MatchRankingEntry[] {
  const ordered = [...players].sort((a, b) => {
    if (a.id === winnerId) return -1;
    if (b.id === winnerId) return 1;
    if (b.kills !== a.kills) return b.kills - a.kills;
    const aDeath = a.deathTick ?? Number.POSITIVE_INFINITY;
    const bDeath = b.deathTick ?? Number.POSITIVE_INFINITY;
    if (bDeath !== aDeath) return bDeath - aDeath;
    return a.id - b.id;
  });
  let previousKills: number | null = null;
  let previousDeath: number | null = null;
  let previousRank = 0;
  return ordered.map((player, index) => {
    let rank = index + 1;
    if (index > 0 && player.kills === previousKills && player.deathTick === previousDeath) {
      rank = previousRank;
    } else if (index > 0 && player.id === winnerId) {
      rank = 1;
    }
    previousKills = player.kills;
    previousDeath = player.deathTick;
    previousRank = rank;
    return {
      playerId: player.id,
      userId: player.userId,
      username: player.nickname,
      ratingBefore: player.rating,
      ratingAfter: player.rating,
      ratingDelta: 0,
      rank,
      kills: player.kills,
      deathTick: player.deathTick,
    };
  });
}

export function shouldCaptureReplaySnapshot(
  game: GameState | null,
  players: Iterable<ReplaySnapshotPlayer>,
): boolean {
  if (!game) return false;
  const playerList = [...players];
  for (const player of playerList) {
    if (!player.connected || player.eliminated) continue;
    const nextMove = player.pendingMoves[0];
    if (!nextMove) continue;
    const idx = nextMove.to.y * game.width + nextMove.to.x;
    if (
      game.terrain[idx] === TileType.Base &&
      game.owner[idx] !== 0 &&
      game.owner[idx] !== player.id
    ) {
      return true;
    }
  }
  const counts = new Map<number, number>();
  for (let idx = 0; idx < game.owner.length; idx += 1) {
    const ownerId = game.owner[idx]!;
    if (ownerId !== 0) counts.set(ownerId, (counts.get(ownerId) ?? 0) + 1);
  }
  return playerList.some(
    (player) => !player.eliminated && (counts.get(player.id) ?? 0) <= 1,
  );
}
