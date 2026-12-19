import type { QualityLevel } from '../quality.js';

export interface Palette {
  base: number;
  light: number;
  glow: number;
}

export function clamp(value: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, value));
}

export function smoothstep(value: number): number {
  const t = clamp(value, 0, 1);
  return t * t * (3 - 2 * t);
}

export function parseHexColor(value: string | undefined, fallback = 0x22d3ee): number {
  if (!value) return fallback;
  const normalized = value.trim().replace(/^#/, '');
  if (!/^[0-9a-f]{6}$/i.test(normalized)) return fallback;
  return Number.parseInt(normalized, 16);
}

export function mixColor(a: number, b: number, amount: number): number {
  const ar = (a >> 16) & 0xff;
  const ag = (a >> 8) & 0xff;
  const ab = a & 0xff;
  const br = (b >> 16) & 0xff;
  const bg = (b >> 8) & 0xff;
  const bb = b & 0xff;
  const r = Math.round(ar + (br - ar) * amount);
  const g = Math.round(ag + (bg - ag) * amount);
  const bl = Math.round(ab + (bb - ab) * amount);
  return (r << 16) | (g << 8) | bl;
}

export function scaleColor(color: number, factor: number): number {
  const r = (color >> 16) & 0xff;
  const g = (color >> 8) & 0xff;
  const b = color & 0xff;
  const sr = clamp(Math.round(r * factor), 0, 255);
  const sg = clamp(Math.round(g * factor), 0, 255);
  const sb = clamp(Math.round(b * factor), 0, 255);
  return (sr << 16) | (sg << 8) | sb;
}

/** Simple perceptual ordering helper used by contrast tests. */
export function colorLuminance(color: number): number {
  const r = (color >> 16) & 0xff;
  const g = (color >> 8) & 0xff;
  const b = color & 0xff;
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

export function makePalette(rawBase: number): Palette {
  // Territory is one continuous block of the team colour darkened 11% by
  // scaling all channels, which preserves the hue far better than washing it
  // toward navy. Bloom stays saturated and in the same colour family too.
  const base = scaleColor(rawBase, 0.89);
  const light = mixColor(rawBase, 0xf6fbff, 0.46);
  const glow = mixColor(rawBase, 0xffffff, 0.12);
  return { base, light, glow };
}

/**
 * Standard renders up to 2x device pixels. Low quality always drops below the
 * CSS-pixel grid (0.75x on a 1x display), so switching to low genuinely lowers
 * the renderer backing resolution instead of leaving 1x screens untouched.
 */
export const LOW_QUALITY_RESOLUTION_SCALE = 0.75;
export function qualityPixelRatio(devicePixelRatio: number, quality: QualityLevel): number {
  const dpr = Number.isFinite(devicePixelRatio) && devicePixelRatio > 0 ? devicePixelRatio : 1;
  if (quality === 'low') return Math.min(dpr, 1) * LOW_QUALITY_RESOLUTION_SCALE;
  return Math.min(dpr, 2);
}

/** Pooled canvas text resolution, kept in step with the board quality stop. */
export function qualityTextResolution(quality: QualityLevel): number {
  return quality === 'low' ? 1 : 2;
}

export const TILE_SIZE = 48;

// The board deliberately settles into a single neutral navy field. The DOM
// HUD keeps its own accents; the canvas no longer adds coloured fog washes or
// glowing frames behind the map.
export const CANVAS_BACKGROUND = 0x010308;
export const WORLD_EDGE_COLOR = 0x7897b5;
export const WORLD_OUTER_EDGE_COLOR = 0x3d5875;
export const WORLD_TICK_COLOR = 0x35506b;

// Three legible knowledge levels without inventing any hidden information:
// unseen fog is near-black, remembered terrain outside current sight is a
// cold, dark slate, and currently lit neutral ground is clearly lifted toward
// neutral gray-white. The gaps are intentionally much larger than the old
// plate pairs, so an empty known cell can never be mistaken for fog.
export const MAP_BACKGROUND = 0x02050a;
export const MAP_MINOR_GRID = 0x0c1825;
export const MAP_MAJOR_GRID = 0x162b3d;
export const NEUTRAL_PLATE = 0x3f4a56;
export const NEUTRAL_LANDMARK_PLATE = 0x4a5664;
export const MOUNTAIN_PLATE = 0x2c3c4d;
export const REMEMBERED_PLATE = 0x142438;
export const REMEMBERED_LANDMARK_PLATE = 0x182b40;
export const REMEMBERED_MOUNTAIN_PLATE = 0x101f30;
export const REMEMBERED_GLYPH_ALPHA = 0.42;
export const NEUTRAL_HAIRLINE_COLOR = 0x1b2531;
export const NEUTRAL_HAIRLINE_ALPHA = 0.3;

// Ocean = custom-map sea. It is passable and can be occupied by troops, but it
// is never territory: no fill, contour, income or self-emission. Both water
// states are a saturated teal-blue slab that sits clearly apart from gray land.
// Remembered sea stays colder and darker. Adjacent land bloom may softly reach
// visible water, but water never glows by itself.
export const OCEAN_PLATE = 0x176387;
export const REMEMBERED_OCEAN_PLATE = 0x0e3b55;
export const OCEAN_WAVE_COLOR = 0xa6deef;
export const OCEAN_REMEMBERED_WAVE_COLOR = 0x69b0c9;
export const OCEAN_WAVE_ALPHA = 0.64;
export const OCEAN_REMEMBERED_WAVE_ALPHA = 0.36;
export const OCEAN_WAVE_WIDTH = 1.55;

// Neutral = custom-map stationary garrison on ordinary land (never a city, no
// income, no owner, no bloom). Its indigo plate and steel shield stay distinct
// from warm City/Base icons, gray mountain slabs and teal Ocean.
export const NEUTRAL_GUARD_PLATE = 0x3b405d;
export const REMEMBERED_GUARD_PLATE = 0x1a2338;
export const GUARD_SHIELD_DARK = 0x293454;
export const GUARD_SHIELD_FILL = 0x7084bd;
export const GUARD_SHIELD_LIGHT = 0xeff2ff;
export const GUARD_SHIELD_OUTLINE = 0xc6d1f4;

export const BORDER_GUTTER_COLOR = 0x040b15;
export const BORDER_GUTTER_WIDTH = 5.2;
export const BORDER_WIDTH = 2;
export const BORDER_INSET = 2;

// Warm ivory/gold royal marks are deliberately independent of owner colours so
// a capital reads as a capital on every team and at overview/low quality.
export const BASE_IVORY = 0xfff3d2;
export const BASE_GOLD = 0xf2c86d;
export const BASE_SHADOW = 0x07101a;
export const BASE_RING_DARK = 0x050b12;

// Mountain / City palettes tuned against the lighter visible neutral slab.
export const MOUNTAIN_SHADE = 0x334a63;
export const MOUNTAIN_LIGHT = 0x8da5be;
export const MOUNTAIN_MID = 0x5c7591;
export const MOUNTAIN_SNOW = 0xf4f7fb;
export const MOUNTAIN_SNOW_SHADE = 0xc7d6e6;
export const MOUNTAIN_RIDGE = 0xe3edf8;
export const CITY_ACCENT_WARM = 0xf0cd88;
export const CITY_WINDOW_LIGHT = 0xfff2d2;
export const CITY_WINDOW_DARK = 0x061322;

// Full tile numerals stay readable until the view becomes a strategic overview.
export const NUMBER_LOD_HIDDEN_ZOOM = 0.44;
export const NUMBER_LOD_FULL_ZOOM = 0.6;
export const TOP5_LOD_FULL_ZOOM = 0.44;
export const TOP5_LOD_HIDDEN_ZOOM = 0.52;
export const OVERVIEW_GLYPH_START_ZOOM = 0.47;
export const OVERVIEW_GLYPH_END_ZOOM = 0.4;

/**
 * At or below this zoom the board permanently holds the simplified LOD that a
 * wide fast drag applies transiently: territory, contours and royal bases stay,
 * while terrain glyphs, effects, numerals and the top-five callouts are shed.
 * Above it the mid view shows city/terrain icons again, and numerals keep their
 * own NUMBER_LOD_* ramp on top.
 */
export const SIMPLIFIED_LOD_ZOOM = 0.34;

export type BoardLodTier = 'simplified' | 'terrain' | 'numbers';

/**
 * Pure LOD classification for a zoom value:
 *   simplified -> zoom <= SIMPLIFIED_LOD_ZOOM (no glyphs / numbers / top five)
 *   terrain    -> icons visible, numerals still hidden (below NUMBER_LOD_HIDDEN_ZOOM)
 *   numbers    -> numerals fading in / fully shown
 * A non-finite zoom is treated as fully detailed (never simplify blindly).
 */
export function boardLodTier(zoom: number): BoardLodTier {
  if (!Number.isFinite(zoom)) return 'numbers';
  if (zoom <= SIMPLIFIED_LOD_ZOOM) return 'simplified';
  if (zoom < NUMBER_LOD_HIDDEN_ZOOM) return 'terrain';
  return 'numbers';
}

/** Whether this zoom must hold the simplified drag LOD regardless of input. */
export function isSimplifiedZoom(zoom: number): boolean {
  return boardLodTier(zoom) === 'simplified';
}

/** 2% hysteresis keeps a wheel crossing from flapping the expensive redraw. */
export const SIMPLIFIED_LOD_EXIT_ZOOM = SIMPLIFIED_LOD_ZOOM + 0.02;

/** Stateful LOD latch: enter at <=0.34, leave only above 0.36. */
export function nextSimplifiedZoomLatch(held: boolean, zoom: number): boolean {
  if (!Number.isFinite(zoom)) return held;
  if (held) return zoom <= SIMPLIFIED_LOD_EXIT_ZOOM;
  return zoom <= SIMPLIFIED_LOD_ZOOM;
}
export const NUMBER_TIERS: ReadonlyArray<{ maxExclusive: number; fontSize: number; stroke: number }> = [
  { maxExclusive: 100, fontSize: 14, stroke: 1.15 },
  { maxExclusive: 1000, fontSize: 16, stroke: 1.25 },
  { maxExclusive: 10000, fontSize: 18, stroke: 1.35 },
  { maxExclusive: Number.POSITIVE_INFINITY, fontSize: 20.5, stroke: 1.5 },
];
export const NUMBER_STROKE_COLOR = 0x061322;
export const NUMBER_LABEL_Y_OFFSET = 0.4;
export const NUMBER_ON_ICON_Y = 15.5;
export const INTEL_NUMBER_FILL = 0xc6d7e8;
export const INTEL_NUMBER_STROKE = 0x081522;
export const INTEL_NUMBER_ALPHA = 0.58;
export const INTEL_NUMBER_FONT_SIZES = [14, 15, 14, 14] as const;

export const NEUTRAL_PALETTE: Palette = {
  base: 0x374554,
  light: 0xd5dee9,
  glow: 0x8ea1b4,
};

export const TERRITORY_INNER_SHADE_BANDS: ReadonlyArray<{ width: number; alpha: number }> = [
  { width: 24, alpha: 0.02 },
  { width: 16, alpha: 0.028 },
  { width: 8, alpha: 0.035 },
];
export const TERRITORY_INNER_SHADE_COLOR = 0x020813;
