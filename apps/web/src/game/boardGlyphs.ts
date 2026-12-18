import { LINE_CAP, LINE_JOIN, type Graphics } from 'pixi.js';
import { TileType } from '@generals/game-core';
import {
  BASE_GOLD,
  BASE_IVORY,
  BASE_RING_DARK,
  BASE_SHADOW,
  CITY_ACCENT_WARM,
  CITY_WINDOW_DARK,
  CITY_WINDOW_LIGHT,
  GUARD_SHIELD_DARK,
  GUARD_SHIELD_FILL,
  GUARD_SHIELD_LIGHT,
  GUARD_SHIELD_OUTLINE,
  MOUNTAIN_LIGHT,
  MOUNTAIN_MID,
  MOUNTAIN_PLATE,
  MOUNTAIN_RIDGE,
  MOUNTAIN_SHADE,
  MOUNTAIN_SNOW,
  MOUNTAIN_SNOW_SHADE,
  NEUTRAL_GUARD_PLATE,
  NEUTRAL_LANDMARK_PLATE,
  NEUTRAL_PLATE,
  OCEAN_PLATE,
  OCEAN_REMEMBERED_WAVE_ALPHA,
  OCEAN_REMEMBERED_WAVE_COLOR,
  OCEAN_WAVE_ALPHA,
  OCEAN_WAVE_COLOR,
  OCEAN_WAVE_WIDTH,
  REMEMBERED_GUARD_PLATE,
  REMEMBERED_LANDMARK_PLATE,
  REMEMBERED_MOUNTAIN_PLATE,
  REMEMBERED_OCEAN_PLATE,
  REMEMBERED_PLATE,
  TILE_SIZE,
  mixColor,
  type Palette,
} from './boardTheme.js';

export function drawNeutralPlate(
  g: Graphics,
  px: number,
  py: number,
  tileType: number,
  remembered = false,
): void {
  const landmark = tileType === TileType.City || tileType === TileType.Base;
  const ocean = tileType === TileType.Ocean;
  const guard = tileType === TileType.Neutral;
  const fill = remembered
    ? tileType === TileType.Mountain
      ? REMEMBERED_MOUNTAIN_PLATE
      : ocean
        ? REMEMBERED_OCEAN_PLATE
        : guard
          ? REMEMBERED_GUARD_PLATE
          : landmark ? REMEMBERED_LANDMARK_PLATE : REMEMBERED_PLATE
    : tileType === TileType.Mountain
      ? MOUNTAIN_PLATE
      : ocean
        ? OCEAN_PLATE
        : guard
          ? NEUTRAL_GUARD_PLATE
          : landmark ? NEUTRAL_LANDMARK_PLATE : NEUTRAL_PLATE;
  // Full-cell flat neutral ground: the old inset rounded plates read as
  // leftover keycaps. A very quiet shared hairline is added separately.
  g.beginFill(fill, 1);
  g.drawRect(px, py, TILE_SIZE, TILE_SIZE);
  g.endFill();
}

/**
 * A quiet water mark: two rolling crests, a shorter echo and a dying ripple
 * in the lower half of the tile. It is a static terrain cue like the
 * mountain/city glyphs, drawn in water blue only – never an owner colour.
 * Remembered sea uses the same shape with lower alpha over the darker plate.
 */
