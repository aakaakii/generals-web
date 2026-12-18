import { tileIndex } from './map.js';
import {
  TileType,
  type GameState,
  type SerializedView,
  type TileDiff,
  type ViewState,
} from './types.js';

const REVEAL_OFFSETS: ReadonlyArray<readonly [number, number]> = [
  [0, 0], [1, 0], [-1, 0], [0, 1], [0, -1],
  [1, 1], [1, -1], [-1, 1], [-1, -1],
];

/**
 * Build one player's fog view. `terrainMemory` is optional durable knowledge
 * owned by the match/server, not by a client snapshot. When supplied it is
 * updated in place for currently visible tiles and reused later after those
 * tiles leave sight. Never-observed tiles are Unknown rather than disguised
 * landmarks, so an explored mountain remains distinguishable from fog.
 */
export function computeView(
  state: GameState,
  playerId: number,
  terrainMemory?: Uint8Array,
  intelArmy?: Int32Array,
): ViewState {
  const { width, height } = state;
  const size = width * height;
  const terrain = new Uint8Array(size);
  const owner = new Uint32Array(size);
  const army = new Int32Array(size);
  const visible = new Uint8Array(size);
  const remembered = terrainMemory ?? new Uint8Array(size);

  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      const idx = tileIndex(x, y, width);
      if (state.owner[idx] !== playerId) continue;

      for (const [dx, dy] of REVEAL_OFFSETS) {
        const nx = x + dx;
        const ny = y + dy;
        if (nx < 0 || ny < 0 || nx >= width || ny >= height) continue;
        const nidx = tileIndex(nx, ny, width);
        visible[nidx] = 1;
        terrain[nidx] = state.terrain[nidx];
        owner[nidx] = state.owner[nidx];
        army[nidx] = state.army[nidx];
      }
    }
  }

  for (let idx = 0; idx < size; idx += 1) {
    if (visible[idx]) {
      terrain[idx] = state.terrain[idx];
      remembered[idx] = state.terrain[idx];
    } else if (remembered[idx] !== 0) {
      terrain[idx] = remembered[idx];
      // Preset-map intel may pin the static initial garrison of a City or
      // Neutral tile that is explored but not currently in sight (including
      // zero or negative garrisons). It never reveals an owner or a current
      // mobile army; ordinary matches pass no intelArmy.
      if (
        intelArmy &&
        (remembered[idx] === TileType.City || remembered[idx] === TileType.Neutral)
      ) {
        army[idx] = intelArmy[idx]!;
      }
    }
  }

  return { width, height, terrain, owner, army, visible };
}

/** Unfogged, full state copy for spectators (eliminated players and after game over). */
export function createFullView(state: GameState): ViewState {
  const size = state.width * state.height;
  return {
    width: state.width,
    height: state.height,
    terrain: Uint8Array.from(state.terrain),
    owner: Uint32Array.from(state.owner),
    army: Int32Array.from(state.army),
    visible: new Uint8Array(size).fill(1),
  };
}

export function diffViews(previous: ViewState, next: ViewState): TileDiff[] {
  const diffs: TileDiff[] = [];
  const size = next.width * next.height;
  for (let idx = 0; idx < size; idx += 1) {
    if (
      previous.terrain[idx] !== next.terrain[idx] ||
      previous.owner[idx] !== next.owner[idx] ||
      previous.army[idx] !== next.army[idx] ||
      previous.visible[idx] !== next.visible[idx]
    ) {
      const x = idx % next.width;
      const y = Math.floor(idx / next.width);
      diffs.push({
        x,
        y,
        terrain: next.terrain[idx],
        owner: next.owner[idx],
        army: next.army[idx],
        visible: next.visible[idx],
      });
    }
  }
  return diffs;
}

export function serializeView(view: ViewState): SerializedView {
  return {
    width: view.width,
    height: view.height,
    terrain: Array.from(view.terrain),
    owner: Array.from(view.owner),
    army: Array.from(view.army),
    visible: Array.from(view.visible),
  };
}

export function deserializeView(serialized: SerializedView): ViewState {
  return {
    width: serialized.width,
    height: serialized.height,
    terrain: Uint8Array.from(serialized.terrain),
    owner: Uint32Array.from(serialized.owner),
    army: Int32Array.from(serialized.army),
    visible: Uint8Array.from(serialized.visible),
  };
}

export function applyDiffs(view: ViewState, diffs: TileDiff[]): void {
  for (const diff of diffs) {
    if (diff.x < 0 || diff.y < 0 || diff.x >= view.width || diff.y >= view.height) continue;
    const idx = tileIndex(diff.x, diff.y, view.width);
    view.terrain[idx] = diff.terrain;
    view.owner[idx] = diff.owner;
    view.army[idx] = diff.army;
    view.visible[idx] = diff.visible;
  }
}

export function isVisible(view: ViewState, x: number, y: number): boolean {
  if (x < 0 || y < 0 || x >= view.width || y >= view.height) return false;
  return view.visible[tileIndex(x, y, view.width)] === 1;
}
