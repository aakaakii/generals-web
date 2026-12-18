import { LINE_CAP, type Graphics } from 'pixi.js';
import {
  MAP_BACKGROUND,
  MAP_MAJOR_GRID,
  MAP_MINOR_GRID,
  TILE_SIZE,
  WORLD_EDGE_COLOR,
  WORLD_OUTER_EDGE_COLOR,
  WORLD_TICK_COLOR,
} from './boardTheme.js';

export interface BackdropState {
  width: number;
  height: number;
}

/** Flat map plate + restrained survey grid; the abyss stays plain. */
export function drawMapBackdrop(
  g: Graphics,
  state: BackdropState,
  tileSize = TILE_SIZE,
): void {
  const mapW = state.width * tileSize;
  const mapH = state.height * tileSize;
  g.clear();

  g.beginFill(MAP_BACKGROUND, 1);
  g.drawRect(0, 0, mapW, mapH);
  g.endFill();

  g.lineStyle({ width: 1, color: MAP_MINOR_GRID, alpha: 0.3, cap: LINE_CAP.BUTT });
  for (let x = 1; x < state.width; x += 1) {
    g.moveTo(x * tileSize, 0);
    g.lineTo(x * tileSize, mapH);
  }
  for (let y = 1; y < state.height; y += 1) {
    g.moveTo(0, y * tileSize);
    g.lineTo(mapW, y * tileSize);
  }

  g.lineStyle({ width: 1, color: MAP_MAJOR_GRID, alpha: 0.22, cap: LINE_CAP.BUTT });
  for (let x = 5; x < state.width; x += 5) {
    g.moveTo(x * tileSize, 0);
    g.lineTo(x * tileSize, mapH);
  }
  for (let y = 5; y < state.height; y += 5) {
    g.moveTo(0, y * tileSize);
    g.lineTo(mapW, y * tileSize);
  }

  g.lineStyle(0);
}

/**
 * A finite chart plate floating in the deeper void. The main lip, the
 * separated outer hairline and the sparse ruler ticks keep a constant screen
 * weight and readable ruler lengths at every zoom (so they remain legible in
 * the Top5 overview), while every tick stays anchored to its world tile.
 * The abyss itself stays completely plain: no fog gradient, stars or fake
 * playable grid beyond the last row.
 */
export function drawWorldRim(
  g: Graphics,
  state: BackdropState,
  zoom: number,
  tileSize = TILE_SIZE,
): void {
  const mapW = state.width * tileSize;
  const mapH = state.height * tileSize;
  const px = 1 / Math.max(0.01, zoom);
  g.clear();

  g.lineStyle({ width: 1.4 * px, color: WORLD_EDGE_COLOR, alpha: 0.76, cap: LINE_CAP.BUTT });
  g.drawRect(0, 0, mapW, mapH);
  g.lineStyle({ width: 1.05 * px, color: WORLD_OUTER_EDGE_COLOR, alpha: 0.58, cap: LINE_CAP.BUTT });
  const outerOffset = 7 * px;
  g.drawRect(-outerOffset, -outerOffset, mapW + outerOffset * 2, mapH + outerOffset * 2);

  const tickStart = 11 * px;
  const minor = 5 * px;
  const major = 9 * px;

  // The two styles repeat for every ruler tick; set each once instead of
  // changing Graphics state 2 × (width + height) times during a zoom redraw.
  g.lineStyle({ width: px, color: WORLD_TICK_COLOR, alpha: 0.82, cap: LINE_CAP.BUTT });
  for (let x = 0; x < state.width; x += 5) {
    const cx = (x + 0.5) * tileSize;
    g.moveTo(cx, -tickStart);
    g.lineTo(cx, -tickStart - major);
    g.moveTo(cx, mapH + tickStart);
    g.lineTo(cx, mapH + tickStart + major);
  }
  for (let y = 0; y < state.height; y += 5) {
    const cy = (y + 0.5) * tileSize;
    g.moveTo(-tickStart, cy);
    g.lineTo(-tickStart - major, cy);
    g.moveTo(mapW + tickStart, cy);
    g.lineTo(mapW + tickStart + major, cy);
  }

  g.lineStyle({ width: px, color: WORLD_TICK_COLOR, alpha: 0.6, cap: LINE_CAP.BUTT });
  for (let x = 0; x < state.width; x += 1) {
    if (x % 5 === 0) continue;
    const cx = (x + 0.5) * tileSize;
    g.moveTo(cx, -tickStart);
    g.lineTo(cx, -tickStart - minor);
    g.moveTo(cx, mapH + tickStart);
    g.lineTo(cx, mapH + tickStart + minor);
  }
  for (let y = 0; y < state.height; y += 1) {
    if (y % 5 === 0) continue;
    const cy = (y + 0.5) * tileSize;
    g.moveTo(-tickStart, cy);
    g.lineTo(-tickStart - minor, cy);
    g.moveTo(mapW + tickStart, cy);
    g.lineTo(mapW + tickStart + minor, cy);
  }
  g.lineStyle(0);
}
