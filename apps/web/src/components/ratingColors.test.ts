import { describe, expect, it } from 'vitest';
import {
  RATING_LIGHT_BG,
  contrastRatio,
  formatRating,
  formatRatingDelta,
  getRatingPalette,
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

  it('各档主色互不相同', () => {
    const colors = new Set(cases.map(([rating]) => getRatingPalette(rating).name));
    expect(colors.size).toBe(8);
  });
});

describe('rating 格式', () => {
  it('固定两位小数', () => {
    expect(formatRating(3.7)).toBe('3.70');
    expect(formatRating(0)).toBe('0.00');
    expect(formatRating(-0.001)).toBe('0.00');
    expect(formatRating(Number.NaN)).toBe('0.00');
    expect(formatRating(12.346)).toBe('12.35');
  });

  it('增量带符号且两位小数', () => {
    expect(formatRatingDelta(0.35)).toBe('+0.35');
    expect(formatRatingDelta(-0.12)).toBe('-0.12');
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

  it('>20 是黑红名：首字墨黑、其余深红、badge 深红底配黑星与黑边', () => {
    const palette = getRatingPalette(20.5);
    expect(palette.tier).toBe('blackred');
    expect(palette.nameLead).toBe('#15171c');
    expect(palette.name).toBe('#8f1220');
    expect(palette.badgeBg).toBe(palette.name);
    expect(palette.badgeStar).toBe('#15171c');
    expect(palette.badgeEdge).toBe('#15171c');
    expect(palette.badgeText).toBe('#ffffff');
  });

  it('亮色背景下名字与 badge 文字对比度都不低于 4.5:1', () => {
    const ratings = [0, 0.01, 0.5, 1, 1.01, 3.7, 5, 5.01, 8, 10, 10.01, 12, 13, 13.01, 15, 16, 16.01, 19, 20, 20.01, 42];
    for (const rating of ratings) {
      const palette = getRatingPalette(rating);
      expect(contrastRatio(palette.name, RATING_LIGHT_BG)).toBeGreaterThanOrEqual(4.5);
      expect(contrastRatio(palette.nameLead, RATING_LIGHT_BG)).toBeGreaterThanOrEqual(4.5);
      expect(contrastRatio(palette.badgeText, palette.badgeBg)).toBeGreaterThanOrEqual(4.5);
    }
  });
});
