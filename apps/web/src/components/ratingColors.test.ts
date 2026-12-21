import { describe, expect, it } from 'vitest';
import {
  RATING_BANDS,
  RATING_BAND_EDGES,
  RATING_LIGHT_BG,
  RATING_OVER_BADGE_COLORS,
  RATING_OVER_NAME_COLORS,
  RATING_OVER_THRESHOLD,
  RATING_RAW_COLORS,
  contrastRatio,
  formatRating,
  getRatingPalette,
  ratingPaletteDescriptor,
  roundRating,
} from './ratingColors.js';

const EXPECTED = [
  ['emerald', '翡翠绿', 0, 2, '#2DDD7C'],
  ['cyan', '电光青', 2, 4, '#16E0F3'],
  ['blue', '极光蓝', 4, 6, '#1C7EF5'],
  ['violet', '深紫晶', 6, 8, '#963AF2'],
  ['magenta', '洋红', 8, 10, '#F435E1'],
  ['crimson', '猩红', 10, 12, '#F62839'],
  ['orange', '熔焰橙', 12, 14, '#F96521'],
  ['gold', '耀眼金', 14, 16, '#FAD233'],
] as const;

describe('rating 八档配色', () => {
  it('每 2 分一档，八档颜色严格按参考表', () => {
    expect(RATING_BAND_EDGES).toEqual([0, 2, 4, 6, 8, 10, 12, 14, 16]);
    expect(RATING_BANDS.map((band) => [band.tier, band.colorName, band.lower, band.upper, band.raw])).toEqual(EXPECTED);
    expect(RATING_RAW_COLORS).toEqual(EXPECTED.map((row) => row[4]));
    expect(RATING_OVER_THRESHOLD).toBe(16);
  });

  it('每档取档内值都返回该档 raw、可读名字色和白字 badge 底色', () => {
    for (const band of RATING_BANDS) {
      const palette = getRatingPalette((band.lower + band.upper) / 2);
      expect(palette.tier).toBe(band.tier);
      expect(palette.colorName).toBe(band.colorName);
      expect(palette.identityColor).toBe(band.raw);
      expect(palette.chartBg).toBe(band.raw);
      expect(palette.name).toBe(band.name);
      expect(palette.badgeBg).toBe(band.badgeBg);
      expect(palette.badgeText).toBe('#ffffff');
      expect(palette.badgeStar).toBe('#ffffff');
      expect(palette.badgeEdge).toBeNull();
      expect(palette.chartOpacity).toBe(0.12);
      expect(ratingPaletteDescriptor(palette)).toBe(`${band.colorName} ${band.label}`);
    }
  });

  it('边界是 (lower, upper]：每档上界属于本档，下界属于上一档', () => {
    for (const [index, band] of RATING_BANDS.entries()) {
      expect(getRatingPalette(band.upper).tier).toBe(band.tier);
      if (index > 0) expect(getRatingPalette(band.lower).tier).toBe(RATING_BANDS[index - 1]!.tier);
      if (index > 0) expect(getRatingPalette(band.lower + 0.01).tier).toBe(band.tier);
    }
    expect(getRatingPalette(16).tier).toBe('gold');
    expect(getRatingPalette(16.01).tier).toBe('over');
  });

  it('0、负数和非法值回退灰色；0 是唯一灰档', () => {
    for (const value of [0, -0.5, Number.NaN, Number.NEGATIVE_INFINITY]) {
      const palette = getRatingPalette(value);
      expect(palette.tier).toBe('gray');
      expect(palette.name).toBe('#5b636c');
      expect(palette.badgeBg).toBe('#5b636c');
      expect(palette.badgeText).toBe('#ffffff');
      expect(ratingPaletteDescriptor(palette)).toBe('0 灰');
    }
    expect(getRatingPalette(0.01).tier).toBe('emerald');
  });

  it('先 roundRating 再分档：1.999→2.00、2.004→2.00、2.005→2.01', () => {
    expect(roundRating(1.999)).toBe(2);
    expect(getRatingPalette(1.999).tier).toBe('emerald');
    expect(getRatingPalette(2.004).tier).toBe('emerald');
    expect(getRatingPalette(2.005).tier).toBe('cyan');
    expect(getRatingPalette(15.995).tier).toBe('gold');
    expect(getRatingPalette(16.005).tier).toBe('over');
    expect(formatRating(2.005)).toBe('2.01');
  });

  it('>16 统一动态彩色，不再按分数分档', () => {
    for (const value of [16.01, 17, 20, 25.5, 120]) {
      const palette = getRatingPalette(value);
      expect(palette.tier).toBe('over');
      expect(palette.colorName).toBeNull();
      expect(palette.name).toBe('#963af2');
      expect(palette.badgeBg).toBe('#963af2');
      expect(palette.badgeText).toBe('#ffffff');
      expect(palette.identityColor).toBe('#963AF2');
      expect(palette.chartBg).toBe('#963AF2');
      expect(ratingPaletteDescriptor(palette)).toBe('>16 动态彩色');
    }
  });

  it('18 个文本/badge 派生色都满足浅底与白字 4.5:1', () => {
    expect(RATING_OVER_NAME_COLORS).toHaveLength(8);
    expect(RATING_OVER_BADGE_COLORS).toHaveLength(8);
    for (const color of RATING_OVER_NAME_COLORS) {
      expect(contrastRatio(color, RATING_LIGHT_BG)).toBeGreaterThanOrEqual(4.5);
    }
    for (const color of RATING_OVER_BADGE_COLORS) {
      expect(contrastRatio(color, '#ffffff')).toBeGreaterThanOrEqual(4.5);
    }
    for (const band of RATING_BANDS) {
      expect(contrastRatio(band.name, RATING_LIGHT_BG)).toBeGreaterThanOrEqual(4.5);
      expect(contrastRatio(band.badgeBg, '#ffffff')).toBeGreaterThanOrEqual(4.5);
    }
  });

  it('参考 raw 颜色保持原样，不因白字规则被替换', () => {
    expect(RATING_RAW_COLORS).toEqual([
      '#2DDD7C', '#16E0F3', '#1C7EF5', '#963AF2',
      '#F435E1', '#F62839', '#F96521', '#FAD233',
    ]);
  });
});
