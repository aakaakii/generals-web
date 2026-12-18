import { TileType } from '@generals/game-core';

export interface TileIntelState {
  terrain: ArrayLike<number>;
  owner: ArrayLike<number>;
  army: ArrayLike<number>;
  visible: ArrayLike<number>;
}

export type TileNumberKind = 'none' | 'live' | 'intel';

/** Marks a remembered numeral as the opening neutral garrison, not current troops. */
export const INTEL_NUMBER_PREFIX = '初';

/**
 * Which army numeral one tile should carry. This mirrors the two drawing
 * branches in PixiBoard so the privacy rules can be tested without a canvas.
 *
 * - `live`: currently visible, non-ocean tile with army > 0. That is the
 *   existing numeral rule (owned land, neutral/owned cities and bases).
 * - `intel`: preset-map starting garrison of a neutral City that is explored
 *   but not currently in sight. core's computeView writes that value into
 *   army[] while owner stays 0 and visible stays 0. It is shown in a dim,
 *   obviously remembered style, never as a live army.
 * - `none`: everything else. In particular an out-of-sight cell that is not
 *   an unowned City, or whose army is 0, never gets a numeral. Ordinary random
 *   matches never populate memory armies, so their remembered cells stay
 *   numeral-free exactly as before.
 */
export function tileNumberKindAt(state: TileIntelState, idx: number): TileNumberKind {
  const terrain = state.terrain[idx];
  if (terrain === TileType.Unknown || terrain === TileType.Ocean) return 'none';
  if (state.army[idx] <= 0) return 'none';
  if (state.visible[idx] === 1) return 'live';
  return terrain === TileType.City && state.owner[idx] === 0 ? 'intel' : 'none';
}

/**
 * Caption for a tile numeral. Live armies stay bare (`777`, exactly as
 * before); remembered preset intel is prefixed (`初777`) so it can never be
 * read as the city's current garrison. Switching visibility therefore changes
 * the text as well as the style/alpha of the same pooled label.
 */
export function displayArmyNumber(compactArmy: string, kind: TileNumberKind): string {
  return kind === 'intel' ? `${INTEL_NUMBER_PREFIX}${compactArmy}` : compactArmy;
}
