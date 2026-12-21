import { describe, expect, it } from 'vitest';
import { BASE_COLOR_COUNT, PLAYER_COLORS } from '@generals/game-core';
import {
  BASE_COLOR_OPTIONS,
  baseColorHex,
  baseColorLabel,
  baseColorName,
  clampBaseColor,
} from './baseColors.js';

/**
 * Candidate spawn-group colors are a grouping key for map candidates, never a
 * player/tower color. They must stay muted ink/mineral tones that are clearly
 * distinguishable from all 16 player/tower colors.
 *
 * Measured on the current palette (sRGB → CIELAB D65, CIE76 + CIEDE2000):
 * - min CIEDE2000 candidate ↔ player: 17.57 (黛蓝 #35628c vs #6c4cff)
 * - min CIE76 candidate ↔ player: 24.52 (赭石 #8d5a36 vs #c49a6c)
 * - min CIEDE2000 candidate ↔ candidate: 12.12 (靛青 #3a3f70 vs 紫檀 #5c3764)
 * - min contrast of a candidate fill: 5.56 vs #ffffff, 4.74 vs map empty #efede6,
 *   5.09 vs the fixed ivory glyph ink #fff4dc
 * The thresholds below leave a small margin for harmless rounding/tuning.
 */
const MIN_PLAYER_DELTA_E_2000 = 16;
const MIN_PLAYER_DELTA_E_76 = 24;
const MIN_CANDIDATE_DELTA_E_2000 = 12;
const MIN_CANDIDATE_DELTA_E_76 = 15;
const MIN_FILL_CONTRAST = 4.5;
const MAX_CANDIDATE_CHROMA = 36;
const MAP_EMPTY = '#efede6';

type Lab = [number, number, number];
type Rgb = [number, number, number];

function hexToRgb(hex: string): Rgb {
  const match = /^#([0-9a-f]{6})$/i.exec(hex);
  if (!match) throw new Error(`Invalid hex color: ${hex}`);
  const value = parseInt(match[1]!, 16);
  return [((value >> 16) & 0xff) / 255, ((value >> 8) & 0xff) / 255, (value & 0xff) / 255];
}

function linearize(channel: number): number {
  return channel <= 0.04045 ? channel / 12.92 : ((channel + 0.055) / 1.055) ** 2.4;
}

function toLab(hex: string): Lab {
  const [r, g, b] = hexToRgb(hex).map(linearize) as Rgb;
  // sRGB → XYZ (D65), normalized by the reference white.
  const x = (0.4124564 * r + 0.3575761 * g + 0.1804375 * b) / 0.95047;
  const y = 0.2126729 * r + 0.7151522 * g + 0.072175 * b;
  const z = (0.0193339 * r + 0.119192 * g + 0.9503041 * b) / 1.08883;
  const epsilon = 216 / 24389;
  const kappa = 24389 / 27;
  const f = (t: number) => (t > epsilon ? Math.cbrt(t) : (kappa * t + 16) / 116);
  const fx = f(x);
  const fy = f(y);
  const fz = f(z);
  return [116 * fy - 16, 500 * (fx - fy), 200 * (fy - fz)];
}

function chroma([, a, b]: Lab): number {
  return Math.hypot(a, b);
}

function hueAngle([, a, b]: Lab): number {
  if (a === 0 && b === 0) return 0;
  return ((Math.atan2(b, a) * 180) / Math.PI + 360) % 360;
}

/** CIE76: plain Euclidean distance in CIELAB. */
function deltaE76(a: string, b: string): number {
  const [l1, a1, b1] = toLab(a);
  const [l2, a2, b2] = toLab(b);
  return Math.hypot(l1 - l2, a1 - a2, b1 - b2);
}

