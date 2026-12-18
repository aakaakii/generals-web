import { describe, expect, it } from 'vitest';
import { TileType } from '@generals/game-core';
import {
  canReceiveBloomAt,
  isBloomOuterEdgeAt,
  isRivalTerritoryAt,
  isVisibleTerritory,
  shouldOutlineOwnedSide,
  shouldSubtractBloomAt,
  type BloomTerritoryState,
} from './bloomRules.js';

function state(): Omit<BloomTerritoryState, 'terrain' | 'owner' | 'visible'> & {
  terrain: Uint8Array;
  owner: Uint32Array;
  visible: Uint8Array;
} {
  const width = 5;
  const height = 5;
  const terrain = new Uint8Array(width * height).fill(TileType.Empty);
  const owner = new Uint32Array(width * height);
  const visible = new Uint8Array(width * height).fill(1);
  for (let x = 0; x < width; x += 1) {
    owner[2 * width + x] = x < 2 ? 1 : 2;
  }
  return { width, height, terrain, owner, visible };
}

describe('bloom conflict rules', () => {
  it('recognises visible owned land as territory, including a city', () => {
    const board = state();
    board.terrain[2 * 5 + 1] = TileType.City;
    expect(isVisibleTerritory(board, 1, 2)).toBe(true);
    expect(isVisibleTerritory(board, 0, 0)).toBe(false);
  });

  it('never treats ocean, mountain, unknown, remembered or hidden land as territory', () => {
    const board = state();
    // Owned-looking entries must still be refused for non-land terrain.
    board.terrain[2 * 5 + 1] = TileType.Ocean;
    expect(isVisibleTerritory(board, 1, 2)).toBe(false);
    board.terrain[2 * 5 + 1] = TileType.Mountain;
    expect(isVisibleTerritory(board, 1, 2)).toBe(false);
    // Neutral garrisons are never territory either (owner stays 0).
    board.terrain[2 * 5 + 1] = TileType.Neutral;
    expect(isVisibleTerritory(board, 1, 2)).toBe(false);
    board.terrain[2 * 5 + 1] = TileType.Unknown;
    expect(isVisibleTerritory(board, 1, 2)).toBe(false);
    board.terrain[2 * 5 + 1] = TileType.Empty;
    board.visible[2 * 5 + 1] = 0;
    expect(isVisibleTerritory(board, 1, 2)).toBe(false);
    expect(isVisibleTerritory(board, -1, 2)).toBe(false);
    expect(isVisibleTerritory(board, 1, 5)).toBe(false);
    board.visible[2 * 5 + 1] = 1;
    board.owner[2 * 5 + 1] = 0;
    expect(isVisibleTerritory(board, 1, 2)).toBe(false);
  });

  it('treats a directly adjacent different owner as a silent contact', () => {
    const board = state();
    expect(isRivalTerritoryAt(board, 1, 2, 2)).toBe(true);
    expect(isRivalTerritoryAt(board, 2, 1, 2)).toBe(true);
    expect(isRivalTerritoryAt(board, 1, 1, 2)).toBe(false);
  });

  it('does not classify neutral city, mountain, ocean, unknown, hidden or off-map as a rival', () => {
    const board = state();
    board.owner[2 * 5 + 2] = 0;
    board.terrain[2 * 5 + 2] = TileType.Mountain;
    expect(isRivalTerritoryAt(board, 1, 2, 2)).toBe(false);
    board.terrain[2 * 5 + 2] = TileType.City;
    expect(isRivalTerritoryAt(board, 1, 2, 2)).toBe(false);
    board.owner[2 * 5 + 2] = 2;
    board.terrain[2 * 5 + 2] = TileType.Ocean;
    expect(isRivalTerritoryAt(board, 1, 2, 2)).toBe(false);
    board.terrain[2 * 5 + 2] = TileType.Neutral;
    expect(isRivalTerritoryAt(board, 1, 2, 2)).toBe(false);
    board.terrain[2 * 5 + 2] = TileType.Unknown;
    expect(isRivalTerritoryAt(board, 1, 2, 2)).toBe(false);
    board.terrain[2 * 5 + 2] = TileType.Empty;
    board.visible[2 * 5 + 2] = 0;
    expect(isRivalTerritoryAt(board, 1, 2, 2)).toBe(false);
    expect(isRivalTerritoryAt(board, 1, -1, 2)).toBe(false);
    expect(isRivalTerritoryAt(board, 0, 1, 2)).toBe(false);
  });
});

