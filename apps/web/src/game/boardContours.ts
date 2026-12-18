import {
  traceBoundaryContours,
  type BoundaryRun,
  type ContourEdge,
  type ContourPath,
} from './boardGeometry.js';
import { TILE_SIZE } from './boardTheme.js';
import type { TileBounds } from './viewportCulling.js';

/** Minimal board fields needed for territory boundary collection. */
export interface BoundaryState {
  width: number;
  height: number;
  terrain: ArrayLike<number>;
  owner: ArrayLike<number>;
  visible: ArrayLike<number>;
}

/**
 * Rule callbacks let PixiBoard keep its own territory / fog semantics while
 * the run and contour collection here stays pure and testable.
 */
export interface BoundaryRules<S extends BoundaryState = BoundaryState> {
  isTerritoryIndex: (state: S, idx: number) => boolean;
  isSameTerritory: (state: S, x: number, y: number, ownerId: number) => boolean;
  shouldOutlineSide: (
    state: S,
    x: number,
    y: number,
    ownerId: number,
    dx: number,
    dy: number,
  ) => boolean;
}

/**
 * Build ordered boundary chains per owner from directed lattice edges inside
 * the culled tile bounds. Edges continue across the culling border when the
 * neighbour is still the same owner, so visible silhouettes stay continuous.
 */
export function collectBoundaryContours<S extends BoundaryState>(
  state: S,
  bounds: TileBounds,
  rules: BoundaryRules<S>,
  tileSize = TILE_SIZE,
): ContourPath[] {
  const byOwner = new Map<number, ContourEdge[]>();
  const addEdge = (
    ownerId: number,
    ax: number,
    ay: number,
    bx: number,
    by: number,
  ): void => {
    let edges = byOwner.get(ownerId);
    if (!edges) {
      edges = [];
      byOwner.set(ownerId, edges);
    }
    edges.push({ ax, ay, bx, by });
  };

  for (let y = bounds.minY; y <= bounds.maxY; y += 1) {
    for (let x = bounds.minX; x <= bounds.maxX; x += 1) {
      const idx = y * state.width + x;
      if (!rules.isTerritoryIndex(state, idx)) continue;
      const ownerId = state.owner[idx];
      if (
        !rules.isSameTerritory(state, x, y - 1, ownerId)
        && rules.shouldOutlineSide(state, x, y, ownerId, 0, -1)
      ) addEdge(ownerId, x, y, x + 1, y);
      if (
        !rules.isSameTerritory(state, x + 1, y, ownerId)
        && rules.shouldOutlineSide(state, x, y, ownerId, 1, 0)
      ) addEdge(ownerId, x + 1, y, x + 1, y + 1);
      if (
        !rules.isSameTerritory(state, x, y + 1, ownerId)
        && rules.shouldOutlineSide(state, x, y, ownerId, 0, 1)
      ) addEdge(ownerId, x + 1, y + 1, x, y + 1);
      if (
        !rules.isSameTerritory(state, x - 1, y, ownerId)
        && rules.shouldOutlineSide(state, x, y, ownerId, -1, 0)
      ) addEdge(ownerId, x, y + 1, x, y);
    }
  }

  const paths: ContourPath[] = [];
  for (const [ownerId, edges] of byOwner) {
    paths.push(...traceBoundaryContours(ownerId, edges, state.width, state.height, tileSize));
  }
  return paths;
}

/**
 * Merge adjacent same-owner exposed boundary sides into long descent strips.
 * The callback keeps the pure collection independent of PixiBoard state.
 */