/** CIEDE2000 (Sharma et al. formulation) — perceptual color difference. */
function deltaE2000(first: string, second: string): number {
  const [l1, a1, b1] = toLab(first);
  const [l2, a2, b2] = toLab(second);
  const rad = Math.PI / 180;
  const c1 = Math.hypot(a1, b1);
  const c2 = Math.hypot(a2, b2);
  const cBar = (c1 + c2) / 2;
  const g = 0.5 * (1 - Math.sqrt(cBar ** 7 / (cBar ** 7 + 25 ** 7)));
  const a1p = (1 + g) * a1;
  const a2p = (1 + g) * a2;
  const c1p = Math.hypot(a1p, b1);
  const c2p = Math.hypot(a2p, b2);
  const h1p = ((Math.atan2(b1, a1p) * 180) / Math.PI + 360) % 360;
  const h2p = ((Math.atan2(b2, a2p) * 180) / Math.PI + 360) % 360;
  const dLp = l2 - l1;
  const dCp = c2p - c1p;
  let dhp = 0;
  if (c1p * c2p !== 0) {
    dhp = h2p - h1p;
    if (dhp > 180) dhp -= 360;
    else if (dhp < -180) dhp += 360;
  }
  const dHp = 2 * Math.sqrt(c1p * c2p) * Math.sin((dhp / 2) * rad);
  const lBarP = (l1 + l2) / 2;
  const cBarP = (c1p + c2p) / 2;
  let hBarP = h1p + h2p;
  if (c1p * c2p !== 0) {
    if (Math.abs(h1p - h2p) <= 180) hBarP = (h1p + h2p) / 2;
    else if (h1p + h2p < 360) hBarP = (h1p + h2p + 360) / 2;
    else hBarP = (h1p + h2p - 360) / 2;
  }
  const t =
    1 -
    0.17 * Math.cos((hBarP - 30) * rad) +
    0.24 * Math.cos(2 * hBarP * rad) +
    0.32 * Math.cos((3 * hBarP + 6) * rad) -
    0.2 * Math.cos((4 * hBarP - 63) * rad);
  const dTheta = 30 * Math.exp(-(((hBarP - 275) / 25) ** 2));
  const rc = 2 * Math.sqrt(cBarP ** 7 / (cBarP ** 7 + 25 ** 7));
  const sl = 1 + (0.015 * (lBarP - 50) ** 2) / Math.sqrt(20 + (lBarP - 50) ** 2);
  const sc = 1 + 0.045 * cBarP;
  const sh = 1 + 0.015 * cBarP * t;
  const rt = -Math.sin(2 * dTheta * rad) * rc;
  return Math.sqrt(
    (dLp / sl) ** 2 + (dCp / sc) ** 2 + (dHp / sh) ** 2 + rt * (dCp / sc) * (dHp / sh),
  );
}

