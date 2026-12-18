import { LINE_CAP, LINE_JOIN, type Graphics } from 'pixi.js';
import { TileType } from '@generals/game-core';
import {
  BORDER_GUTTER_COLOR,
  BORDER_GUTTER_WIDTH,
  BORDER_WIDTH,
  NEUTRAL_HAIRLINE_ALPHA,
  NEUTRAL_HAIRLINE_COLOR,
  TERRITORY_INNER_SHADE_BANDS,
  TERRITORY_INNER_SHADE_COLOR,
  TILE_SIZE,
  type Palette,
} from './boardTheme.js';
import {
  collectBoundaryContours,
  type BoundaryRules,
  type BoundaryState,
} from './boardContours.js';
import type { BoundaryRun } from './boardGeometry.js';
import type { TileBounds } from './viewportCulling.js';

/** Fill each same-owner horizontal run once inside the culling bounds. */
export function drawTerritoryFills<S extends BoundaryState>(
  g: Graphics,
  state: S,
  bounds: TileBounds,
  rules: BoundaryRules<S>,
  paletteFor: (ownerId: number) => Palette,
  tileSize = TILE_SIZE,
): void {
  for (let y = bounds.minY; y <= bounds.maxY; y += 1) {
    let x = bounds.minX;
    while (x <= bounds.maxX) {
      const idx = y * state.width + x;
      if (!rules.isTerritoryIndex(state, idx)) {
        x += 1;
        continue;
      }
      const ownerId = state.owner[idx];
      const startX = x;
      while (x + 1 <= bounds.maxX) {
        const nextIdx = y * state.width + x + 1;
        if (!rules.isTerritoryIndex(state, nextIdx) || state.owner[nextIdx] !== ownerId) break;
        x += 1;
      }
      g.beginFill(paletteFor(ownerId).base, 1);
      g.drawRect(
        startX * tileSize,
        y * tileSize,
        (x - startX + 1) * tileSize,
        tileSize,
      );
      g.endFill();
      x += 1;
    }
  }
}

export function drawNeutralHairlines<S extends BoundaryState>(
  g: Graphics,
  state: S,
  bounds: TileBounds,
  rules: BoundaryRules<S>,
  tileSize = TILE_SIZE,
): void {
  g.lineStyle({
    width: 0.65,
    color: NEUTRAL_HAIRLINE_COLOR,
    alpha: NEUTRAL_HAIRLINE_ALPHA,
    cap: LINE_CAP.BUTT,
  });
  for (let y = bounds.minY; y <= bounds.maxY; y += 1) {
    for (let x = bounds.minX; x <= bounds.maxX; x += 1) {
      const idx = y * state.width + x;
      if (state.visible[idx] !== 1 || rules.isTerritoryIndex(state, idx)) continue;
      if (state.terrain[idx] === TileType.Unknown) continue;
      // Water stays one continuous field: no land lattice is drawn on or
      // against sea tiles; the wave glyph carries the tile rhythm instead.
      if (state.terrain[idx] === TileType.Ocean) continue;
      const px = x * tileSize;
      const py = y * tileSize;
      if (x + 1 < state.width) {
        const right = idx + 1;
        if (
          state.visible[right] === 1
          && !rules.isTerritoryIndex(state, right)
          && state.terrain[right] !== TileType.Unknown
          && state.terrain[right] !== TileType.Ocean
        ) {
          g.moveTo(px + tileSize, py);
          g.lineTo(px + tileSize, py + tileSize);
        }
      }
      if (y + 1 < state.height) {
        const down = idx + state.width;
        if (
          state.visible[down] === 1
          && !rules.isTerritoryIndex(state, down)
          && state.terrain[down] !== TileType.Unknown
          && state.terrain[down] !== TileType.Ocean
        ) {
          g.moveTo(px, py + tileSize);
          g.lineTo(px + tileSize, py + tileSize);
        }
      }
    }
  }
  g.lineStyle(0);
}

/**
 * Contract the inner edge of each union block for thickness: three nested
 * butt-ended strips live entirely INSIDE territory, deepest at the contour.
 * Their cumulative alpha is ~8% and they never touch the glyph or number
 * layers. This is per-block shading, not a per-tile keycap gradient.
 */