export function drawOceanGlyph(
  g: Graphics,
  px: number,
  py: number,
  remembered: boolean,
): void {
  const color = remembered ? OCEAN_REMEMBERED_WAVE_COLOR : OCEAN_WAVE_COLOR;
  const baseAlpha = remembered ? OCEAN_REMEMBERED_WAVE_ALPHA : OCEAN_WAVE_ALPHA;
  const rows: ReadonlyArray<{
    y: number;
    x0: number;
    x1: number;
    amp: number;
    lobes: number;
    fade: number;
  }> = [
    { y: 17.5, x0: 10, x1: 38, amp: 2.3, lobes: 2, fade: 1 },
    { y: 26.5, x0: 14, x1: 34, amp: 1.9, lobes: 2, fade: 0.76 },
    { y: 34.5, x0: 19, x1: 29, amp: 1.5, lobes: 1, fade: 0.46 },
  ];
  for (const row of rows) {
    const halfLobe = (row.x1 - row.x0) / (row.lobes * 2);
    g.lineStyle({
      width: OCEAN_WAVE_WIDTH,
      color,
      alpha: baseAlpha * row.fade,
      cap: LINE_CAP.ROUND,
      join: LINE_JOIN.ROUND,
    });
    g.moveTo(px + row.x0, py + row.y);
    for (let lobe = 0; lobe < row.lobes; lobe += 1) {
      const sx = px + row.x0 + lobe * halfLobe * 2;
      g.quadraticCurveTo(
        sx + halfLobe * 0.5,
        py + row.y - row.amp * 2,
        sx + halfLobe,
        py + row.y,
      );
      g.quadraticCurveTo(
        sx + halfLobe * 1.5,
        py + row.y + row.amp * 2,
        sx + halfLobe * 2,
        py + row.y,
      );
    }
  }
  g.lineStyle(0);
}

/**
 * Quiet ownership cue for an occupied Ocean tile. It is drawn under the
 * waves: a low-alpha owner-colour wash plus a thin inner keyline. The water
 * plate and wave glyph stay untouched, and nothing here joins territory
 * fills, contours, bloom or the Top5 income/stack tracking.
 */
export function drawOccupiedOceanOverlay(
  g: Graphics,
  px: number,
  py: number,
  palette: Palette,
): void {
  g.beginFill(palette.base, 0.24);
  g.drawRoundedRect(px + 1.5, py + 1.5, TILE_SIZE - 3, TILE_SIZE - 3, 3);
  g.endFill();
  g.lineStyle({
    width: 1.45,
    color: mixColor(palette.light, OCEAN_WAVE_COLOR, 0.3),
    alpha: 0.86,
    join: LINE_JOIN.ROUND,
  });
  g.drawRoundedRect(px + 2.3, py + 2.3, TILE_SIZE - 4.6, TILE_SIZE - 4.6, 3);
  g.lineStyle(0);
}

/**
 * Neutral garrison emblem (no numeral): a steel-indigo heater shield with a
 * soldier chevron/spear mark. It is deliberately cool and angular so it can
 * never be mistaken for the warm City skyline, a Mountain or teal Ocean.
 */
export function drawNeutralGuardIcon(g: Graphics, px: number, py: number): void {
  const cx = px + TILE_SIZE / 2;
  const top = py + 14;
  const left = cx - 11;
  const right = cx + 11;
  const shoulder = py + 25;
  const bottom = py + 39;
  const outline = [
    left, top, right, top, right, shoulder,
    cx + 7, py + 33, cx, bottom, cx - 7, py + 33, left, shoulder,
  ];
  g.beginFill(GUARD_SHIELD_DARK, 0.96);
  g.drawPolygon(outline);
  g.endFill();
  g.beginFill(GUARD_SHIELD_FILL, 0.95);
  g.drawPolygon([
    left + 2.6, top + 2.6, right - 2.6, top + 2.6, right - 2.6, shoulder - 0.5,
    cx + 5.2, py + 31.2, cx, py + 35.6, cx - 5.2, py + 31.2, left + 2.6, shoulder - 0.5,
  ]);
  g.endFill();
  g.lineStyle({ width: 1.1, color: GUARD_SHIELD_OUTLINE, alpha: 0.62, join: LINE_JOIN.ROUND });
  g.drawPolygon(outline);
  g.lineStyle({
    width: 1.8,
    color: GUARD_SHIELD_LIGHT,
    alpha: 0.92,
    cap: LINE_CAP.ROUND,
    join: LINE_JOIN.ROUND,
  });
  g.moveTo(cx - 5, py + 23.5);
  g.lineTo(cx, py + 19.5);
  g.lineTo(cx + 5, py + 23.5);
  g.moveTo(cx, py + 19.5);
  g.lineTo(cx, py + 30.5);
  g.lineStyle(0);
}

/**
 * Compact Neutral shield for the numbered layout: the numeral occupies the
 * upper band (same as numbered City/Base tiles) and this shield sits below
 * it, so a signed `-9999` label can never cover the emblem.
 */
