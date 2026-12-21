import { describe, expect, it } from 'vitest';
import {
  RATING_BANDS,
  RATING_BAND_EDGES,
  RATING_LIGHT_BG,
  RATING_OVER_HUE_PER_RATING,
  RATING_OVER_HUE_START,
  RATING_OVER_LIGHTNESS,
  RATING_OVER_SATURATION,
  RATING_STEPS,
  RATING_STEP_BANDS,
  RATING_STEP_EDGES,
  RATING_STEP_LABELS,
  contrastRatio,
  formatRating,
  formatRatingDelta,
  getRatingPalette,
  getWinRateColor,
  ratingOverHue,
  ratingPaletteDescriptor,
  roundRating,
  type RatingStep,
  type RatingTier,
} from './ratingColors.js';
import {
  RATING_MAX,
  RATING_SURFACE_BG,
  RATING_WHITE,
  accessibleNameColor,
  hslToHex,
  whiteTextBadgeBg,
} from './ratingColorMath.js';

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

  it('0.01 是青绿较暗色且显示 0.01', () => {
    const palette = getRatingPalette(0.01);
    expect(palette.tier).toBe('teal');
    expect(palette.colorName).toBe('青绿');
    expect(palette.step).toBe('dimmer');
    expect(palette.stepLabel).toBe('较暗');
    expect(palette.identityColor).toBe('#04231f');
    expect(formatRating(0.01)).toBe('0.01');
  });
});

interface ExpectedBand {
  tier: RatingTier;
  label: string;
  colorName: string;
  lower: number;
  upper: number;
  dimmer: string;
  brighter: string;
}

/** 第十三轮六档端点；第十七轮只保留较暗 (from) / 较亮 (to) 两份颜色。 */
const EXPECTED_BANDS: ExpectedBand[] = [
  { tier: 'teal', label: '0–1', colorName: '青绿', lower: 0, upper: 1, dimmer: '#04231f', brighter: '#007d6f' },
  { tier: 'blue', label: '1–5', colorName: '蓝', lower: 1, upper: 5, dimmer: '#06164a', brighter: '#2a69d8' },
  { tier: 'purple', label: '5–10', colorName: '紫', lower: 5, upper: 10, dimmer: '#22055e', brighter: '#9540ee' },
  { tier: 'orange', label: '10–13', colorName: '橙', lower: 10, upper: 13, dimmer: '#4a2000', brighter: '#bd5000' },
  { tier: 'redorange', label: '13–16', colorName: '偏红橙', lower: 13, upper: 16, dimmer: '#5a1800', brighter: '#cf3d0d' },
  { tier: 'crimson', label: '16–20', colorName: '深红', lower: 16, upper: 20, dimmer: '#4a0610', brighter: '#d52540' },
];