describe('territory outline rule', () => {
  it('leaves a side undrawn only toward the same owner’s drawn land', () => {
    const board = state();
    // (1,2) belongs to owner 1; (0,2) is its same-owner neighbour, (2,2) is rival.
    expect(shouldOutlineOwnedSide(board, 1, 1, 2, -1, 0)).toBe(false);
    expect(shouldOutlineOwnedSide(board, 1, 1, 2, 1, 0)).toBe(true);
    // (2,2) belongs to owner 2 and touches the rival on its left; its right
    // neighbour (3,2) is the same owner's land again.
    expect(shouldOutlineOwnedSide(board, 2, 2, 2, -1, 0)).toBe(true);
    expect(shouldOutlineOwnedSide(board, 2, 3, 2, -1, 0)).toBe(false);
    expect(shouldOutlineOwnedSide(board, 2, 3, 2, 1, 0)).toBe(false);
    // Owner 2's rightmost cell meets the map edge: outline it.
    expect(shouldOutlineOwnedSide(board, 2, 4, 2, 1, 0)).toBe(true);
  });

  it('outlines toward every visible non-owned terrain, including ocean, city, mountain and neutral', () => {
    const board = state();
    const at = 2 * 5 + 2; // right neighbour of owner 1's rightmost cell
    for (const terrain of [
      TileType.Empty,
      TileType.City,
      TileType.Base,
      TileType.Mountain,
      TileType.Ocean,
      TileType.Neutral,
    ]) {
      board.owner[at] = 0;
      board.terrain[at] = terrain;
      board.visible[at] = 1;
      expect(shouldOutlineOwnedSide(board, 1, 1, 2, 1, 0)).toBe(true);
    }
    // Visible neutral city: still a real gap in ownership, never interior.
    board.terrain[at] = TileType.City;
    expect(shouldOutlineOwnedSide(board, 1, 1, 2, 1, 0)).toBe(true);
  });

  it('outlines toward fog, remembered terrain and the map edge instead of omitting the side', () => {
    const board = state();
    expect(shouldOutlineOwnedSide(board, 1, 0, 2, -1, 0)).toBe(true); // outside the map
    expect(shouldOutlineOwnedSide(board, 1, 0, 2, 0, -1)).toBe(true); // visible neutral above
    const fogIndex = 2 * 5 + 2; // rival cell made hidden
    board.visible[fogIndex] = 0;
    board.owner[fogIndex] = 0; // memory has no owner
    expect(shouldOutlineOwnedSide(board, 1, 1, 2, 1, 0)).toBe(true);
    // Even if a hidden cell still carried an owner in an arbitrary snapshot,
    // it is not DRAWN land, so its neighbour still outlines the observed edge.
    board.owner[fogIndex] = 2;
    expect(shouldOutlineOwnedSide(board, 1, 1, 2, 1, 0)).toBe(true);
    board.visible[fogIndex] = 1;
    board.terrain[fogIndex] = TileType.Unknown;
    expect(shouldOutlineOwnedSide(board, 1, 1, 2, 1, 0)).toBe(true);
  });
});