function relativeLuminance(hex: string): number {
  const [r, g, b] = hexToRgb(hex).map(linearize) as Rgb;
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

function contrastRatio(first: string, second: string): number {
  const l1 = relativeLuminance(first);
  const l2 = relativeLuminance(second);
  return (Math.max(l1, l2) + 0.05) / (Math.min(l1, l2) + 0.05);
}

const candidates = BASE_COLOR_OPTIONS.map((option) => option.color);

describe('candidate spawn-group palette', () => {
  it('keeps exactly nine ids 0..8 with unique, valid hex colors and stable hue families', () => {
    expect(BASE_COLOR_COUNT).toBe(8);
    expect(BASE_COLOR_OPTIONS.map((option) => option.id)).toEqual([0, 1, 2, 3, 4, 5, 6, 7, 8]);
    expect(new Set(candidates).size).toBe(9);
    for (const option of BASE_COLOR_OPTIONS) {
      expect(option.color).toMatch(/^#[0-9a-f]{6}$/);
      expect(option.label.length).toBeGreaterThan(0);
      expect(option.name.length).toBeGreaterThan(0);
    }

    // 0 = ungrouped legacy yellow/gold; 1..8 keep the red → orange → green →
    // cyan → blue → indigo → purple → rose hue order, only darker/greyer.
    const hueWindows: Array<[number, number]> = [
      [75, 105], // 古金
      [20, 45], // 朱砂 / 红
      [45, 75], // 赭石 / 橙
      [110, 160], // 苔绿 / 绿
      [180, 235], // 石青 / 青
      [240, 280], // 黛蓝 / 蓝
      [280, 310], // 靛青 / 靛
      [310, 340], // 紫檀 / 紫
      [340, 360], // 胭脂 / 玫 (wraps through 0°)
    ];
    for (const [index, [low, high]] of hueWindows.entries()) {
      const hue = hueAngle(toLab(candidates[index]!));
      expect(hue, `${BASE_COLOR_OPTIONS[index]!.name} hue`).toBeGreaterThanOrEqual(low);
      expect(hue, `${BASE_COLOR_OPTIONS[index]!.name} hue`).toBeLessThanOrEqual(high);
    }
    expect(hueAngle(toLab(candidates[0]!))).toBeLessThan(110);
    expect(baseColorLabel(0)).toBe('不分组');
    expect(baseColorName(0)).toBe('古金');
  });

  it('never equals a player/tower color and keeps a perceptual distance from all 16', () => {
    expect(PLAYER_COLORS).toHaveLength(16);
    expect(new Set(PLAYER_COLORS).size).toBe(16);
    for (const candidate of candidates) {
      expect(PLAYER_COLORS).not.toContain(candidate);
      for (const player of PLAYER_COLORS) {
        expect(
          deltaE2000(candidate, player),
          `${candidate} vs player ${player} (CIEDE2000)`,
        ).toBeGreaterThanOrEqual(MIN_PLAYER_DELTA_E_2000);
        expect(
          deltaE76(candidate, player),
          `${candidate} vs player ${player} (CIE76)`,
        ).toBeGreaterThanOrEqual(MIN_PLAYER_DELTA_E_76);
      }
    }
  });

  it('keeps candidate groups distinguishable from each other', () => {
    for (let i = 0; i < candidates.length; i += 1) {
      for (let j = i + 1; j < candidates.length; j += 1) {
        expect(
          deltaE2000(candidates[i]!, candidates[j]!),
          `${BASE_COLOR_OPTIONS[i]!.name} vs ${BASE_COLOR_OPTIONS[j]!.name} (CIEDE2000)`,
        ).toBeGreaterThanOrEqual(MIN_CANDIDATE_DELTA_E_2000);
        expect(
          deltaE76(candidates[i]!, candidates[j]!),
          `${BASE_COLOR_OPTIONS[i]!.name} vs ${BASE_COLOR_OPTIONS[j]!.name} (CIE76)`,
        ).toBeGreaterThanOrEqual(MIN_CANDIDATE_DELTA_E_76);
      }
    }
  });

  it('stays darker and more muted than the player/tower palette', () => {
    const playerLabs = PLAYER_COLORS.map(toLab);
    const darkestPlayerLightness = Math.min(...playerLabs.map((lab) => lab[0]));
    for (const option of BASE_COLOR_OPTIONS) {
      const lab = toLab(option.color);
      expect(lab[0], `${option.name} lightness`).toBeLessThan(darkestPlayerLightness);
      expect(chroma(lab), `${option.name} chroma`).toBeLessThanOrEqual(MAX_CANDIDATE_CHROMA);
    }
  });

  it('stays readable as a small fill on the light UI and the light map ground', () => {
    for (const option of BASE_COLOR_OPTIONS) {
      expect(contrastRatio(option.color, '#ffffff'), `${option.name} on white UI`).toBeGreaterThanOrEqual(
        MIN_FILL_CONTRAST,
      );
      expect(contrastRatio(option.color, MAP_EMPTY), `${option.name} on map empty`).toBeGreaterThanOrEqual(
        MIN_FILL_CONTRAST,
      );
      // The editor crown swatch, the ungrouped "无" glyph and the canvas crown
      // keyline use this fixed ivory ink on every candidate fill.
      expect(contrastRatio(option.color, '#fff4dc'), `${option.name} under ivory ink`).toBeGreaterThanOrEqual(
        MIN_FILL_CONTRAST,
      );
    }
  });

  it('keeps baseColorHex / baseColorName in sync with the option table and clamps out-of-range ids', () => {
    for (const option of BASE_COLOR_OPTIONS) {
      expect(baseColorHex(option.id)).toBe(option.color);
      expect(baseColorName(option.id)).toBe(option.name);
      expect(baseColorLabel(option.id)).toBe(option.label);
    }
    expect(baseColorHex(99)).toBe(BASE_COLOR_OPTIONS[BASE_COLOR_COUNT]!.color);
    expect(baseColorHex(-3)).toBe(BASE_COLOR_OPTIONS[0]!.color);
    expect(baseColorHex(Number.NaN)).toBe(BASE_COLOR_OPTIONS[0]!.color);
    expect(baseColorName(99)).toBe(BASE_COLOR_OPTIONS[BASE_COLOR_COUNT]!.name);
    expect(clampBaseColor(3.9)).toBe(3);
  });
});