export function drawCompactNeutralGuardIcon(g: Graphics, px: number, py: number): void {
  const cx = px + TILE_SIZE / 2;
  const top = py + 27.5;
  const left = cx - 8.5;
  const right = cx + 8.5;
  g.beginFill(GUARD_SHIELD_DARK, 0.96);
  g.drawPolygon([
    left, top, right, top, right, py + 34,
    cx + 5, py + 40, cx, py + 44, cx - 5, py + 40, left, py + 34,
  ]);
  g.endFill();
  g.beginFill(GUARD_SHIELD_FILL, 0.95);
  g.drawPolygon([
    left + 2, top + 2, right - 2, top + 2, right - 2, py + 33.4,
    cx + 3.7, py + 38.5, cx, py + 41.3, cx - 3.7, py + 38.5, left + 2, py + 33.4,
  ]);
  g.endFill();
  g.lineStyle({
    width: 1.05,
    color: GUARD_SHIELD_LIGHT,
    alpha: 0.85,
    cap: LINE_CAP.ROUND,
    join: LINE_JOIN.ROUND,
  });
  g.moveTo(cx - 3.6, py + 34.2);
  g.lineTo(cx, py + 30.6);
  g.lineTo(cx + 3.6, py + 34.2);
  g.moveTo(cx, py + 30.6);
  g.lineTo(cx, py + 38.2);
  g.lineStyle(0);
}

export function drawMountainIcon(g: Graphics, px: number, py: number): void {
  const cx = px + TILE_SIZE / 2;

  g.beginFill(MOUNTAIN_SHADE, 0.98);
  g.drawPolygon([cx + 1, py + 11, cx + 17, py + 38, cx + 5, py + 38]);
  g.endFill();
  g.beginFill(MOUNTAIN_LIGHT, 1);
  g.drawPolygon([cx - 18, py + 38, cx + 1, py + 7, cx + 4, py + 38]);
  g.endFill();
  g.beginFill(MOUNTAIN_MID, 1);
  g.drawPolygon([cx + 1, py + 7, cx + 17, py + 38, cx + 4, py + 38]);
  g.endFill();
  g.beginFill(MOUNTAIN_SNOW, 0.98);
  g.drawPolygon([cx + 1, py + 7, cx - 5, py + 19, cx + 0.5, py + 16, cx + 4.5, py + 19]);
  g.endFill();
  g.beginFill(MOUNTAIN_SNOW_SHADE, 0.96);
  g.drawPolygon([cx + 1, py + 7, cx + 8, py + 19, cx + 4.5, py + 19, cx + 0.5, py + 16]);
  g.endFill();
  g.lineStyle({ width: 0.9, color: MOUNTAIN_RIDGE, alpha: 0.3, cap: LINE_CAP.ROUND });
  g.moveTo(cx + 1, py + 8.5);
  g.lineTo(cx + 4, py + 37);
  g.lineStyle(0);
}

export function drawCityIcon(
  g: Graphics,
  px: number,
  py: number,
  palette: Palette,
): void {
  const cx = px + TILE_SIZE / 2;
  const accent = mixColor(palette.light, CITY_ACCENT_WARM, 0.58);

  g.beginFill(accent, 0.6);
  g.drawRect(cx - 13, py + 28, 26, 9);
  g.drawRect(cx - 15, py + 22, 6, 12);
  g.drawRect(cx + 9, py + 22, 6, 12);
  g.drawRect(cx - 5, py + 17, 10, 16);
  g.drawRect(cx - 16, py + 20, 8, 2.5);
  g.drawRect(cx + 8, py + 20, 8, 2.5);
  g.drawRect(cx - 7, py + 15, 14, 2.5);
  g.endFill();

  g.lineStyle({ width: 1.15, color: accent, alpha: 0.94, cap: LINE_CAP.BUTT, join: LINE_JOIN.ROUND });
  g.moveTo(cx - 13, py + 36.5);
  g.lineTo(cx - 13, py + 28);
  g.lineTo(cx + 13, py + 28);
  g.lineTo(cx + 13, py + 36.5);
  g.moveTo(cx - 10, py + 28);
  g.lineTo(cx - 10, py + 20);
  g.moveTo(cx + 10, py + 28);
  g.lineTo(cx + 10, py + 20);
  g.lineStyle(0);

  g.beginFill(CITY_WINDOW_LIGHT, 0.96);
  g.drawRect(cx - 2, py + 25, 4, 8);
  g.drawRect(cx - 12, py + 25, 2.5, 6.5);
  g.drawRect(cx + 9.5, py + 25, 2.5, 6.5);
  g.endFill();
}

