import { TileType } from '@generals/game-core';

export interface TileIntelState {
  terrain: ArrayLike<number>;
  owner: ArrayLike<number>;
  army: ArrayLike<number>;
  visible: ArrayLike<number>;
}

export type TileNumberKind = 'none' | 'live' | 'intel';

/**
 * Remembered opening garrisons use the same bare numeral text as live armies.
 * Kept empty so both display paths share one numeric caption format.
 */
export const INTEL_NUMBER_PREFIX = '';

/**
 * Which army numeral one tile should carry. This mirrors the drawing branches
 * in PixiBoard so the privacy / signed-number rules can be tested without a
 * canvas.
 *
 * - `live`: currently visible tile carrying an army. That includes owned
 *   land, City/Base garrisons and Neutral garrisons (all may be negative).
 *   A Neutral always shows its current garrison, including `0` (a tied or
 *   empty guard is still a real value). An Ocean tile shows a number only
 *   while a player actually occupies it (`owner > 0 && army > 0`); unowned
 *   water never shows a number.
 * - `intel`: preset-map opening garrison of a City or Neutral tile that is
 *   explored but not currently in sight. core's computeView writes that value
 *   into army[] while owner stays 0 and visible stays 0, including zero and
 *   negative values. A Neutral always carries its initial intel (`0` /
 *   `-5`); a City needs a nonzero value because ordinary matches leave
 *   hidden cities at 0. It is shown in a dim, obviously remembered style,
 *   never as a live army or an owner.
 * - `none`: everything else. Zero-army cells, remembered ordinary land /
 *   Mountain / Base / Ocean and unknown fog never get a numeral. Ordinary
 *   random matches never populate memory armies, so their remembered cells
 *   stay numeral-free.
 */
export function tileNumberKindAt(state: TileIntelState, idx: number): TileNumberKind {
  const terrain = state.terrain[idx];
  if (terrain === TileType.Unknown) return 'none';
  const army = state.army[idx];

  if (state.visible[idx] === 1) {
    if (terrain === TileType.Ocean) {
      // Occupied water is the only Ocean that carries a live numeral. An
      // unowned Ocean (owner 0) stays plain water even if army data lingers.
      return state.owner[idx] > 0 && army > 0 ? 'live' : 'none';
    }
    // A Neutral's whole identity is its garrison; 0 and negatives are real.
    if (terrain === TileType.Neutral) return 'live';
    return army !== 0 ? 'live' : 'none';
  }

  if (state.owner[idx] !== 0) return 'none';
  // Random maps never generate Neutral, so a remembered Neutral always has
  // preset intel (whose initial value may legitimately be 0 or negative).
  if (terrain === TileType.Neutral) return 'intel';
  return terrain === TileType.City && army !== 0 ? 'intel' : 'none';
}

/**
 * Caption for a tile numeral. Live armies and remembered preset intel are both
 * bare (`777`, `-5`, `0`); remembered intel is distinguished by its dim style,
 * not by text. Switching visibility changes style/alpha without changing the
 * pooled label's numeric text.
 */
export function displayArmyNumber(compactArmy: string, kind: TileNumberKind): string {
  return kind === 'intel' ? `${INTEL_NUMBER_PREFIX}${compactArmy}` : compactArmy;
}
