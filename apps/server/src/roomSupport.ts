import { WebSocket } from 'ws';
import {
  TileType,
  isVisible,
  type GameConfig,
  type GameEvent,
  type GameState,
  type ViewState,
} from '@generals/game-core';
import {
  encodeServerMessage,
  type PlayerIncome,
  type PlayerStanding,
  type RoomSummary,
  type ServerToClientMessage,
} from '@generals/protocol';

// If a browser stops draining a turn, keep at most this much queued before
// deferring newer ticks. The next delivered tick is diffed from the last
// delivered view, so the client still converges to the exact current state.
const TICK_BACKPRESSURE_BYTES = 512 * 1024;

export function sendEncoded(socket: WebSocket | null, encoded: string): boolean {
  if (!socket || socket.readyState !== WebSocket.OPEN) return false;
  try {
    socket.send(encoded);
    return true;
  } catch {
    return false;
  }
}

export function sendRaw(socket: WebSocket | null, message: ServerToClientMessage): boolean {
  if (!socket || socket.readyState !== WebSocket.OPEN) return false;
  return sendEncoded(socket, encodeServerMessage(message));
}

export function isBackpressured(socket: WebSocket | null): boolean {
  return Boolean(
    socket &&
    typeof socket.bufferedAmount === 'number' &&
    socket.bufferedAmount >= TICK_BACKPRESSURE_BYTES,
  );
}

export function sameStandings(
  previous: readonly PlayerStanding[] | undefined,
  next: readonly PlayerStanding[],
): boolean {
  if (!previous || previous.length !== next.length) return false;
  for (let i = 0; i < previous.length; i += 1) {
    const left = previous[i]!;
    const right = next[i]!;
    if (left.playerId !== right.playerId || left.army !== right.army || left.land !== right.land) {
      return false;
    }
  }
  return true;
}

export function sameIncome(
  previous: readonly PlayerIncome[] | undefined,
  next: readonly PlayerIncome[],
): boolean {
  if (!previous || previous.length !== next.length) return false;
  for (let i = 0; i < previous.length; i += 1) {
    const left = previous[i]!;
    const right = next[i]!;
    if (
      left.playerId !== right.playerId ||
      left.baseCityIncome !== right.baseCityIncome ||
      left.globalIncome !== right.globalIncome ||
      left.oceanDecay !== right.oceanDecay
    ) {
      return false;
    }
  }
  return true;
}

function globalIncomeTicksBetween(fromTick: number, toTick: number, everyTicks: number): number {
  if (!Number.isFinite(everyTicks) || everyTicks <= 0 || toTick <= fromTick) return 0;
  return Math.floor(toTick / everyTicks) - Math.floor(fromTick / everyTicks);
}

/** Apply the exact client-visible part of advanceTick's income phase. */
export function predictViewEconomy(
  view: ViewState,
  fromTick: number,
  toTick: number,
  config: GameConfig,
): ViewState {
  const span = toTick - fromTick;
  if (!Number.isFinite(span) || span <= 0) return view;
  const globalTicks = globalIncomeTicksBetween(fromTick, toTick, config.globalIncomeEveryTicks);
  const army = Int32Array.from(view.army);
  const size = Math.min(army.length, view.terrain.length, view.owner.length, view.visible.length);
  for (let idx = 0; idx < size; idx += 1) {
    if (view.visible[idx] !== 1 || view.owner[idx] === 0) continue;
    const terrain = view.terrain[idx];
    if (terrain === TileType.Ocean) continue;
    if (terrain === TileType.Neutral) continue;
    let delta = globalTicks;
    if (terrain === TileType.Base) delta += config.baseIncome * span;
    else if (terrain === TileType.City) delta += config.cityIncome * span;
    if (delta !== 0) army[idx] += delta;
  }
  return { ...view, army };
}

