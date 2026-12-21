import { describe, expect, it } from 'vitest';
import {
  RATING_LIGHT_BG,
  contrastRatio,
  formatRating,
  formatRatingDelta,
  getRatingPalette,
  getWinRateColor,
  mixRatingColor,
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
    [20.01, 'blackred'],
    [120, 'blackred'],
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

  it('八个档位的主色互不相同', () => {
    const byTier = new Map<RatingTier, string>();
    for (const [rating, tier] of cases) {
      if (!byTier.has(tier)) byTier.set(tier, getRatingPalette(rating).name);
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
  it('badge 底色与名字主色一致，非黑红档首字同色、无描边', () => {
    for (const rating of [0, 0.5, 3, 7, 12, 15, 18]) {
      const palette = getRatingPalette(rating);
      expect(palette.badgeBg).toBe(palette.name);
      expect(palette.nameLead).toBe(palette.name);
      expect(palette.badgeEdge).toBeNull();
      expect(palette.badgeStar).toBe(palette.badgeText);
    }
  });

  it('>20 是黑红名：首字墨黑、红色部分与深红档最亮时同红', () => {
    const palette = getRatingPalette(20.5);
    const redEnd = getRatingPalette(20);
    expect(palette.tier).toBe('blackred');
    expect(palette.nameLead).toBe('#15171c');
    expect(palette.name).toBe(redEnd.name);
    expect(palette.name).toBe('#d52540');
    expect(palette.badgeBg).toBe(palette.name);
    expect(palette.badgeStar).toBe('#ffffff');
    expect(palette.badgeEdge).toBe('#15171c');
    expect(palette.badgeText).toBe('#ffffff');
  });

  it('曲线背景里的黑红档更黑更厚，和深红档明显区分', () => {
    const crimson = getRatingPalette(20);
    const blackred = getRatingPalette(20.5);
    expect(blackred.chartBg).not.toBe(crimson.chartBg);
    expect(blackred.chartOpacity).toBeGreaterThan(crimson.chartOpacity);
    const [r, g, b] = [1, 3, 5].map((offset) => parseInt(blackred.chartBg.slice(offset, offset + 2), 16));
    expect(Math.max(r!, g!, b!)).toBeLessThanOrEqual(0x40);
    expect(contrastRatio(blackred.chartBg, '#ffffff')).toBeGreaterThan(10);
  });

  it('同一档内用 smoothstep 两端慢中间快插值，名字颜色随评分渐进提亮', () => {
    expect(smoothstepUnit(0)).toBe(0);
    expect(smoothstepUnit(0.5)).toBe(0.5);
    expect(smoothstepUnit(1)).toBe(1);
    expect(smoothstepUnit(0.25)).toBeCloseTo(0.15625, 10);
    expect(mixRatingColor('#000000', '#ffffff', 0.5)).toBe('#808080');
    const lowOrange = getRatingPalette(10.1).name;
    const midOrange = getRatingPalette(11.5).name;
    const highOrange = getRatingPalette(13).name;
    expect(new Set([lowOrange, midOrange, highOrange]).size).toBe(3);
    expect(lowOrange).toBe(
      mixRatingColor('#4a2000', '#bd5000', smoothstepUnit(0.1 / 3)),
    );
    expect(highOrange).toBe('#bd5000');
  });

  it('同一档内的深墨色到高亮色有足够强的明暗跨度', () => {
    const spans: Array<[number, number]> = [
      [0.001, 1], // 青绿
      [1.001, 5], // 蓝
      [5.001, 10], // 紫
      [10.001, 13], // 橙
      [13.001, 16], // 偏红橙
      [16.001, 20], // 深红
    ];
    for (const [low, high] of spans) {
      const lowColor = getRatingPalette(low).name;
      const highColor = getRatingPalette(high).name;
      expect(
        contrastRatio(lowColor, highColor),
        `${lowColor} -> ${highColor}`,
      ).toBeGreaterThanOrEqual(2.5);
    }
  });

  it('亮色背景下名字与 badge 文字对比度都不低于 4.5:1', () => {
    const ratings = [
      0, 0.01, 0.5, 1, 1.01, 3, 5, 5.01, 7.5, 10, 10.01, 11.5, 13, 13.01,
      14.5, 16, 16.01, 18, 20, 20.01, 25, 42,
    ];
    for (const rating of ratings) {
      const palette = getRatingPalette(rating);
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
