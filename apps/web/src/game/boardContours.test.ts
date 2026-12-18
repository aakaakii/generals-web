import { describe, expect, it } from 'vitest';
import { TileType } from '@generals/game-core';
import { isVisibleTerritory, shouldOutlineOwnedSide } from './bloomRules.js';
import {
  collectBoundaryContours,
  collectBoundaryRuns,
  type BoundaryRules,
  type BoundaryState,
} from './boardContours.js';

interface TestBoard extends BoundaryState {
  terrain: Uint8Array;
  owner: Uint32Array;
  visible: Uint8Array;
}

function board(width: number, height: number): TestBoard {
  return {
    width,
    height,
    terrain: new Uint8Array(width * height).fill(TileType.Empty),
    owner: new Uint32Array(width * height),
    visible: new Uint8Array(width * height).fill(1),
  };
}

function put(state: TestBoard, x: number, y: number, terrain: number, ownerId = 0): void {
  const idx = y * state.width + x;
  state.terrain[idx] = terrain;
  state.owner[idx] = ownerId;
}

function rulesFor<S extends BoundaryState>(): BoundaryRules<S> {
  return {
    isTerritoryIndex: (state, idx) => {
      const x = idx % state.width;
      const y = (idx - x) / state.width;
      return isVisibleTerritory(state, x, y);
    },
    isSameTerritory: (state, x, y, ownerId) => {
      if (x < 0 || y < 0 || x >= state.width || y >= state.height) return false;
      const idx = y * state.width + x;
      return isVisibleTerritory(state, x, y) && state.owner[idx] === ownerId;
    },
    shouldOutlineSide: (state, x, y, ownerId, dx, dy) =>
      shouldOutlineOwnedSide(state, ownerId, x, y, dx, dy),
  };
}

describe('boundary run collection', () => {
  it('merges same-owner runs and keeps visible gaps, ocean and rival edges', () => {
    const state = board(4, 3);
    put(state, 1, 1, TileType.Empty, 1);
    put(state, 2, 1, TileType.Empty, 1);
    put(state, 1, 2, TileType.Empty, 1);
    put(state, 0, 1, TileType.Ocean, 0);
    put(state, 3, 1, TileType.Empty, 2);

    const runs = collectBoundaryRuns(state, { minX: 0, minY: 0, maxX: 3, maxY: 2 }, rulesFor());
    const owner1 = runs.filter((run) => run.ownerId === 1);
    expect(owner1.find((run) => run.side === 'top')).toEqual({
      x1: 48, y1: 48, x2: 144, y2: 48, ownerId: 1, side: 'top',
    });
    expect(owner1.find((run) => run.side === 'left')).toEqual({
      x1: 48, y1: 48, x2: 48, y2: 144, ownerId: 1, side: 'left',
    });
    expect(runs.some((run) => run.ownerId === 2 && run.side === 'left')).toBe(true);
    expect(owner1.some((run) => run.x1 === 96 && run.x2 === 96 && run.y1 === 48 && run.y2 === 96)).toBe(false);
  });

  it('continues ownership outlines toward remembered/fog boundaries without treating them as interior', () => {
    const state = board(4, 3);
    put(state, 1, 1, TileType.Empty, 1);
    put(state, 2, 1, TileType.Empty, 1);
    state.visible[1 * 4 + 2] = 0;
    const runs = collectBoundaryRuns(state, { minX: 0, minY: 0, maxX: 3, maxY: 2 }, rulesFor());
    const owner1 = runs.filter((run) => run.ownerId === 1);
    expect(owner1.some((run) => run.side === 'right' && run.x1 === 96)).toBe(true);
    expect(owner1.some((run) => run.side === 'top' && run.x1 === 48 && run.x2 === 96)).toBe(true);
  });
});

describe('boundary contour tracing', () => {
  it('closes a fully visible 2x2 union into one ring', () => {
    const state = board(4, 4);
    put(state, 1, 1, TileType.Empty, 1);
    put(state, 2, 1, TileType.Empty, 1);
    put(state, 1, 2, TileType.Empty, 1);
    put(state, 2, 2, TileType.Empty, 1);
    const paths = collectBoundaryContours(
      state,
      { minX: 0, minY: 0, maxX: 3, maxY: 3 },
      rulesFor(),
    );
    expect(paths).toHaveLength(1);
    expect(paths[0]).toMatchObject({ ownerId: 1, closed: true });
    expect(paths[0].raw).toHaveLength(4);
    expect(paths[0].inset).toHaveLength(4);
  });

  it('closes a chain cut by fog as a complete visible silhouette', () => {
    const state = board(4, 4);
    put(state, 1, 1, TileType.Empty, 1);
    put(state, 2, 1, TileType.Empty, 1);
    put(state, 1, 2, TileType.Empty, 1);
    put(state, 2, 2, TileType.Empty, 1);
    state.visible[2 * 4 + 2] = 0;
    const paths = collectBoundaryContours(
      state,
      { minX: 0, minY: 0, maxX: 3, maxY: 3 },
      rulesFor(),
    );
    expect(paths).toHaveLength(1);
    expect(paths[0]).toMatchObject({ ownerId: 1, closed: true });
    expect(paths[0].raw.length).toBeGreaterThanOrEqual(4);
  });
});
