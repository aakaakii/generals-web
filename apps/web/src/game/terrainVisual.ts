import { TileType } from '@generals/game-core';

export interface TerrainVisualState {
  width: number;
  height: number;
  terrain: ArrayLike<number>;
  owner: ArrayLike<number>;
  visible: ArrayLike<number>;
}

/**
 * Visual-only enclosure rule: an isolated mountain whose four orthogonal
 * neighbours are territory of ONE owner takes that owner's flat colour.
 * Only a mountain can be recoloured; neutral/owned plain land and cities never
 * trigger it. Ownership, income and terrain stay untouched by the game rules.
 */
export function enclosingMountainOwner(state: TerrainVisualState, x: number, y: number): number {
  if (x < 0 || y < 0 || x >= state.width || y >= state.height) return 0;
  const idx = y * state.width + x;
  if (state.visible[idx] !== 1 || state.terrain[idx] !== TileType.Mountain) return 0;
  let surrounding = 0;
  const neighbours = [
    [x, y - 1], [x + 1, y], [x, y + 1], [x - 1, y],
  ] as const;
  for (const [nx, ny] of neighbours) {
    if (nx < 0 || ny < 0 || nx >= state.width || ny >= state.height) return 0;
    const nidx = ny * state.width + nx;
    if (state.visible[nidx] !== 1) return 0;
    const terrain = state.terrain[nidx];
    if (terrain === TileType.Unknown || terrain === TileType.Mountain) return 0;
    const ownerId = state.owner[nidx];
    if (ownerId <= 0) return 0;
    if (surrounding === 0) surrounding = ownerId;
    else if (surrounding !== ownerId) return 0;
  }
  return surrounding;
}
