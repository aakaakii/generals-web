import { describe, expect, it } from 'vitest';
import { cfSpectrumBadgeBg, cfSpectrumIdentity, cfSpectrumName, hslToHex } from './cfSpectrum.js';
import {
  RATING_LIGHT_BG,
  RATING_OVER_HUE_PER_RATING,
  RATING_OVER_HUE_START,
  RATING_OVER_LIGHTNESS,
  RATING_OVER_SATURATION,
  contrastRatio,
  formatRating,
  formatRatingDelta,
  getRatingPalette,
  getWinRateColor,
  mixRatingColor,
  ratingOverHue,
  smoothstepUnit,
  type RatingTier,
} from './ratingColors.js';

describe('rating 分档阈值', () => {
  const cases: Array<[number, RatingTier]> = [
    [-3, 'gray'],
    [0, 'gray'],
    [0.01, 'teal'],
    [1, 'teal'],
    [1.01, 'blue'],
    [5, 'blue'],
    [5.01, 'purple'],
    [10, 'purple'],
    [10.01, 'orange'],
    [13, 'orange'],
    [13.01, 'redorange'],
    [16, 'redorange'],
    [16.01, 'crimson'],
    [20, 'crimson'],
    [20.01, 'over'],
    [120, 'over'],
  ];

  it.each(cases)('rating %s 落在 %s 档', (rating, tier) => {
    expect(getRatingPalette(rating).tier).toBe(tier);
  });

  it('非法值按 0 处理', () => {
    expect(getRatingPalette(Number.NaN).tier).toBe('gray');
    expect(getRatingPalette(Number.POSITIVE_INFINITY).tier).toBe('gray');
  });

  it('0.01 是青绿且显示 0.01', () => {
    expect(getRatingPalette(0.01).tier).toBe('teal');
    expect(formatRating(0.01)).toBe('0.01');
  });

  it('八个档位的 identity 色互不相同', () => {
    const byTier = new Map<RatingTier, string>();
    for (const [rating, tier] of cases) {
      if (!byTier.has(tier)) byTier.set(tier, getRatingPalette(rating).identityColor);
    }
    expect(byTier.size).toBe(8);
    expect(new Set(byTier.values()).size).toBe(8);
  });
});

describe('rating 格式', () => {
  it('固定两位小数', () => {
    expect(formatRating(3.7)).toBe('3.70');
    expect(formatRating(0)).toBe('0.00');
    expect(formatRating(-0.001)).toBe('0.00');
    expect(formatRating(Number.NaN)).toBe('0.00');
    expect(formatRating(12.346)).toBe('12.35');
    expect(formatRating(1.005)).toBe('1.01');
    expect(formatRating(-0.004)).toBe('0.00');
  });

  it('增量带符号且两位小数', () => {
    expect(formatRatingDelta(0.35)).toBe('+0.35');
    expect(formatRatingDelta(-0.12)).toBe('-0.12');
    expect(formatRatingDelta(1.005)).toBe('+1.01');
    expect(formatRatingDelta(-1.005)).toBe('-1.01');
    expect(formatRatingDelta(0)).toBe('±0.00');
  });
});

