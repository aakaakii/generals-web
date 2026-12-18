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
 * and outlines. Mountains and Neutral garrisons are never owned territory;
 * Ocean may be occupied by troops, but it stays water: it receives no
 * territory fill, contour or bloom (PixiBoard draws its own quiet ownership
 * keyline instead). Unknown/hidden/remembered cells are not disclosed through
 * light.
 */
/** Index-addressed form for hot loops that already know the tile is in bounds. */
export function isVisibleTerritoryIndex(state: BloomTerritoryState, idx: number): boolean {
  if (state.visible[idx] !== 1 || state.owner[idx] <= 0) return false;
  const terrain = state.terrain[idx];
  return terrain !== TileType.Unknown
    && terrain !== TileType.Mountain
    && terrain !== TileType.Ocean
    && terrain !== TileType.Neutral;
}

export function isVisibleTerritory(state: BloomTerritoryState, x: number, y: number): boolean {
  if (x < 0 || y < 0 || x >= state.width || y >= state.height) return false;
  return isVisibleTerritoryIndex(state, y * state.width + x);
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

/**
 * A side is left undrawn only while the neighbouring cell is still the same
 * owner's drawn territory. Every other neighbour – another owner's visible
 * land, neutral ground, a city, a mountain, ocean, fog (never seen or merely
 * remembered), or outside the map – is a real silhouette edge and receives
 * the smooth continuous contour. The caller guarantees (x, y) is a currently
 * drawn tile of `ownerId`.
 */
export function shouldOutlineOwnedSide(
  state: BloomTerritoryState,
  ownerId: number,
  x: number,
  y: number,
  dx: number,
  dy: number,
): boolean {
  const nx = x + dx;
  const ny = y + dy;
  if (!isVisibleTerritory(state, nx, ny)) return true;
  return state.owner[ny * state.width + nx] !== ownerId;
}

/**
 * Whether one side of a visible owned tile may emit radial bloom:
 * - outside the map: yes (the known abyss may catch the halo; it is not fog);
 * - toward fog: never, whether the neighbour is hidden now or only remembered
 *   terrain outside sight (visible !== 1) – the mask silences that side too;
 * - toward any visible territory: no – same-owner land is interior, and a
 *   different owner's land is a silent shared contact on both sides;
 * - otherwise (visible neutral land, city, base, mountain, ocean): yes, the
 *   halo rounds the land silhouette. Visible ocean is a valid receiving
 *   surface, so an adjacent territory's soft outer glow may fall onto water;
 *   ocean itself never emits and never joins a territory component. Fog,
 *   remembered terrain and Neutral garrisons remain masked off.
 */
export function isBloomOuterEdgeAt(
  state: BloomTerritoryState,
  ownerId: number,
  x: number,
  y: number,
  dx: number,
  dy: number,
): boolean {
  if (ownerId <= 0) return false;
  const nx = x + dx;
  const ny = y + dy;
  if (nx < 0 || ny < 0 || nx >= state.width || ny >= state.height) return true;
  const nIdx = ny * state.width + nx;
  if (state.visible[nIdx] !== 1 || state.terrain[nIdx] === TileType.Unknown) return false;
  if (isVisibleTerritory(state, nx, ny)) return false;
  return true;
}

/**
 * Whether a currently visible cell may receive an adjacent territory's bloom.
 * Visible ocean is deliberately allowed (the halo may soften onto water),
 * while Neutral garrisons, unknown cells, remembered/hidden terrain and cells
 * outside the map are never lit. This is the geometry-mask rule used by
 * `paintBloomMask`.
 */
export function canReceiveBloomAt(
  state: BloomTerritoryState,
  x: number,
  y: number,
): boolean {
  if (x < 0 || y < 0 || x >= state.width || y >= state.height) return false;
  const idx = y * state.width + x;
  if (state.visible[idx] !== 1) return false;
  const terrain = state.terrain[idx];
  return terrain !== TileType.Unknown && terrain !== TileType.Neutral;
}

/**
 * Whether the per-owner bloom pass must subtract this cell with
 * `destination-out`: all visible owned land (own or rival) plus visible
 * Neutral garrisons. Ocean is intentionally NOT subtracted so adjacent land
 * bloom can softly reach it; Ocean still never emits because it is not
 * territory.
 */
export function shouldSubtractBloomAt(
  state: BloomTerritoryState,
  x: number,
  y: number,
): boolean {
  if (x < 0 || y < 0 || x >= state.width || y >= state.height) return false;
  const idx = y * state.width + x;
  if (state.visible[idx] !== 1) return false;
  return isVisibleTerritory(state, x, y) || state.terrain[idx] === TileType.Neutral;
}