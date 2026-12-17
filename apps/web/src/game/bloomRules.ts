import { TileType } from '@generals/game-core';

export interface BloomTerritoryState {
  width: number;
  height: number;
  terrain: ArrayLike<number>;
  owner: ArrayLike<number>;
  visible: ArrayLike<number>;
}

/**
 * A currently visible, owned land tile – the same set used by territory fills
 * and outlines. Mountains are never owned territory; unknown/hidden cells are
 * not disclosed through light.
 */
export function isVisibleTerritory(state: BloomTerritoryState, x: number, y: number): boolean {
  if (x < 0 || y < 0 || x >= state.width || y >= state.height) return false;
  const idx = y * state.width + x;
  if (state.visible[idx] !== 1 || state.owner[idx] <= 0) return false;
  const terrain = state.terrain[idx];
  return terrain !== TileType.Unknown && terrain !== TileType.Mountain;
}

/**
 * At a contact between two different owners' visible land, both sides keep
 * their crisp contour but neither casts bloom across that shared edge. A
 * radial tail from a nearby corner is masked off other owners as well, so two
 * team colours can never paint over each other along the same boundary.
 */
export function isRivalTerritoryAt(
  state: BloomTerritoryState,
  ownerId: number,
  x: number,
  y: number,
): boolean {
  if (ownerId <= 0 || !isVisibleTerritory(state, x, y)) return false;
  return state.owner[y * state.width + x] !== ownerId;
}
