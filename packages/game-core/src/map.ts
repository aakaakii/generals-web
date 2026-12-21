import { createRng, type Rng } from './random.js';
import {
  BASE_COLOR_COUNT,
  TileType,
  type GameConfig,
  type GamePlayer,
  type GameState,
  type MapBlueprint,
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

/**
 * Static terrain that a move may never enter. Only Mountain blocks movement:
 * Ocean (this project's own extension; official Generals has no ocean tile)
 * and Neutral garrisons can both be entered, attacked and traversed. Client
 * planning uses this same helper so known blockers agree.
 */
export function isImpassableTerrain(terrain: number): boolean {
  return terrain === TileType.Mountain;
}

/** Thrown when a preset map cannot seat a capital for every player. */
export class MapTooSmallError extends Error {
  constructor(message = '地图可站立格不足，无法为所有玩家放置王城') {
    super(message);
    this.name = 'MapTooSmallError';
  }
}

function shuffleInPlace<T>(items: T[], rng: Rng): void {
  for (let i = items.length - 1; i > 0; i -= 1) {
    const j = Math.floor(rng() * (i + 1));
    const swap = items[i]!;
    items[i] = items[j]!;
    items[j] = swap;
  }
}

function createPresetMapState(
  config: GameConfig,
  players: GamePlayer[],
  seed: number,
  blueprint: MapBlueprint,
  rng: Rng,
): GameState {
  const { width, height } = blueprint;
  if (
    !Number.isInteger(width) ||
    !Number.isInteger(height) ||
    width <= 0 ||
    height <= 0 ||
    width > 1024 ||
    height > 1024
  ) {
    throw new Error('地图蓝图宽高无效：必须是 1 到 1024 之间的整数');
  }
  const size = width * height;
  if (blueprint.terrain.length !== size) {
    throw new Error('地图蓝图地形长度与宽高不符');
  }
  if (blueprint.cityArmies && blueprint.cityArmies.length !== size) {
    throw new Error('地图蓝图城初始兵力长度与宽高不符');
  }

  if (blueprint.baseColors && blueprint.baseColors.length !== size) {
    throw new Error('地图蓝图出生点颜色长度与宽高不符');
  }

  const terrain = new Uint8Array(size);
  const owner = new Uint32Array(size);
  const army = new Int32Array(size);
  const cityArmy = new Int32Array(size);
  const bases: number[] = [];

  for (let idx = 0; idx < size; idx += 1) {
    const tile = blueprint.terrain[idx]!;
    terrain[idx] = tile;
    if (blueprint.baseColors) {
      const color = blueprint.baseColors[idx]!;
      if (!Number.isInteger(color) || color < 0 || color > BASE_COLOR_COUNT) {
        throw new Error(`地图蓝图包含无效出生点颜色：${color}`);
      }
    }
    if (tile === TileType.Base) {
      bases.push(idx);
    } else if (tile === TileType.City) {
      const custom = blueprint.cityArmies?.[idx] ?? 0;
      if (!Number.isInteger(custom) || custom < -9999 || custom > 9999) {
        throw new Error('城初始兵力必须是 -9999 到 9999 之间的整数（0 表示按默认规则生成）');
      }
      // Only zero means "use the default roll": an explicit negative garrison
      // (allowed by the editor contract) is placed verbatim.
      const starting = custom !== 0 ? custom : 20 + Math.floor(rng() * 20);
      army[idx] = starting;
      cityArmy[idx] = starting;
    } else if (tile === TileType.Neutral) {
      // A Neutral tile's value is its garrison, not a city default: zero and
      // negative values are real starting armies.
      const custom = blueprint.cityArmies?.[idx] ?? 0;
      if (!Number.isInteger(custom) || custom < -9999 || custom > 9999) {
        throw new Error('中立兵力必须是 -9999 到 9999 之间的整数');
      }
      army[idx] = custom;
      cityArmy[idx] = custom;
    } else if (
      tile !== TileType.Empty &&
      tile !== TileType.Mountain &&
      tile !== TileType.Ocean
    ) {
      throw new Error(`地图蓝图包含无效地形值：${tile}`);
    }
  }

  // Static intel every player already "explored": the real blueprint terrain
  // with every throne candidate (picked or not) shown as ordinary land.
  const intelTerrain = Uint8Array.from(terrain);
  for (const idx of bases) intelTerrain[idx] = TileType.Empty;

  // Priority: one random representative from every colored group first, then
  // ungrouped/default candidates, then original Empty land only if both tiers
  // are exhausted. Colored groups remain mutually exclusive (at most one seat);
  // if there are more groups than players, shuffle the representatives and
  // take the first N groups instead of favoring a color number.
  const ungrouped: number[] = [];
  const groups = new Map<number, number[]>();
  for (const idx of bases) {
    const color = blueprint.baseColors?.[idx] ?? 0;
    if (color === 0) {
      ungrouped.push(idx);
    } else {
      const group = groups.get(color);
      if (group) group.push(idx);
      else groups.set(color, [idx]);
    }
  }
  const coloredRepresentatives: number[] = [];
  for (const group of groups.values()) {
    shuffleInPlace(group, rng);
    coloredRepresentatives.push(group[0]!);
  }
  shuffleInPlace(coloredRepresentatives, rng);
  const selected = coloredRepresentatives.slice(0, players.length);
  const defaultSlots = players.length - selected.length;
  if (defaultSlots > 0) {
    shuffleInPlace(ungrouped, rng);
    selected.push(...ungrouped.slice(0, defaultSlots));
  }

  // Collect fallback land BEFORE turning unused candidates into Empty. Otherwise
  // a removed same-color candidate would immediately be picked again as an
  // "ordinary empty tile" and violate the mutual-exclusion rule.
  const fallbackEmpties: number[] = [];
  const needed = players.length - selected.length;
  if (needed > 0) {
    for (let idx = 0; idx < size; idx += 1) {
      if (terrain[idx] === TileType.Empty) fallbackEmpties.push(idx);
    }
  }
  const selectedSet = new Set(selected);
  // Extra candidates are removed from the board, including unselected members
  // of a color group whose representative was not seated.
  for (const idx of bases) {
    if (!selectedSet.has(idx)) terrain[idx] = TileType.Empty;
  }

  if (needed > 0) {
    if (fallbackEmpties.length < needed) {
      throw new MapTooSmallError(
        `地图可站立格不足：需要 ${players.length} 个王城，但只有 ${selected.length} 个可用候选（同色王城最多同时选 1 个：${coloredRepresentatives.length} 组特殊色 + ${ungrouped.length} 个默认候选）+ ${fallbackEmpties.length} 个空地`,
      );
    }
    shuffleInPlace(fallbackEmpties, rng);
    selected.push(...fallbackEmpties.slice(0, needed));
  }

  // Priority decides WHICH bases are in play, not which seat receives which
  // base: shuffle the chosen set so early player ids do not always inherit
  // the special-color starts (or any tier-order advantage).
  shuffleInPlace(selected, rng);
  for (let i = 0; i < selected.length; i += 1) {
    const idx = selected[i]!;
    terrain[idx] = TileType.Base;
    owner[idx] = players[i]!.id;
    army[idx] = config.startingArmy;
  }

  return {
    config: { ...config, width, height },
    width,
    height,
    tick: 0,
    seed,
    terrain,
    owner,
    army,
    players: players.map((player) => ({ ...player })),
    winnerId: null,
    ended: false,
    presetIntel: { terrain: intelTerrain, cityArmy },
  };
}

export function createMapState(
  config: GameConfig,
  players: GamePlayer[],
  seed: number,
  blueprint?: MapBlueprint | null,
): GameState {
  const rng = createRng(seed);
  if (blueprint) return createPresetMapState(config, players, seed, blueprint, rng);

  const width = config.width;
  const height = config.height;
  const size = width * height;

  const terrain = new Uint8Array(size);
  const owner = new Uint32Array(size);
  const army = new Int32Array(size);

  // `oceanRatio` is optional and defaults to 0, so the random map stream is
  // byte-for-byte unchanged for ordinary matches. Ocean is our own extension.
  const mountainThreshold = config.mountainRatio;
  const cityThreshold = mountainThreshold + config.cityRatio;
  const oceanThreshold = cityThreshold + (config.oceanRatio ?? 0);
  for (let i = 0; i < size; i += 1) {
    const roll = rng();
    if (roll < mountainThreshold) {
      terrain[i] = TileType.Mountain;
    } else if (roll < cityThreshold) {
      terrain[i] = TileType.City;
      army[i] = 20 + Math.floor(rng() * 20);
    } else if (roll < oceanThreshold) {
      terrain[i] = TileType.Ocean;
    } else {
      terrain[i] = TileType.Empty;
    }
  }

  let emptySlots = 0;
  for (let i = 0; i < size; i += 1) {
    if (terrain[i] === TileType.Empty) emptySlots += 1;
  }
  // Never return a half-seated match: every player handed to createGame must
  // receive a throne. Previously a failed placement was silently skipped and
  // the player started with no land but still counted as active.
  if (emptySlots < players.length) {
    throw new MapTooSmallError(
      `地图空位不足：需要 ${players.length} 个王城，只有 ${emptySlots} 个可用空位`,
    );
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
    if (chosen < 0) {
      throw new MapTooSmallError(
        `地图空位不足：需要 ${players.length} 个王城，只有 ${emptySlots} 个可用空位`,
      );
    }
    placed.add(chosen);
    terrain[chosen] = TileType.Base;
    owner[chosen] = player.id;
    army[chosen] = config.startingArmy;
  }

  return {
    config: { ...config, width, height },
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
    presetIntel: null,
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