describe('bloom emission rule', () => {
  it('emits outward from land edges and never between same-owner land', () => {
    const board = state();
    // (0,2) → (1,2) is same-owner interior; upward (0,1) is neutral.
    expect(isBloomOuterEdgeAt(board, 1, 0, 2, 1, 0)).toBe(false);
    expect(isBloomOuterEdgeAt(board, 1, 0, 2, 0, -1)).toBe(true);
    expect(isBloomOuterEdgeAt(board, 1, 0, 2, -1, 0)).toBe(true);
    expect(isBloomOuterEdgeAt(board, 1, 0, 2, 0, 1)).toBe(true);
  });

  it('is silent in both directions along a true visible rival contact', () => {
    const board = state();
    expect(isBloomOuterEdgeAt(board, 1, 1, 2, 1, 0)).toBe(false);
    expect(isBloomOuterEdgeAt(board, 2, 2, 2, -1, 0)).toBe(false);
  });

  it('is silent toward fog, remembered terrain and unknown cells', () => {
    const board = state();
    // (1,1) above is neutral land; give owner 1 land at (1,1) so (1,2) owns it.
    const right = 2 * 5 + 2;
    board.visible[right] = 0; // explored but currently out of sight
    board.owner[right] = 0;
    expect(isBloomOuterEdgeAt(board, 1, 1, 2, 1, 0)).toBe(false);
    board.visible[right] = 1;
    board.terrain[right] = TileType.Unknown;
    expect(isBloomOuterEdgeAt(board, 1, 1, 2, 1, 0)).toBe(false);
    board.terrain[right] = TileType.Empty;
    board.visible[right] = 0;
    expect(isBloomOuterEdgeAt(board, 1, 1, 2, 1, 0)).toBe(false);
  });

  it('emits toward visible neutral ground, cities, mountains and ocean', () => {
    const board = state();
    const right = 2 * 5 + 2;
    board.owner[right] = 0;
    for (const terrain of [
      TileType.Empty,
      TileType.City,
      TileType.Base,
      TileType.Mountain,
      TileType.Ocean,
    ]) {
      board.terrain[right] = terrain;
      board.visible[right] = 1;
      expect(isBloomOuterEdgeAt(board, 1, 1, 2, 1, 0)).toBe(true);
    }
  });

  it('treats outside the map as known space and an invalid owner as no emission', () => {
    const board = state();
    expect(isBloomOuterEdgeAt(board, 1, 0, 2, -1, 0)).toBe(true);
    expect(isBloomOuterEdgeAt(board, 1, 4, 2, 1, 0)).toBe(true);
    expect(isBloomOuterEdgeAt(board, 1, 0, 2, 0, -1)).toBe(true);
    expect(isBloomOuterEdgeAt(board, 1, 0, 2, 0, 1)).toBe(true);
    expect(isBloomOuterEdgeAt(board, 0, 0, 2, 0, -1)).toBe(false);
  });
});

describe('visible ocean receives adjacent bloom without emitting', () => {
  it('allows a visible ocean cell to receive bloom, but never fog, memory, unknown or Neutral', () => {
    const board = state();
    const idx = 2 * 5 + 2;
    board.owner[idx] = 0;
    board.terrain[idx] = TileType.Ocean;
    board.visible[idx] = 1;
    expect(canReceiveBloomAt(board, 2, 2)).toBe(true);

    // Remembered/hidden ocean, unknown fog and Neutral garrisons stay masked.
    board.visible[idx] = 0;
    expect(canReceiveBloomAt(board, 2, 2)).toBe(false);
    board.visible[idx] = 1;
    board.terrain[idx] = TileType.Unknown;
    expect(canReceiveBloomAt(board, 2, 2)).toBe(false);
    board.terrain[idx] = TileType.Neutral;
    expect(canReceiveBloomAt(board, 2, 2)).toBe(false);
    expect(canReceiveBloomAt(board, -1, 2)).toBe(false);
    expect(canReceiveBloomAt(board, 2, 5)).toBe(false);
  });

  it('subtracts visible territory and Neutral from a radial pass, but not ocean', () => {
    const board = state();
    const idx = 2 * 5 + 2;
    // Visible owned land and rival land are both subtracted.
    expect(shouldSubtractBloomAt(board, 2, 2)).toBe(true);
    expect(shouldSubtractBloomAt(board, 1, 2)).toBe(true);

    // Visible ocean is left in place so the halo can fall onto the water.
    board.owner[idx] = 0;
    board.terrain[idx] = TileType.Ocean;
    expect(shouldSubtractBloomAt(board, 2, 2)).toBe(false);

    // Neutral garrisons are still cut out; fog and remembered cells never draw.
    board.terrain[idx] = TileType.Neutral;
    expect(shouldSubtractBloomAt(board, 2, 2)).toBe(true);
    board.terrain[idx] = TileType.Empty;
    board.visible[idx] = 0;
    expect(shouldSubtractBloomAt(board, 2, 2)).toBe(false);
    expect(shouldSubtractBloomAt(board, -1, 0)).toBe(false);
  });

  it('keeps ocean out of territory/emission sets so water itself never glows', () => {
    const board = state();
    const idx = 2 * 5 + 2;
    board.owner[idx] = 1;
    board.terrain[idx] = TileType.Ocean;
    expect(isVisibleTerritory(board, 2, 2)).toBe(false);
    expect(isBloomOuterEdgeAt(board, 1, 2, 2, 1, 0)).toBe(false);
  });
});