/**
 * Numbered City/Base tiles move their numerals to the upper half and use a
 * compact skyline / crown in the free lower band, so the icon can no longer
 * disappear behind a 4-6 character army label. Remembered intel cities draw
 * the same compact skyline on the dim memory glyph layer.
 */
export function drawCompactCityIcon(
  g: Graphics,
  px: number,
  py: number,
  palette: Palette,
): void {
  const cx = px + TILE_SIZE / 2;
  const accent = mixColor(palette.light, CITY_ACCENT_WARM, 0.64);
  const accentBright = mixColor(accent, 0xffffff, 0.16);
  // M4 asked for a slightly larger, brighter civic mark: ×1.22 about the
  // old baseline, anchored low enough to keep the numeral above it clear.
  const baseY = py + 42.5;

  g.beginFill(accent, 0.98);
  g.drawRect(cx - 15.25, baseY - 6.1, 6.71, 6.1);
  g.drawRect(cx - 7.32, baseY - 13.42, 7.32, 13.42);
  g.drawRect(cx + 1.22, baseY - 9.76, 5.49, 9.76);
  g.drawRect(cx + 7.93, baseY - 4.88, 7.32, 4.88);
  g.drawRect(cx - 8.54, baseY - 15.25, 9.76, 1.83);
  g.endFill();

  // Tiny dark window slits preserve the civic/skyline read of the old icon.
  g.beginFill(CITY_WINDOW_DARK, 0.74);
  g.drawRect(cx - 5.61, baseY - 10.61, 1.34, 2.68);
  g.drawRect(cx - 5.61, baseY - 6.83, 1.34, 2.68);
  g.drawRect(cx - 1.95, baseY - 10.61, 1.34, 2.68);
  g.drawRect(cx - 1.95, baseY - 6.83, 1.34, 2.68);
  g.endFill();

  g.lineStyle({ width: 1.2, color: accentBright, alpha: 0.99, cap: LINE_CAP.BUTT });
  g.moveTo(cx - 15.25, baseY + 0.6);
  g.lineTo(cx + 15.25, baseY + 0.6);
  g.moveTo(cx + 2.93, baseY - 7.93);
  g.lineTo(cx + 2.93, baseY - 2.44);
  g.lineStyle(0);
}

