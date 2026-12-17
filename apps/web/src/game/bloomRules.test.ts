import { describe, expect, it } from 'vitest';
import { TileType } from '@generals/game-core';
import {
  isRivalTerritoryAt,
  isVisibleTerritory,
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

  it('treats a directly adjacent different owner as a silent contact', () => {
    const board = state();
    expect(isRivalTerritoryAt(board, 1, 2, 2)).toBe(true);
    expect(isRivalTerritoryAt(board, 2, 1, 2)).toBe(true);
    expect(isRivalTerritoryAt(board, 1, 1, 2)).toBe(false);
  });

  it('does not classify neutral city, mountain, unknown, hidden or off-map as a rival', () => {
    const board = state();
    board.owner[2 * 5 + 2] = 0;
    board.terrain[2 * 5 + 2] = TileType.Mountain;
    expect(isRivalTerritoryAt(board, 1, 2, 2)).toBe(false);
    board.terrain[2 * 5 + 2] = TileType.City;
    expect(isRivalTerritoryAt(board, 1, 2, 2)).toBe(false);
    board.owner[2 * 5 + 2] = 2;
    board.terrain[2 * 5 + 2] = TileType.Unknown;
    expect(isRivalTerritoryAt(board, 1, 2, 2)).toBe(false);
    board.terrain[2 * 5 + 2] = TileType.Empty;
    board.visible[2 * 5 + 2] = 0;
    expect(isRivalTerritoryAt(board, 1, 2, 2)).toBe(false);
    expect(isRivalTerritoryAt(board, 1, -1, 2)).toBe(false);
    expect(isRivalTerritoryAt(board, 0, 1, 2)).toBe(false);
  });
});
