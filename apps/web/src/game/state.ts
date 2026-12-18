import type { GamePlayer, TileDiff } from '@generals/game-core';
import type { PlayerStanding } from '@generals/protocol';

export interface ClientGameState {
  roomId: string;
  tick: number;
  width: number;
  height: number;
  terrain: Uint8Array;
  owner: Uint32Array;
  army: Int32Array;
  visible: Uint8Array;
  players: GamePlayer[];
  /** Match-wide totals received from the room; never derived from fogged tiles. */
  standings: PlayerStanding[];
  /** True when the match started from a preset map (full-map first frame / fit). */
  preset: boolean;
}

export function createClientGame(
  roomId: string,
  players: GamePlayer[],
  width: number,
  height: number,
  tick = 0,
  preset = false,
): ClientGameState {
  const size = width * height;
  return {
    roomId,
    tick,
    width,
    height,
    terrain: new Uint8Array(size),
    owner: new Uint32Array(size),
    army: new Int32Array(size),
    visible: new Uint8Array(size),
    players,
    standings: [],
    preset,
  };
}

export function applyClientDiffs(game: ClientGameState, diffs: TileDiff[]): void {
  for (const diff of diffs) {
    if (diff.x < 0 || diff.y < 0 || diff.x >= game.width || diff.y >= game.height) continue;
    const idx = diff.y * game.width + diff.x;
    game.terrain[idx] = diff.terrain;
    game.owner[idx] = diff.owner;
    game.army[idx] = diff.army;
    game.visible[idx] = diff.visible;
  }
}