/** Compact warm-ivory/gold crown medallion for numbered Base tiles. */
export function drawCompactBaseIcon(g: Graphics, px: number, py: number): void {
  const cx = px + TILE_SIZE / 2;
  const ringX = px + 8;
  const ringY = py + 26.2;
  const ringW = TILE_SIZE - 16;
  const ringH = 18.6;

  // Small dark medallion keeps the crown readable over every owner colour
  // without recolouring or splitting the surrounding territory fill.
  g.beginFill(BASE_RING_DARK, 0.68);
  g.drawRoundedRect(ringX, ringY, ringW, ringH, 5.4);
  g.endFill();
  g.lineStyle({ width: 3.2, color: BASE_RING_DARK, alpha: 0.98, join: LINE_JOIN.ROUND });
  g.drawRoundedRect(ringX, ringY, ringW, ringH, 5.4);
  g.lineStyle({ width: 1.7, color: BASE_IVORY, alpha: 0.99, join: LINE_JOIN.ROUND });
  g.drawRoundedRect(ringX, ringY, ringW, ringH, 5.4);
  g.lineStyle({ width: 0.9, color: BASE_GOLD, alpha: 0.95, join: LINE_JOIN.ROUND });
  g.drawRoundedRect(ringX + 2.1, ringY + 2.1, ringW - 4.2, ringH - 4.2, 3.6);

  const bottom = py + 41.3;
  const crown = [
    cx - 10.2, bottom,
    cx - 12.4, py + 31.2,
    cx - 4.7, py + 34.7,
    cx, py + 28.8,
    cx + 4.7, py + 34.7,
    cx + 12.4, py + 31.2,
    cx + 10.2, bottom,
  ];
  g.lineStyle({ width: 2.8, color: BASE_SHADOW, alpha: 0.96, join: LINE_JOIN.ROUND });
  g.drawPolygon(crown);
  g.beginFill(BASE_GOLD, 1);
  g.drawPolygon(crown);
  g.drawRect(cx - 10.2, bottom - 1.3, 20.4, 2.1);
  g.endFill();
  g.beginFill(BASE_IVORY, 0.96);
  g.drawPolygon([
    cx - 7.5, bottom - 2.5,
    cx - 9.1, py + 33.3,
    cx - 4.1, py + 35.6,
    cx, py + 31.1,
    cx + 4.1, py + 35.6,
    cx + 9.1, py + 33.3,
    cx + 7.5, bottom - 2.5,
  ]);
  g.endFill();
  g.lineStyle({ width: 1.1, color: BASE_SHADOW, alpha: 0.78, join: LINE_JOIN.ROUND });
  g.drawPolygon(crown);
  g.drawRect(cx - 10.2, bottom - 1.3, 20.4, 2.1);
  g.lineStyle(0);
}

/**
 * Full warm ivory/gold capital seal: dark isolation, bright outer ring,
 * inner gold hairline and a crown. It is independent of owner colour, static
 * (no breathing or glow) and drawn above bloom so it survives overview and
 * low quality while the territory fill remains one continuous block.
 */
export function drawBaseIcon(g: Graphics, px: number, py: number): void {
  const cx = px + TILE_SIZE / 2;
  const outerX = px + 4.4;
  const outerY = py + 4.4;
  const outerSize = TILE_SIZE - 8.8;

  g.lineStyle({ width: 4.4, color: BASE_RING_DARK, alpha: 0.98, join: LINE_JOIN.ROUND });
  g.drawRoundedRect(outerX, outerY, outerSize, outerSize, 4.4);
  g.lineStyle({ width: 2.05, color: BASE_IVORY, alpha: 1, join: LINE_JOIN.ROUND });
  g.drawRoundedRect(outerX, outerY, outerSize, outerSize, 4.4);
  g.lineStyle({ width: 1.0, color: BASE_GOLD, alpha: 0.96, join: LINE_JOIN.ROUND });
  g.drawRoundedRect(px + 7.7, py + 7.7, TILE_SIZE - 15.4, TILE_SIZE - 15.4, 2.7);

  const crown = [
    cx - 11.5, py + 35,
    cx - 14.5, py + 21.5,
    cx - 5.2, py + 26.8,
    cx, py + 17,
    cx + 5.2, py + 26.8,
    cx + 14.5, py + 21.5,
    cx + 11.5, py + 35,
  ];
  g.lineStyle({ width: 3.6, color: BASE_SHADOW, alpha: 0.98, join: LINE_JOIN.ROUND });
  g.drawPolygon(crown);
  g.beginFill(BASE_GOLD, 1);
  g.drawPolygon(crown);
  g.drawRoundedRect(cx - 11.5, py + 34.1, 23, 2.6, 1.1);
  g.endFill();
  g.beginFill(BASE_IVORY, 0.98);
  g.drawPolygon([
    cx - 8.3, py + 33.1,
    cx - 10.5, py + 24.1,
    cx - 4.3, py + 27.4,
    cx, py + 20.5,
    cx + 4.3, py + 27.4,
    cx + 10.5, py + 24.1,
    cx + 8.3, py + 33.1,
  ]);
  g.endFill();
  g.lineStyle({ width: 1.25, color: BASE_SHADOW, alpha: 0.84, join: LINE_JOIN.ROUND });
  g.drawPolygon(crown);
  g.drawRoundedRect(cx - 11.5, py + 34.1, 23, 2.6, 1.1);
  g.lineStyle(0);
}
