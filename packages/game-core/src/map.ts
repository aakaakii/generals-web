import { createRng } from './random.js';
import {
  TileType,
  type GameConfig,
  type GamePlayer,
  type GameState,
  type Position,
} from './types.js';

export function tileIndex(x: number, y: number, width: number): number {
  return y * width + x;
}

export function inBounds(width: number, height: number, x: number, y: number): boolean {
  return x >= 0 && y >= 0 && x < width && y < height;
}

export function isAdjacent(from: Position, to: Position): boolean {
  return Math.abs(from.x - to.x) + Math.abs(from.y - to.y) === 1;
}

export function createMapState(
  config: GameConfig,
  players: GamePlayer[],
  seed: number,
): GameState {
  const width = config.width;
  const height = config.height;
  const size = width * height;
  const rng = createRng(seed);

  const terrain = new Uint8Array(size);
  const owner = new Uint32Array(size);
  const army = new Int32Array(size);

  const cityThreshold = config.mountainRatio + config.cityRatio;
  for (let i = 0; i < size; i += 1) {
    const roll = rng();
    if (roll < config.mountainRatio) {
      terrain[i] = TileType.Mountain;
    } else if (roll < cityThreshold) {
      terrain[i] = TileType.City;
      army[i] = 20 + Math.floor(rng() * 20);
    } else {
      terrain[i] = TileType.Empty;
    }
  }

  const placed = new Set<number>();
  for (const player of players) {
    let chosen = -1;
    for (let attempt = 0; attempt < 10000; attempt += 1) {
      const x = Math.floor(rng() * width);
      const y = Math.floor(rng() * height);
      const idx = tileIndex(x, y, width);
      if (terrain[idx] === TileType.Empty && !placed.has(idx)) {
        chosen = idx;
        break;
      }
    }
    if (chosen < 0) {
      for (let idx = 0; idx < size; idx += 1) {
        if (terrain[idx] === TileType.Empty && !placed.has(idx)) {
          chosen = idx;
          break;
        }
      }
    }
    if (chosen < 0) continue;
    placed.add(chosen);
    terrain[chosen] = TileType.Base;
    owner[chosen] = player.id;
    army[chosen] = config.startingArmy;
  }

  return {
    config,
    width,
    height,
    tick: 0,
    seed,
    terrain,
    owner,
    army,
    players: players.map((p) => ({ ...p })),
    winnerId: null,
    ended: false,
  };
}

export function getBasePosition(state: GameState, playerId: number): Position | null {
  for (let y = 0; y < state.height; y += 1) {
    for (let x = 0; x < state.width; x += 1) {
      const idx = tileIndex(x, y, state.width);
      if (state.terrain[idx] === TileType.Base && state.owner[idx] === playerId) {
        return { x, y };
      }
    }
  }
  return null;
}