export function predictStandings(
  standings: readonly PlayerStanding[] | undefined,
  income: readonly PlayerIncome[] | undefined,
  fromTick: number,
  toTick: number,
  config: GameConfig,
): PlayerStanding[] | undefined {
  if (!standings) return undefined;
  const span = toTick - fromTick;
  if (!Number.isFinite(span) || span <= 0 || !income || income.length === 0) {
    return standings as PlayerStanding[];
  }
  const globalTicks = globalIncomeTicksBetween(fromTick, toTick, config.globalIncomeEveryTicks);
  const byPlayer = new Map<number, PlayerIncome>();
  for (const entry of income) byPlayer.set(entry.playerId, entry);
  return standings.map((standing) => {
    const entry = byPlayer.get(standing.playerId);
    if (!entry) return standing;
    const delta =
      (entry.baseCityIncome - entry.oceanDecay) * span + entry.globalIncome * globalTicks;
    return delta === 0 ? standing : { ...standing, army: standing.army + delta };
  });
}

export function sameRoomSummary(previous: RoomSummary | null, next: RoomSummary): boolean {
  if (!previous) return false;
  if (
    previous.id !== next.id ||
    previous.phase !== next.phase ||
    previous.rated !== next.rated ||
    previous.createdAt !== next.createdAt ||
    previous.startedAt !== next.startedAt ||
    previous.playerCount !== next.playerCount ||
    previous.maxPlayers !== next.maxPlayers ||
    previous.hostName !== next.hostName ||
    previous.mapName !== next.mapName ||
    previous.players.length !== next.players.length
  ) {
    return false;
  }
  for (let i = 0; i < previous.players.length; i += 1) {
    const a = previous.players[i]!;
    const b = next.players[i]!;
    if (
      a.id !== b.id ||
      a.userId !== b.userId ||
      a.username !== b.username ||
      a.rating !== b.rating ||
      a.color !== b.color ||
      a.isHost !== b.isHost
    ) {
      return false;
    }
  }
  return true;
}

export function eventVisibleToPlayer(
  event: GameEvent,
  previous: ViewState,
  next: ViewState,
  viewerId?: number,
): boolean {
  switch (event.type) {
    case 'moveResolved':
      return (
        isVisible(previous, event.from.x, event.from.y) &&
        isVisible(previous, event.to.x, event.to.y) &&
        isVisible(next, event.from.x, event.from.y) &&
        isVisible(next, event.to.x, event.to.y)
      );
    case 'tileCaptured':
    case 'cityCaptured':
    case 'baseCaptured':
      return isVisible(next, event.x, event.y);
    case 'kingDiscovered':
      // Private to the two sides: never leak a capital sighting to other
      // players or to spectators (whose viewerId is intentionally omitted).
      return viewerId === event.observerId || viewerId === event.ownerId;
    default:
      return true;
  }
}

/**
 * Return the exact event shape a seat may receive, or null when it is hidden.
 * Discovery events carry two different payloads: the observer gets the whole
 * source fact (including its pinned tile), while the owner gets only a redacted
 * warning with no scout identity, position, or army. Other players and
 * spectators get nothing.
 */
export function eventForPlayer(
  event: GameEvent,
  previous: ViewState,
  next: ViewState,
  viewerId: number,
): GameEvent | null {
  if (event.type === 'kingDiscovered') {
    if (viewerId === event.observerId) return event;
    if (viewerId === event.ownerId) {
      return {
        ...event,
        observerId: null,
        triggerTile: null,
        armyBefore: 0,
        armyAfter: 0,
      };
    }
    return null;
  }
  return eventVisibleToPlayer(event, previous, next, viewerId) ? event : null;
}

export function cloneGameState(state: GameState): GameState {
  return {
    config: { ...state.config },
    width: state.width,
    height: state.height,
    tick: state.tick,
    seed: state.seed,
    terrain: Uint8Array.from(state.terrain),
    owner: Uint32Array.from(state.owner),
    army: Int32Array.from(state.army),
    players: state.players.map((player) => ({ ...player })),
    winnerId: state.winnerId,
    ended: state.ended,
    presetIntel: null,
  };
}