export function collectBoundaryRuns<S extends BoundaryState>(
  state: S,
  bounds: TileBounds,
  rules: BoundaryRules<S>,
  tileSize = TILE_SIZE,
): BoundaryRun[] {
  const runs: BoundaryRun[] = [];
  const pushRun = (
    x1: number,
    y1: number,
    x2: number,
    y2: number,
    ownerId: number,
    side: BoundaryRun['side'],
  ): void => {
    runs.push({ x1, y1, x2, y2, ownerId, side });
  };

  for (let y = bounds.minY; y <= bounds.maxY; y += 1) {
    let x = bounds.minX;
    while (x <= bounds.maxX) {
      const idx = y * state.width + x;
      const ownerId = state.owner[idx];
      if (
        !rules.isTerritoryIndex(state, idx)
        || rules.isSameTerritory(state, x, y - 1, ownerId)
        || !rules.shouldOutlineSide(state, x, y, ownerId, 0, -1)
      ) {
        x += 1;
        continue;
      }
      const startX = x;
      while (x + 1 <= bounds.maxX) {
        const nextIdx = y * state.width + x + 1;
        if (
          !rules.isTerritoryIndex(state, nextIdx) ||
          state.owner[nextIdx] !== ownerId ||
          rules.isSameTerritory(state, x + 1, y - 1, ownerId) ||
          !rules.shouldOutlineSide(state, x + 1, y, ownerId, 0, -1)
        ) break;
        x += 1;
      }
      pushRun(startX * tileSize, y * tileSize, (x + 1) * tileSize, y * tileSize, ownerId, 'top');
      x += 1;
    }
  }

  for (let y = bounds.minY; y <= bounds.maxY; y += 1) {
    let x = bounds.minX;
    while (x <= bounds.maxX) {
      const idx = y * state.width + x;
      const ownerId = state.owner[idx];
      if (
        !rules.isTerritoryIndex(state, idx)
        || rules.isSameTerritory(state, x, y + 1, ownerId)
        || !rules.shouldOutlineSide(state, x, y, ownerId, 0, 1)
      ) {
        x += 1;
        continue;
      }
      const startX = x;
      while (x + 1 <= bounds.maxX) {
        const nextIdx = y * state.width + x + 1;
        if (
          !rules.isTerritoryIndex(state, nextIdx) ||
          state.owner[nextIdx] !== ownerId ||
          rules.isSameTerritory(state, x + 1, y + 1, ownerId) ||
          !rules.shouldOutlineSide(state, x + 1, y, ownerId, 0, 1)
        ) break;
        x += 1;
      }
      pushRun(
        startX * tileSize,
        (y + 1) * tileSize,
        (x + 1) * tileSize,
        (y + 1) * tileSize,
        ownerId,
        'bottom',
      );
      x += 1;
    }
  }

  for (let x = bounds.minX; x <= bounds.maxX; x += 1) {
    let y = bounds.minY;
    while (y <= bounds.maxY) {
      const idx = y * state.width + x;
      const ownerId = state.owner[idx];
      if (
        !rules.isTerritoryIndex(state, idx)
        || rules.isSameTerritory(state, x - 1, y, ownerId)
        || !rules.shouldOutlineSide(state, x, y, ownerId, -1, 0)
      ) {
        y += 1;
        continue;
      }
      const startY = y;
      while (y + 1 <= bounds.maxY) {
        const nextIdx = (y + 1) * state.width + x;
        if (
          !rules.isTerritoryIndex(state, nextIdx) ||
          state.owner[nextIdx] !== ownerId ||
          rules.isSameTerritory(state, x - 1, y + 1, ownerId) ||
          !rules.shouldOutlineSide(state, x, y + 1, ownerId, -1, 0)
        ) break;
        y += 1;
      }
      pushRun(x * tileSize, startY * tileSize, x * tileSize, (y + 1) * tileSize, ownerId, 'left');
      y += 1;
    }
  }

  for (let x = bounds.minX; x <= bounds.maxX; x += 1) {
    let y = bounds.minY;
    while (y <= bounds.maxY) {
      const idx = y * state.width + x;
      const ownerId = state.owner[idx];
      if (
        !rules.isTerritoryIndex(state, idx)
        || rules.isSameTerritory(state, x + 1, y, ownerId)
        || !rules.shouldOutlineSide(state, x, y, ownerId, 1, 0)
      ) {
        y += 1;
        continue;
      }
      const startY = y;
      while (y + 1 <= bounds.maxY) {
        const nextIdx = (y + 1) * state.width + x;
        if (
          !rules.isTerritoryIndex(state, nextIdx) ||
          state.owner[nextIdx] !== ownerId ||
          rules.isSameTerritory(state, x + 1, y + 1, ownerId) ||
          !rules.shouldOutlineSide(state, x, y + 1, ownerId, 1, 0)
        ) break;
        y += 1;
      }
      pushRun(
        (x + 1) * tileSize,
        startY * tileSize,
        (x + 1) * tileSize,
        (y + 1) * tileSize,
        ownerId,
        'right',
      );
      y += 1;
    }
  }

  return runs;
}