describe('badge 与名字配色', () => {
  it('0–20 名字用可读深色，badge/图表用 CF Spectrum，首字同色、无描边', () => {
    for (const rating of [0, 0.5, 3, 7, 12, 15, 18]) {
      const palette = getRatingPalette(rating);
      expect(palette.nameLead).toBe(palette.name);
      expect(palette.badgeEdge).toBeNull();
      expect(palette.badgeText).toBe('#ffffff');
      expect(palette.badgeStar).toBe('#ffffff');
      expect(contrastRatio(palette.badgeText, palette.badgeBg)).toBeGreaterThanOrEqual(4.5);
      if (rating > 0) {
        const k = Math.round(rating * 100);
        expect(palette.identityColor).toBe(cfSpectrumIdentity(k));
        expect(palette.name).toBe(cfSpectrumName(k));
        expect(palette.badgeBg).toBe(cfSpectrumBadgeBg(k));
        expect(palette.chartBg).toBe(palette.identityColor);
      }
    }
  });

  it('>20 走动态色相循环：tier over、名字同色相可读深色、白字无描边', () => {
    const palette = getRatingPalette(20.5);
    expect(palette.tier).toBe('over');
    expect(palette.label).toBe('20+');
    expect(palette.nameLead).toBe(palette.name);
    expect(palette.badgeEdge).toBeNull();
    expect(palette.badgeText).toBe('#ffffff');
    expect(palette.badgeStar).toBe('#ffffff');
    expect(palette.identityColor).toBe(
      hslToHex(ratingOverHue(20.5), RATING_OVER_SATURATION, RATING_OVER_LIGHTNESS),
    );
    expect(palette.chartBg).toBe(palette.identityColor);
    expect(palette.identityColor).not.toBe('#d52540');
  });

  it('>20 曲线背景与节点用动态原色，不透明度与普通档一致', () => {
    const crimson = getRatingPalette(20);
    const over = getRatingPalette(20.5);
    expect(over.chartBg).not.toBe(crimson.chartBg);
    expect(over.chartBg).toBe(over.identityColor);
    expect(over.chartOpacity).toBe(crimson.chartOpacity);
    expect(over.chartOpacity).toBe(0.12);
  });

  it('20.00 与 20.01 连续：末桶 #f9d132 之后从 hue 408.36 起步', () => {
    const at20 = getRatingPalette(20);
    const above = getRatingPalette(20.01);
    expect(at20.tier).toBe('crimson');
    expect(at20.identityColor).toBe('#f9d132');
    expect(at20.identityColor).toBe(cfSpectrumIdentity(2000));
    expect(above.tier).toBe('over');
    expect(ratingOverHue(20.01)).toBeCloseTo(408.36, 10);
    expect(above.identityColor).toBe(hslToHex(408.36, 95, 59));
    const channels = (hex: string): number[] =>
      [1, 3, 5].map((offset) => parseInt(hex.slice(offset, offset + 2), 16));
    const before = channels(at20.identityColor);
    const after = channels(above.identityColor);
    for (let index = 0; index < 3; index += 1) {
      expect(Math.abs(before[index]! - after[index]!)).toBeLessThanOrEqual(2);
    }
  });

  it('>20 每 +10 转一整圈：20.5/25/30 颜色不同，120 也有确定颜色', () => {
    const colors = [20.5, 25, 30].map((rating) => getRatingPalette(rating).identityColor);
    expect(new Set(colors).size).toBe(3);
    expect(getRatingPalette(20.5).identityColor).toBe(hslToHex(426, 95, 59));
    expect(getRatingPalette(25).identityColor).toBe(hslToHex(588, 95, 59));
    expect(getRatingPalette(30).identityColor).toBe(hslToHex(768, 95, 59));
    expect(RATING_OVER_HUE_START + (30 - 20) * RATING_OVER_HUE_PER_RATING).toBe(768);
    expect(ratingOverHue(30) - ratingOverHue(20)).toBe(360);
    const far = getRatingPalette(120);
    expect(far.tier).toBe('over');
    expect(far.identityColor).toMatch(/^#[0-9a-f]{6}$/);
    expect(far.name).toMatch(/^#[0-9a-f]{6}$/);
    expect(far.badgeBg).toMatch(/^#[0-9a-f]{6}$/);
    expect(contrastRatio(far.name, RATING_LIGHT_BG)).toBeGreaterThanOrEqual(4.5);
    expect(contrastRatio(far.badgeBg, '#ffffff')).toBeGreaterThanOrEqual(4.5);
  });

  it('0–20 用 CF Spectrum 连续谱，同一档内 0.01 步进也换色', () => {
    expect(smoothstepUnit(0)).toBe(0);
    expect(smoothstepUnit(0.5)).toBe(0.5);
    expect(smoothstepUnit(1)).toBe(1);
    expect(smoothstepUnit(0.25)).toBeCloseTo(0.15625, 10);
    expect(mixRatingColor('#000000', '#ffffff', 0.5)).toBe('#808080');
    const lowOrange = getRatingPalette(10.1);
    const midOrange = getRatingPalette(11.5);
    const highOrange = getRatingPalette(13);
    expect(new Set([lowOrange.identityColor, midOrange.identityColor, highOrange.identityColor]).size).toBe(3);
    expect(lowOrange.identityColor).toBe(cfSpectrumIdentity(1010));
    expect(lowOrange.name).toBe(cfSpectrumName(1010));
    expect(highOrange.identityColor).toBe(cfSpectrumIdentity(1300));
    expect(getRatingPalette(10.1).identityColor).not.toBe(getRatingPalette(10.11).identityColor);
  });

  it('3 与 15 的红绿端明显不同，连续谱不再压成近似同色', () => {
    expect(getRatingPalette(3).identityColor).toBe('#0de995');
    expect(getRatingPalette(15).identityColor).toBe('#f52738');
    expect(getRatingPalette(3).tier).toBe('blue');
    expect(getRatingPalette(15).tier).toBe('redorange');
    expect(getRatingPalette(3).identityColor).not.toBe(getRatingPalette(15).identityColor);
  });

  it('分档与谱桶都先按全站两位小数舍入', () => {
    expect(getRatingPalette(1.005).tier).toBe('blue');
    expect(getRatingPalette(1.005).identityColor).toBe(cfSpectrumIdentity(101));
    expect(getRatingPalette(20.004).tier).toBe('crimson');
    expect(getRatingPalette(20.004).identityColor).toBe(cfSpectrumIdentity(2000));
    expect(getRatingPalette(20.005).tier).toBe('over');
    expect(getRatingPalette(20.005).identityColor).toBe(hslToHex(408.36, 95, 59));
    expect(getRatingPalette(0.004).tier).toBe('gray');
    expect(getRatingPalette(0.005).tier).toBe('teal');
  });

  it('>20 的色相也用 roundRating 后的值', () => {
    expect(getRatingPalette(20.014).tier).toBe('over');
    expect(getRatingPalette(20.014).identityColor).toBe(getRatingPalette(20.01).identityColor);
    expect(getRatingPalette(20.014).identityColor).toBe(hslToHex(408.36, 95, 59));
    expect(getRatingPalette(20.014).identityColor).not.toBe(hslToHex(408.504, 95, 59));
  });

  it('0 保持灰色，0.01 起进入连续谱', () => {
    expect(getRatingPalette(0).name).toBe('#5b636c');
    expect(getRatingPalette(0).badgeBg).toBe('#5b636c');
    expect(getRatingPalette(0).badgeText).toBe('#ffffff');
    expect(getRatingPalette(0).badgeStar).toBe('#ffffff');
    expect(getRatingPalette(0).badgeEdge).toBeNull();
    expect(contrastRatio(getRatingPalette(0).badgeText, getRatingPalette(0).badgeBg)).toBeGreaterThanOrEqual(4.5);
    expect(getRatingPalette(0.01).identityColor).toBe('#45d380');
  });

  it('连续谱的图例标签用范围，不再用会错位的旧颜色名', () => {
    expect(getRatingPalette(10.5).label).toBe('10–13');
    expect(getRatingPalette(10.5).label).not.toContain('橙');
    expect(getRatingPalette(18).label).toBe('16–20');
    expect(getRatingPalette(20.5).label).toBe('20+');
  });

  it('亮色背景下名字与 badge 文字对比度都不低于 4.5:1', () => {
    const ratings = [
      0, 0.01, 0.5, 1, 1.01, 3, 5, 5.01, 7.5, 10, 10.01, 11.5, 13, 13.01,
      14.5, 16, 16.01, 18, 20, 20.01, 20.5, 25, 30, 42, 120,
    ];
    for (const rating of ratings) {
      const palette = getRatingPalette(rating);
      expect(palette.nameLead).toBe(palette.name);
      expect(palette.badgeText).toBe('#ffffff');
      expect(palette.badgeStar).toBe('#ffffff');
      expect(palette.badgeEdge).toBeNull();
      expect(contrastRatio(palette.name, RATING_LIGHT_BG)).toBeGreaterThanOrEqual(4.5);
      expect(contrastRatio(palette.nameLead, RATING_LIGHT_BG)).toBeGreaterThanOrEqual(4.5);
      expect(contrastRatio(palette.badgeText, palette.badgeBg)).toBeGreaterThanOrEqual(4.5);
      expect(contrastRatio(palette.badgeStar, palette.badgeBg)).toBeGreaterThanOrEqual(4.5);
    }
  });
});

describe('win rate 配色', () => {
  it('uses separate cool semantic bands for empty, low, mid, and high win rates', () => {
    expect(getWinRateColor(0, 0)).toEqual({ band: 'empty', color: '#5b636c' });
    expect(getWinRateColor(4, 1).band).toBe('low');
    expect(getWinRateColor(2, 1).band).toBe('mid');
    expect(getWinRateColor(4, 3).band).toBe('high');
  });

  it('keeps all win-rate colours readable on the light profile surface', () => {
    for (const [games, wins] of [[0, 0], [10, 2], [10, 6], [10, 8]] as const) {
      expect(contrastRatio(getWinRateColor(games, wins).color, RATING_LIGHT_BG)).toBeGreaterThanOrEqual(4.5);
    }
  });
});
