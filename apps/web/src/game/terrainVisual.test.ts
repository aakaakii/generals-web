import { describe, expect, it } from 'vitest';
import { TileType } from '@generals/game-core';
import { enclosingMountainOwner } from './terrainVisual.js';

function board(centre: number, around: Array<[number, number, number, number]>): {
  width: number; height: number; terrain: Uint8Array; owner: Uint32Array; visible: Uint8Array;
} {
  const width = 5;
  const height = 5;
  const terrain = new Uint8Array(width * height).fill(TileType.Empty);
  const owner = new Uint32Array(width * height);
  const visible = new Uint8Array(width * height).fill(1);
  terrain[2 * width + 2] = centre;
  for (const [x, y, type, who] of around) {
    terrain[y * width + x] = type;
    owner[y * width + x] = who;
  }
  return { width, height, terrain, owner, visible };
}

describe('enclosing mountain visual recolour', () => {
  const ring = (who: number, terrain = TileType.Empty): Array<[number, number, number, number]> => [
    [2, 1, terrain, who], [3, 2, terrain, who], [2, 3, terrain, who], [1, 2, terrain, who],
  ];

  it('takes the one owner colour when all four orthogonal neighbours are that territory', () => {
    expect(enclosingMountainOwner(board(TileType.Mountain, ring(7)), 2, 2)).toBe(7);
  });

  it('accepts an owned city as the same coloured surrounding land', () => {
    const around = ring(3);
    around[0] = [2, 1, TileType.City, 3];
    expect(enclosingMountainOwner(board(TileType.Mountain, around), 2, 2)).toBe(3);
  });

  it('does not recolour plain land or a city instead of a mountain', () => {
    expect(enclosingMountainOwner(board(TileType.Empty, ring(2)), 2, 2)).toBe(0);
    expect(enclosingMountainOwner(board(TileType.City, ring(2)), 2, 2)).toBe(0);
  });

  it('does not count neutral plain/city/unknown/mountain or mixed owners as a same-colour wall', () => {
    for (const type of [TileType.Empty, TileType.City, TileType.Unknown, TileType.Mountain]) {
      const around = ring(4);
      around[2] = [2, 3, type, 0];
      expect(enclosingMountainOwner(board(TileType.Mountain, around), 2, 2)).toBe(0);
    }
    const mixed = ring(4);
    mixed[1] = [3, 2, TileType.City, 5];
    expect(enclosingMountainOwner(board(TileType.Mountain, mixed), 2, 2)).toBe(0);
  });

  it('requires a currently visible mountain and visible neighbours', () => {
    const hiddenCentre = board(TileType.Mountain, ring(1));
    hiddenCentre.visible[2 * 5 + 2] = 0;
    expect(enclosingMountainOwner(hiddenCentre, 2, 2)).toBe(0);
    const hiddenSide = board(TileType.Mountain, ring(1));
    hiddenSide.visible[3 * 5 + 2] = 0;
    expect(enclosingMountainOwner(hiddenSide, 2, 2)).toBe(0);
    expect(enclosingMountainOwner(board(TileType.Mountain, ring(1)), -1, 2)).toBe(0);
  });
});