export function drawTerritoryInnerShade(g: Graphics, runs: BoundaryRun[]): void {
  if (runs.length === 0) return;
  for (const band of TERRITORY_INNER_SHADE_BANDS) {
    g.lineStyle({
      width: band.width,
      color: TERRITORY_INNER_SHADE_COLOR,
      alpha: band.alpha,
      cap: LINE_CAP.BUTT,
      join: LINE_JOIN.MITER,
    });
    const half = band.width / 2;
    for (const run of runs) {
      if (run.side === 'top') {
        g.moveTo(run.x1, run.y1 + half);
        g.lineTo(run.x2, run.y1 + half);
      } else if (run.side === 'bottom') {
        g.moveTo(run.x1, run.y1 - half);
        g.lineTo(run.x2, run.y1 - half);
      } else if (run.side === 'left') {
        g.moveTo(run.x1 + half, run.y1);
        g.lineTo(run.x1 + half, run.y2);
      } else {
        g.moveTo(run.x1 - half, run.y1);
        g.lineTo(run.x1 - half, run.y2);
      }
    }
  }
  g.lineStyle(0);
}

function strokeContourPath(
  g: Graphics,
  points: Array<{ x: number; y: number }>,
  closed: boolean,
): void {
  if (points.length === 0) return;
  if (closed) {
    const flat: number[] = [];
    for (const point of points) flat.push(point.x, point.y);
    g.drawPolygon(flat);
    return;
  }
  g.moveTo(points[0].x, points[0].y);
  for (let index = 1; index < points.length; index += 1) {
    g.lineTo(points[index].x, points[index].y);
  }
}

export function drawTerritoryLinework<S extends BoundaryState>(
  g: Graphics,
  state: S,
  bounds: TileBounds,
  rules: BoundaryRules<S>,
  paletteFor: (ownerId: number) => Palette,
  tileSize = TILE_SIZE,
): void {
  // Hairline tile rhythm inside a block, deliberately much quieter than the
  // contour. It is one dark stroke and never doubles as a bevel or shadow.
  g.lineStyle({ width: 0.65, color: 0x030a14, alpha: 0.18, cap: LINE_CAP.BUTT });
  for (let y = bounds.minY; y <= bounds.maxY; y += 1) {
    for (let x = bounds.minX; x <= bounds.maxX; x += 1) {
      const idx = y * state.width + x;
      if (!rules.isTerritoryIndex(state, idx)) continue;
      const ownerId = state.owner[idx];
      const px = x * tileSize;
      const py = y * tileSize;
      if (rules.isSameTerritory(state, x + 1, y, ownerId)) {
        g.moveTo(px + tileSize, py);
        g.lineTo(px + tileSize, py + tileSize);
      }
      if (rules.isSameTerritory(state, x, y + 1, ownerId)) {
        g.moveTo(px, py + tileSize);
        g.lineTo(px + tileSize, py + tileSize);
      }
    }
  }

  const paths = collectBoundaryContours(state, bounds, rules, tileSize);
  if (paths.length === 0) {
    g.lineStyle(0);
    return;
  }

  // Trace each owner's union once instead of stroking independent straight
  // runs. A real joined path closes convex/concave corners cleanly, so no
  // dark gutter cap can show through as a black pin. Shared visible borders
  // simply overdraw the same opaque gutter tone.
  for (const path of paths) {
    g.lineStyle({
      width: BORDER_GUTTER_WIDTH,
      color: BORDER_GUTTER_COLOR,
      alpha: 1,
      cap: path.closed ? LINE_CAP.ROUND : LINE_CAP.BUTT,
      join: LINE_JOIN.ROUND,
    });
    strokeContourPath(g, path.raw, path.closed);
  }

  // The bright stroke uses the inset union contour: closed loops keep their
  // junctions, while a chain cut by fog is butt-ended exactly at the cut.
  for (const path of paths) {
    g.lineStyle({
      width: BORDER_WIDTH,
      color: paletteFor(path.ownerId).light,
      alpha: 0.94,
      cap: path.closed ? LINE_CAP.ROUND : LINE_CAP.BUTT,
      join: LINE_JOIN.ROUND,
    });
    strokeContourPath(g, path.inset, path.closed);
  }
  g.lineStyle(0);
}