describe('rating 六档两阶配色', () => {
  it('六档只保留第十三轮 from/to 两端点，没有额外的中点字段', () => {
    expect(RATING_BANDS).toEqual(EXPECTED_BANDS);
    for (const band of RATING_BANDS) {
      expect(Object.keys(band)).toEqual(['tier', 'label', 'colorName', 'lower', 'upper', 'dimmer', 'brighter']);
    }
    expect(RATING_BAND_EDGES).toEqual([0, 1, 5, 10, 13, 16, 20]);
    expect(RATING_MAX).toBe(20);
    expect(RATING_SURFACE_BG).toBe('#f7f9fa');
    expect(RATING_WHITE).toBe('#ffffff');
  });

  it('RATING_STEPS 只有较暗/较亮两项，标签为较暗/较亮', () => {
    expect(RATING_STEPS).toEqual(['dimmer', 'brighter']);
    expect(RATING_STEPS).toHaveLength(2);
    expect(Object.keys(RATING_STEP_LABELS)).toEqual(['dimmer', 'brighter']);
    expect(Object.values(RATING_STEP_LABELS)).toEqual(['较暗', '较亮']);
  });

  const STEPS: Array<[RatingStep, keyof Pick<ExpectedBand, 'dimmer' | 'brighter'>, string]> = [
    ['dimmer', 'dimmer', '较暗'],
    ['brighter', 'brighter', '较亮'],
  ];

  for (const band of EXPECTED_BANDS) {
    const span = band.upper - band.lower;
    const samples: Array<[RatingStep, number]> = [
      ['dimmer', roundRating(band.lower + span / 4)],
      ['brighter', roundRating(band.lower + (span * 3) / 4)],
    ];
    for (const [step, rating] of samples) {
      const expected = STEPS.find(([candidate]) => candidate === step)!;
      it(`${band.colorName} ${band.label} 的${expected[2]}色（rating ${rating}）`, () => {
        const palette = getRatingPalette(rating);
        expect(palette.tier).toBe(band.tier);
        expect(palette.label).toBe(band.label);
        expect(palette.colorName).toBe(band.colorName);
        expect(palette.step).toBe(step);
        expect(palette.stepLabel).toBe(expected[2]);
        const color = band[expected[1]];
        expect(palette.identityColor).toBe(color);
        expect(palette.name).toBe(color);
        expect(palette.nameLead).toBe(color);
        expect(palette.badgeBg).toBe(color);
        expect(palette.badgeText).toBe('#ffffff');
        expect(palette.badgeStar).toBe('#ffffff');
        expect(palette.badgeEdge).toBeNull();
        expect(palette.chartBg).toBe(color);
        expect(palette.chartOpacity).toBe(0.12);
      });
    }
  }

  it('12 个子带 = 六档 × 每档两份，颜色只为两端点，且互不相同', () => {
    expect(RATING_STEP_BANDS).toHaveLength(12);
    for (const band of RATING_BANDS) {
      const tint = RATING_STEP_BANDS.filter((stepBand) => stepBand.tier === band.tier);
      expect(tint).toHaveLength(2);
      expect(tint.map((stepBand) => stepBand.step)).toEqual([...RATING_STEPS]);
      expect(tint.map((stepBand) => stepBand.stepLabel)).toEqual(['较暗', '较亮']);
      expect(tint.map((stepBand) => stepBand.color)).toEqual([band.dimmer, band.brighter]);
      for (const stepBand of tint) {
        expect(stepBand.color).toBe(band[stepBand.step]);
        expect(stepBand.stepLabel).toBe(RATING_STEP_LABELS[stepBand.step]);
        expect(Object.keys(stepBand)).toEqual([
          'tier',
          'label',
          'colorName',
          'step',
          'stepLabel',
          'lower',
          'upper',
          'color',
        ]);
      }
    }
    const colors = RATING_STEP_BANDS.map((stepBand) => stepBand.color);
    expect(new Set(colors).size).toBe(12);
    expect(colors).toEqual(RATING_BANDS.flatMap((band) => [band.dimmer, band.brighter]));
    // 第十六轮的中点色不再出现在任何子带里。
    for (const midpoint of ['#025047', '#184091', '#5c23a6', '#843800', '#952b07', '#901628']) {
      expect(colors).not.toContain(midpoint);
    }
  });

  it('12 个子带由 13 个边界组成，每档在中点均分', () => {
    expect(RATING_STEP_EDGES).toHaveLength(13);
    expect(RATING_STEP_EDGES[0]).toBe(0);
    expect(RATING_STEP_EDGES[12]).toBe(20);
    expect(RATING_STEP_EDGES).toEqual([0, 0.5, 1, 3, 5, 7.5, 10, 11.5, 13, 14.5, 16, 18, 20]);
    for (const band of RATING_BANDS) {
      const span = band.upper - band.lower;
      const inside = RATING_STEP_EDGES.filter((edge) => edge >= band.lower && edge <= band.upper);
      expect(inside).toHaveLength(3);
      expect(inside[0]).toBeCloseTo(band.lower, 12);
      expect(inside[1]).toBeCloseTo(band.lower + span / 2, 12);
      expect(inside[2]).toBeCloseTo(band.upper, 12);
    }
    for (let index = 1; index < RATING_STEP_EDGES.length; index += 1) {
      expect(RATING_STEP_EDGES[index]!).toBeGreaterThan(RATING_STEP_EDGES[index - 1]!);
    }
  });

  it('两阶边界按区间均分：p < 0.5 较暗，p >= 0.5 较亮（中点归较亮）', () => {
    const boundaryCases: Array<[number, RatingTier, RatingStep, string]> = [
      [0.01, 'teal', 'dimmer', '#04231f'],
      [0.49, 'teal', 'dimmer', '#04231f'],
      [0.5, 'teal', 'brighter', '#007d6f'],
      [1, 'teal', 'brighter', '#007d6f'],
      [1.01, 'blue', 'dimmer', '#06164a'],
      [2.99, 'blue', 'dimmer', '#06164a'],
      [3, 'blue', 'brighter', '#2a69d8'],
      [5, 'blue', 'brighter', '#2a69d8'],
      [5.01, 'purple', 'dimmer', '#22055e'],
      [7.49, 'purple', 'dimmer', '#22055e'],
      [7.5, 'purple', 'brighter', '#9540ee'],
      [10, 'purple', 'brighter', '#9540ee'],
      [10.01, 'orange', 'dimmer', '#4a2000'],
      [11.49, 'orange', 'dimmer', '#4a2000'],
      [11.5, 'orange', 'brighter', '#bd5000'],
      [13, 'orange', 'brighter', '#bd5000'],
      [13.01, 'redorange', 'dimmer', '#5a1800'],
      [14.49, 'redorange', 'dimmer', '#5a1800'],
      [14.5, 'redorange', 'brighter', '#cf3d0d'],
      [16, 'redorange', 'brighter', '#cf3d0d'],
      [16.01, 'crimson', 'dimmer', '#4a0610'],
      [17.99, 'crimson', 'dimmer', '#4a0610'],
      [18, 'crimson', 'brighter', '#d52540'],
      [20, 'crimson', 'brighter', '#d52540'],
    ];
    for (const [rating, tier, step, color] of boundaryCases) {
      const palette = getRatingPalette(rating);
      expect(palette.tier, `tier at ${rating}`).toBe(tier);
      expect(palette.step, `step at ${rating}`).toBe(step);
      expect(palette.stepLabel, `stepLabel at ${rating}`).toBe(RATING_STEP_LABELS[step]);
      expect(palette.identityColor, `color at ${rating}`).toBe(color);
      expect(palette.name, `name at ${rating}`).toBe(color);
      expect(palette.nameLead, `nameLead at ${rating}`).toBe(color);
      expect(palette.badgeBg, `badgeBg at ${rating}`).toBe(color);
      expect(palette.chartBg, `chartBg at ${rating}`).toBe(color);
      expect(palette.badgeText, `badgeText at ${rating}`).toBe('#ffffff');
      expect(palette.badgeStar, `badgeStar at ${rating}`).toBe('#ffffff');
    }
  });

  it('12 个端点色对浅底 ≥4.59:1（四舍五入 4.60）、对白字 ≥4.85:1，badge 文字/星标固定白色', () => {
    for (const band of RATING_STEP_BANDS) {
      expect(contrastRatio(band.color, RATING_LIGHT_BG), `${band.color} on light`).toBeGreaterThanOrEqual(4.59);
      expect(contrastRatio(band.color, RATING_WHITE), `${band.color} on white`).toBeGreaterThanOrEqual(4.85);
      const palette = getRatingPalette(roundRating((band.lower + band.upper) / 2));
      expect(palette.step, `step at ${band.color}`).toBe(band.step);
      expect(palette.identityColor).toBe(band.color);
      expect(palette.name).toBe(band.color);
      expect(palette.nameLead).toBe(band.color);
      expect(palette.badgeBg).toBe(band.color);
      expect(palette.badgeText).toBe('#ffffff');
      expect(palette.badgeStar).toBe('#ffffff');
      expect(palette.badgeEdge).toBeNull();
      expect(palette.chartBg).toBe(band.color);
      expect(palette.chartOpacity).toBe(0.12);
      expect(contrastRatio(palette.name, RATING_LIGHT_BG)).toBeGreaterThanOrEqual(4.59);
      expect(contrastRatio(palette.badgeText, palette.badgeBg)).toBeGreaterThanOrEqual(4.85);
    }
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

describe('badge、名字与 >20 动态色相', () => {
  it('>20 走动态色相循环：tier over、不拆两份、名字与 badge 用可读派生', () => {
    const palette = getRatingPalette(20.5);
    const hue = ratingOverHue(20.5);
    expect(palette.tier).toBe('over');
    expect(palette.label).toBe('20+');
    expect(palette.colorName).toBeNull();
    expect(palette.step).toBeNull();
    expect(palette.stepLabel).toBeNull();
    expect(palette.nameLead).toBe(palette.name);
    expect(palette.badgeEdge).toBeNull();
    expect(palette.badgeText).toBe('#ffffff');
    expect(palette.badgeStar).toBe('#ffffff');
    expect(palette.identityColor).toBe(
      hslToHex(hue, RATING_OVER_SATURATION, RATING_OVER_LIGHTNESS),
    );
    expect(palette.name).toBe(
      accessibleNameColor(hue, RATING_OVER_SATURATION, RATING_OVER_LIGHTNESS),
    );
    expect(palette.badgeBg).toBe(
      whiteTextBadgeBg(hue, RATING_OVER_SATURATION, RATING_OVER_LIGHTNESS),
    );
    expect(palette.chartBg).toBe(palette.identityColor);
    expect(palette.identityColor).not.toBe(getRatingPalette(20).identityColor);
  });

  it('>20 曲线背景与节点用动态色，不透明度与普通档一致', () => {
    const crimson = getRatingPalette(20);
    const over = getRatingPalette(20.5);
    expect(over.chartBg).not.toBe(crimson.chartBg);
    expect(over.chartBg).toBe(over.identityColor);
    expect(over.chartOpacity).toBe(crimson.chartOpacity);
    expect(over.chartOpacity).toBe(0.12);
  });

  it('20.00 属于深红较亮色；20.01 起进入 >20 动态色相（hue 408.36 起步）', () => {
    const at20 = getRatingPalette(20);
    const above = getRatingPalette(20.01);
    expect(at20.tier).toBe('crimson');
    expect(at20.step).toBe('brighter');
    expect(at20.identityColor).toBe('#d52540');
    expect(above.tier).toBe('over');
    expect(above.step).toBeNull();
    expect(ratingOverHue(20.01)).toBeCloseTo(408.36, 10);
    expect(above.identityColor).toBe(hslToHex(408.36, 95, 59));
  });

  it('>20 每 +10 转一整圈：20.5/25/30 颜色不同，120 也有确定颜色', () => {
    const colors = [20.5, 25, 30].map((rating) => getRatingPalette(rating).identityColor);
    expect(new Set(colors).size).toBe(3);
    expect(getRatingPalette(20.5).identityColor).toBe(hslToHex(426, 95, 59));
    expect(getRatingPalette(25).identityColor).toBe(hslToHex(588, 95, 59));
    expect(getRatingPalette(30).identityColor).toBe(hslToHex(768, 95, 59));
    expect(RATING_OVER_HUE_START + (30 - 20) * RATING_OVER_HUE_PER_RATING).toBe(768);
    expect(ratingOverHue(30) - ratingOverHue(20)).toBe(360);
    for (const rating of [20.5, 25, 30, 120]) {
      const palette = getRatingPalette(rating);
      expect(palette.step).toBeNull();
      expect(palette.stepLabel).toBeNull();
      expect(palette.colorName).toBeNull();
    }
    const far = getRatingPalette(120);
    expect(far.tier).toBe('over');
    expect(far.identityColor).toMatch(/^#[0-9a-f]{6}$/);
    expect(far.name).toMatch(/^#[0-9a-f]{6}$/);
    expect(far.badgeBg).toMatch(/^#[0-9a-f]{6}$/);
    expect(contrastRatio(far.name, RATING_LIGHT_BG)).toBeGreaterThanOrEqual(4.5);
    expect(contrastRatio(far.badgeBg, '#ffffff')).toBeGreaterThanOrEqual(4.5);
  });

  it('分档与两阶都先按全站两位小数舍入', () => {
    expect(roundRating(1.005)).toBe(1.01);
    expect(roundRating(20.004)).toBe(20);
    expect(roundRating(20.005)).toBe(20.01);

    expect(getRatingPalette(1.005).tier).toBe('blue');
    expect(getRatingPalette(1.005).step).toBe('dimmer');
    expect(getRatingPalette(1.005).identityColor).toBe('#06164a');
    expect(getRatingPalette(20.004).tier).toBe('crimson');
    expect(getRatingPalette(20.004).step).toBe('brighter');
    expect(getRatingPalette(20.004).identityColor).toBe('#d52540');
    expect(getRatingPalette(20.005).tier).toBe('over');
    expect(getRatingPalette(20.005).identityColor).toBe(hslToHex(408.36, 95, 59));
    expect(getRatingPalette(0.004).tier).toBe('gray');
    expect(getRatingPalette(0.005).tier).toBe('teal');
    expect(getRatingPalette(0.005).step).toBe('dimmer');

    // 两阶边界也按舍入后的两位小数值判断；四舍五入后恰为中点归较亮。
    expect(getRatingPalette(0.494).step).toBe('dimmer');
    expect(getRatingPalette(0.495).step).toBe('brighter');
    expect(getRatingPalette(2.994).step).toBe('dimmer');
    expect(getRatingPalette(2.995).step).toBe('brighter');
    expect(getRatingPalette(7.494).step).toBe('dimmer');
    expect(getRatingPalette(7.495).step).toBe('brighter');
    expect(getRatingPalette(10.994).step).toBe('dimmer');
    expect(getRatingPalette(10.995).step).toBe('dimmer');
    expect(getRatingPalette(11.494).step).toBe('dimmer');
    expect(getRatingPalette(11.495).step).toBe('brighter');
    expect(getRatingPalette(14.494).step).toBe('dimmer');
    expect(getRatingPalette(14.495).step).toBe('brighter');
    expect(getRatingPalette(17.994).step).toBe('dimmer');
    expect(getRatingPalette(17.995).step).toBe('brighter');
  });

  it('>20 的色相也用 roundRating 后的值', () => {
    expect(getRatingPalette(20.014).tier).toBe('over');
    expect(getRatingPalette(20.014).identityColor).toBe(getRatingPalette(20.01).identityColor);
    expect(getRatingPalette(20.014).identityColor).toBe(hslToHex(408.36, 95, 59));
    expect(getRatingPalette(20.014).identityColor).not.toBe(hslToHex(408.504, 95, 59));
  });

  it('0 保持灰色，不拆两份；0.01 起进入青绿较暗色', () => {
    const zero = getRatingPalette(0);
    expect(zero.tier).toBe('gray');
    expect(zero.label).toBe('灰');
    expect(zero.colorName).toBe('灰');
    expect(zero.step).toBeNull();
    expect(zero.stepLabel).toBeNull();
    expect(zero.name).toBe('#5b636c');
    expect(zero.nameLead).toBe('#5b636c');
    expect(zero.badgeBg).toBe('#5b636c');
    expect(zero.badgeText).toBe('#ffffff');
    expect(zero.badgeStar).toBe('#ffffff');
    expect(zero.badgeEdge).toBeNull();
    expect(zero.identityColor).toBe('#5b636c');
    expect(zero.chartBg).toBe('#5b636c');
    expect(contrastRatio(zero.badgeText, zero.badgeBg)).toBeGreaterThanOrEqual(4.5);
    expect(getRatingPalette(0.01).identityColor).toBe('#04231f');
    expect(getRatingPalette(0.01).step).toBe('dimmer');
  });

  it('颜色名、两阶标签与中性范围标签并存', () => {
    const orange = getRatingPalette(10.5);
    expect(orange.label).toBe('10–13');
    expect(orange.label).not.toContain('橙');
    expect(orange.colorName).toBe('橙');
    expect(orange.step).toBe('dimmer');
    expect(orange.stepLabel).toBe('较暗');
    const orangeBright = getRatingPalette(11.5);
    expect(orangeBright.label).toBe('10–13');
    expect(orangeBright.colorName).toBe('橙');
    expect(orangeBright.step).toBe('brighter');
    expect(orangeBright.stepLabel).toBe('较亮');
    const crimson = getRatingPalette(18);
    expect(crimson.label).toBe('16–20');
    expect(crimson.colorName).toBe('深红');
    expect(crimson.stepLabel).toBe('较亮');
    expect(getRatingPalette(17.99).stepLabel).toBe('较暗');
    expect(getRatingPalette(20.5).label).toBe('20+');
    expect(getRatingPalette(20.5).stepLabel).toBeNull();
  });

  it('title 用短描述包含颜色族、范围与两阶', () => {
    expect(ratingPaletteDescriptor(getRatingPalette(0.25))).toBe('青绿 0–1 · 较暗');
    expect(ratingPaletteDescriptor(getRatingPalette(0.5))).toBe('青绿 0–1 · 较亮');
    expect(ratingPaletteDescriptor(getRatingPalette(10.5))).toBe('橙 10–13 · 较暗');
    expect(ratingPaletteDescriptor(getRatingPalette(11.5))).toBe('橙 10–13 · 较亮');
    expect(ratingPaletteDescriptor(getRatingPalette(20))).toBe('深红 16–20 · 较亮');
    expect(ratingPaletteDescriptor(getRatingPalette(0))).toBe('0 灰');
    expect(ratingPaletteDescriptor(getRatingPalette(20.5))).toBe('20+');
  });

  it('亮色背景下名字与 badge 文字对比度都不低于 4.5:1', () => {
    const ratings = [
      0, 0.01, 0.25, 0.49, 0.5, 0.75, 1, 1.01, 2, 2.99, 3, 4, 5, 5.01, 6.25, 7.49, 7.5, 8.75,
      10, 10.01, 10.75, 11.49, 11.5, 12.25, 13, 13.01, 13.75, 14.49, 14.5, 15.25, 16, 16.01, 17,
      17.99, 18, 19, 20, 20.01, 20.5, 25, 30, 42, 120,
    ];
    for (const rating of ratings) {
      const palette = getRatingPalette(rating);
      expect(palette.nameLead, `nameLead ${rating}`).toBe(palette.name);
      expect(palette.badgeText, `badgeText ${rating}`).toBe('#ffffff');
      expect(palette.badgeStar, `badgeStar ${rating}`).toBe('#ffffff');
      expect(palette.badgeEdge, `badgeEdge ${rating}`).toBeNull();
      expect(contrastRatio(palette.name, RATING_LIGHT_BG), `name ${rating}`).toBeGreaterThanOrEqual(4.5);
      expect(contrastRatio(palette.nameLead, RATING_LIGHT_BG), `nameLead ${rating}`).toBeGreaterThanOrEqual(4.5);
      expect(contrastRatio(palette.badgeText, palette.badgeBg), `badgeText ${rating}`).toBeGreaterThanOrEqual(4.5);
      expect(contrastRatio(palette.badgeStar, palette.badgeBg), `badgeStar ${rating}`).toBeGreaterThanOrEqual(4.5);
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
