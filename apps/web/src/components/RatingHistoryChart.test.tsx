import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import type { RatingHistoryPoint } from '@generals/protocol';
import {
  RATING_BAND_EDGES,
  RatingHistoryChart,
  buildRatingBands,
  buildSmoothPath,
  buildRatingTooltip,
  createMonotoneInterpolator,
  formatRatingTooltipLines,
  formatRatingTooltipSummary,
  monotoneTangents,
  nearestPointIndex,
  ratingBandLabel,
  ratingChartKeyTarget,
} from './RatingHistoryChart.js';
import { RATING_BANDS, getRatingPalette } from './ratingColors.js';

const css = readFileSync(
  fileURLToPath(new URL('../styles/auth-profile.css', import.meta.url)),
  'utf8',
);

function point(matchId: string, endedAt: number, ratingAfter: number, rank = 1): RatingHistoryPoint {
  return {
    matchId,
    endedAt,
    ratingAfter,
    ratingDelta: ratingAfter,
    rank,
  };
}

const POINTS: RatingHistoryPoint[] = [
  point('m-1', 1_700_000_000_000, 0),
  point('m-2', 1_700_000_100_000, 1),
  point('m-3', 1_700_000_200_000, 6.5, 2),
  point('m-4', 1_700_000_300_000, 21),
];

describe('rating 分带', () => {
  it('0 是灰色零宽标记；常规八档各一个色带，>16 一个动态带', () => {
    const bands = buildRatingBands(0, 18);
    expect(bands).toHaveLength(10);
    expect(bands[0]).toMatchObject({ from: 0, to: 0, tier: 'gray', label: '灰', colorName: '灰' });
    expect(bands[0]!.color).toBe(getRatingPalette(0).chartBg);

    const regular = bands.slice(1, 9);
    regular.forEach((band, index) => {
      const source = RATING_BANDS[index]!;
      expect(band).toMatchObject({
        tier: source.tier,
        label: source.label,
        colorName: source.colorName,
        color: source.raw,
        opacity: 0.12,
      });
      expect(band.from).toBe(source.lower);
      expect(band.to).toBe(source.upper);
    });
    expect(new Set(regular.map((band) => band.color)).size).toBe(8);

    const over = bands[9]!;
    expect(over).toMatchObject({ from: 16, to: 18, tier: 'over', label: '动态彩色', colorName: null });
    expect(over.color).toBe(getRatingPalette(16.5).chartBg);
    expect(over.color).toBe('#963AF2');
    expect(over.opacity).toBe(0.12);
  });

  it('导出九个主边界：每 2 分一档到 16，>16 动态', () => {
    expect(RATING_BAND_EDGES).toEqual([0, 2, 4, 6, 8, 10, 12, 14, 16]);
    expect(RATING_BANDS).toHaveLength(8);
  });

  it('每个色带标签用颜色名 + 2 分范围；>16 标为彩色', () => {
    const bands = buildRatingBands(0, 18);
    expect(ratingBandLabel(bands[0]!, 18)).toBe('0 灰');
    expect(ratingBandLabel(bands[1]!, 18)).toBe('翡翠绿 (0,2]');
    expect(ratingBandLabel(bands[4]!, 18)).toBe('深紫晶 (6,8]');
    expect(ratingBandLabel(bands[8]!, 18)).toBe('耀眼金 (14,16]');
    expect(ratingBandLabel(bands[9]!, 18)).toBe('>16 彩色');
  });

  it('八个常规档直接使用参考 raw 颜色', () => {
    const bands = buildRatingBands(0, 18);
    expect(bands[1]!.color).toBe('#2DDD7C');
    expect(bands[2]!.color).toBe('#16E0F3');
    expect(bands[3]!.color).toBe('#1C7EF5');
    expect(bands[4]!.color).toBe('#963AF2');
    expect(bands[5]!.color).toBe('#F435E1');
    expect(bands[6]!.color).toBe('#F62839');
    expect(bands[7]!.color).toBe('#F96521');
    expect(bands[8]!.color).toBe('#FAD233');
  });

  it('按可见范围裁剪并丢弃空带；0 以下才画灰色面积', () => {
    const low = buildRatingBands(0, 0.5);
    expect(low).toHaveLength(2);
    expect(low[0]).toMatchObject({ from: 0, to: 0, tier: 'gray' });
    expect(low[1]).toMatchObject({ tier: 'emerald', color: '#2DDD7C' });
    expect(low[1]!.from).toBe(0);
    expect(low[1]!.to).toBe(0.5);

    const across = buildRatingBands(3, 5);
    expect(across.map((band) => [band.tier, band.color, band.from, band.to])).toEqual([
      ['cyan', '#16E0F3', 3, 4],
      ['blue', '#1C7EF5', 4, 5],
    ]);

    const negative = buildRatingBands(-1, 2);
    expect(negative.map((band) => band.tier)).toEqual(['gray', 'emerald']);
    expect(negative[0]).toMatchObject({ from: -1, to: 0, tier: 'gray' });
    expect(ratingBandLabel(negative[0]!, 2)).toBe('≤0 灰');
    expect(negative[1]).toMatchObject({ from: 0, to: 2, tier: 'emerald' });

    const overOnly = buildRatingBands(16.5, 30);
    expect(overOnly).toHaveLength(1);
    expect(overOnly[0]).toMatchObject({ from: 16.5, to: 30, tier: 'over' });
  });
});
describe('单调三次插值', () => {
  it('keeps monotone data monotone and inside the data range', () => {
    const xs = [0, 1, 2, 3];
    const ys = [0, 1, 1, 5];
    const interpolate = createMonotoneInterpolator(xs, ys);
    let previous = interpolate(0);
    for (let step = 1; step <= 60; step += 1) {
      const value = interpolate((step / 60) * 3);
      expect(value).toBeGreaterThanOrEqual(previous - 1e-9);
      expect(value).toBeGreaterThanOrEqual(0);
      expect(value).toBeLessThanOrEqual(5);
      previous = value;
    }
    // The flat span stays flat instead of bulging towards the next jump.
    expect(interpolate(1.5)).toBeCloseTo(1, 9);
  });

  it('never overshoots a peak', () => {
    const interpolate = createMonotoneInterpolator([0, 1, 2], [0, 10, 0]);
    for (let step = 0; step <= 20; step += 1) {
      const value = interpolate(step / 10);
      expect(value).toBeGreaterThanOrEqual(-1e-9);
      expect(value).toBeLessThanOrEqual(10 + 1e-9);
    }
    expect(interpolate(1)).toBeCloseTo(10, 9);
  });

  it('keeps bezier control points inside their own span', () => {
    const xs = [0, 1, 2, 3];
    const ys = [0, 9, 1, 8];
    const tangents = monotoneTangents(xs, ys);
    for (let index = 0; index < xs.length - 1; index += 1) {
      const span = xs[index + 1]! - xs[index]!;
      const low = Math.min(ys[index]!, ys[index + 1]!);
      const high = Math.max(ys[index]!, ys[index + 1]!);
      const c1 = ys[index]! + (tangents[index]! * span) / 3;
      const c2 = ys[index + 1]! - (tangents[index + 1]! * span) / 3;
      expect(c1).toBeGreaterThanOrEqual(low - 1e-9);
      expect(c1).toBeLessThanOrEqual(high + 1e-9);
      expect(c2).toBeGreaterThanOrEqual(low - 1e-9);
      expect(c2).toBeLessThanOrEqual(high + 1e-9);
    }
  });

  it('builds a cubic path through every point', () => {
    const path = buildSmoothPath([
      { x: 0, y: 10 },
      { x: 10, y: 20 },
      { x: 20, y: 5 },
    ]);
    expect(path.startsWith('M 0 10')).toBe(true);
    expect(path.match(/C /g)).toHaveLength(2);
    expect(path).toContain('20 5');
    expect(buildSmoothPath([{ x: 4, y: 6 }])).toBe('M 4 6');
    expect(buildSmoothPath([])).toBe('');
  });
});

describe('RatingHistoryChart 渲染', () => {
  it('explains the empty state without drawing a chart', () => {
    const html = renderToStaticMarkup(<RatingHistoryChart points={[]} />);
    expect(html).toContain('还没有计分对局');
    expect(html).not.toContain('<svg');
  });

  it('draws a single node without a line for one rated match', () => {
    const html = renderToStaticMarkup(<RatingHistoryChart points={[POINTS[0]!]} />);
    expect(html).toContain('<svg');
    expect(html).toContain('只有 1 场计分对局');
    expect(html).not.toContain('rating-chart-line');
  });


  it('draws the 8 raw band fills, threshold edges, curve and compact legend', () => {
    const html = renderToStaticMarkup(<RatingHistoryChart points={POINTS} />);
    expect(html).toContain('rating-chart-line');
    for (const band of RATING_BANDS) {
      expect(html, `legend ${band.raw}`).toContain(`background:${band.raw}`);
      expect(html, `band fill ${band.raw}`).toContain(`fill="${band.raw}"`);
    }
    expect(html).toContain(getRatingPalette(0).chartBg);
    expect(html).toContain(`fill-opacity="${getRatingPalette(16.5).chartOpacity}"`);
    expect(html).toContain('rating-chart-band rating-chart-band-over');
    expect(html.match(/class="rating-chart-band"/g)).toHaveLength(8);
    expect(html.match(/class="rating-chart-node(?:\s|")/g)).toHaveLength(4);
    expect(html).toContain('rating-chart-legend');
    expect(html).toContain('每 2 分一档');
    expect(html).toContain('0 灰');
    for (const band of RATING_BANDS) {
      expect(html).toContain(`${band.colorName} (${band.lower},${band.upper}]`);
    }
    expect(html).toContain('&gt;16 彩色');
    expect(html).toContain('linear-gradient(90deg,');
    expect(html.match(/class="rating-chart-legend-item"/g)).toHaveLength(10);
    expect(html).not.toContain('rating-chart-legend-group');
    expect(html).not.toContain('较暗');
    expect(html).not.toContain('#0de995');
    expect(html).toContain('rating-chart-zero');
    expect(html).toMatch(/<text[^>]*>\d{2}:\d{2}<\/text>/);
  });

  it('uses the reference raw palette for nodes and animates >16 nodes with staggered delays', () => {
    const html = renderToStaticMarkup(
      <RatingHistoryChart
        points={[
          point('a', 1_700_000_000_000, 16),
          point('b', 1_700_000_100_000, 16.01),
          point('c', 1_700_000_200_000, 25),
          point('d', 1_700_000_300_000, 30),
        ]}
      />,
    );
    expect(getRatingPalette(16).identityColor).toBe('#FAD233');
    expect(getRatingPalette(16.01).identityColor).toBe('#963AF2');
    expect(html).toContain(`fill="${getRatingPalette(16).identityColor}"`);
    expect(html).toContain(`fill="${getRatingPalette(25).identityColor}"`);
    expect(html).toContain(`fill="${getRatingPalette(30).identityColor}"`);
    expect(html.match(/class="rating-chart-node rating-chart-node-over"/g)).toHaveLength(3);
    expect(html).toContain('animation-delay:-0.22s');
    expect(html).toContain('animation-delay:-0.44s');
    expect(html).toContain('rating-chart-band rating-chart-band-over');
    expect(html).toContain('&gt;16 彩色');
    expect(html).not.toContain('黑红');
  });
  it('removes the persistent endpoint value labels and native title tooltips', () => {
    const html = renderToStaticMarkup(<RatingHistoryChart points={POINTS} />);
    expect(html).not.toContain('rating-chart-value');
    expect(html).not.toContain('<title>');
    expect(html).not.toContain('>0.00<');
    expect(html).not.toContain('>21.00<');
  });

  it('renders a custom tooltip layer and a full-plot keyboard/pointer hit target', () => {
    const html = renderToStaticMarkup(<RatingHistoryChart points={POINTS} />);
    // Custom tooltip exists in the DOM (hidden until a point is selected).
    expect(html).toContain('role="tooltip"');
    expect(html).toContain('rating-chart-tooltip');
    expect(html).toContain('hidden=""');
    // One focusable slider covers the plot; 200 points are still one tab stop.
    expect(html).toContain('class="rating-chart-hit"');
    expect(html).toContain('role="slider"');
    expect(html).toContain('tabindex="0"');
    expect(html).toContain('aria-valuemax="4"');
    expect(html).toContain('aria-label="rating 曲线选点"');
    expect(html).toContain('aria-describedby');
    expect(html).toContain('aria-live="polite"');
    expect(html.match(/class="rating-chart-hit"/g)).toHaveLength(1);
  });

  it('ships the hit-band, tooltip, guide/halo and reduced-motion CSS', () => {
    expect(css).not.toContain('.rating-chart-value');
    expect(css).toContain('.rating-chart-hit');
    expect(css).toMatch(/\.rating-chart-hit\s*\{[^}]*left:\s*7\.2222%[^}]*width:\s*89\.7222%[^}]*height:\s*73\.913%/s);
    expect(css).toContain('.rating-chart-tooltip');
    expect(css).toContain('.rating-chart-guide');
    expect(css).toContain('.rating-chart-halo');
    expect(css).toMatch(/\.rating-chart-legend\s*\{[^}]*font-size:\s*11px/s);
    expect(css).toContain('.rating-chart-legend-order');
    expect(css).toContain('.player-label-over .player-label-letter');
    expect(css).toContain('@keyframes rating-over-letter');
    expect(css).toContain('.player-label-over .player-label-badge');
    expect(css).toContain('.rating-chart-band-over');
    expect(css).toContain('.rating-chart-node-over');
    expect(css).toContain('.rating-chart-legend-over');
    expect(css).toMatch(/@media \(prefers-reduced-motion: reduce\)/);
  });

  it('renders a grey zero baseline and node for a zero-rated player', () => {
    const html = renderToStaticMarkup(
      <RatingHistoryChart
        points={[point('zero-1', 1_700_000_000_000, 0), point('zero-2', 1_700_000_100_000, 0)]}
      />,
    );
    expect(html).toContain('0 灰');
    expect(html).toContain('rating-chart-zero');
    expect(html).toContain(`stroke="${getRatingPalette(0).chartBg}"`);
    expect(html).toContain(`fill="${getRatingPalette(0).identityColor}"`);
  });

  it('says so when the server capped the curve', () => {
    const html = renderToStaticMarkup(
      <RatingHistoryChart points={POINTS.slice(0, 2)} total={9} />,
    );
    expect(html).toContain('最近 2 场计分对局（共 9 场）');
  });
});

describe('rating 曲线选点', () => {
  it('picks the nearest x even with 200 tightly packed points', () => {
    const xs = Array.from({ length: 200 }, (_, index) => 62 + index * (626 / 199));
    expect(nearestPointIndex([], 10)).toBe(-1);
    expect(nearestPointIndex(xs, Number.NaN)).toBe(-1);
    expect(nearestPointIndex(xs, xs[0]! - 50)).toBe(0);
    expect(nearestPointIndex(xs, xs[199]! + 50)).toBe(199);
    for (let index = 0; index < 200; index += 17) {
      expect(nearestPointIndex(xs, xs[index]!)).toBe(index);
      if (index < 199) {
        const mid = (xs[index]! + xs[index + 1]!) / 2;
        expect(nearestPointIndex(xs, mid - 0.01)).toBe(index);
        expect(nearestPointIndex(xs, mid + 0.01)).toBe(index + 1);
      }
    }
    // Exact midpoints go to the older point, deterministically.
    expect(nearestPointIndex([0, 10], 5)).toBe(0);
  });

  it('handles ←/→/Home/End/Esc keyboard selection and ignores other keys', () => {
    expect(ratingChartKeyTarget('ArrowRight', null, 4)).toEqual({ handled: true, index: 0 });
    expect(ratingChartKeyTarget('ArrowLeft', null, 4)).toEqual({ handled: true, index: 3 });
    expect(ratingChartKeyTarget('ArrowRight', 2, 4)).toEqual({ handled: true, index: 3 });
    expect(ratingChartKeyTarget('ArrowRight', 3, 4)).toEqual({ handled: true, index: 3 });
    expect(ratingChartKeyTarget('ArrowLeft', 0, 4)).toEqual({ handled: true, index: 0 });
    expect(ratingChartKeyTarget('Home', 2, 4)).toEqual({ handled: true, index: 0 });
    expect(ratingChartKeyTarget('End', 0, 4)).toEqual({ handled: true, index: 3 });
    expect(ratingChartKeyTarget('Escape', 2, 4)).toEqual({ handled: true, index: null });
    expect(ratingChartKeyTarget('Tab', 2, 4)).toEqual({ handled: false, index: 2 });
    expect(ratingChartKeyTarget('ArrowRight', null, 0)).toEqual({ handled: false, index: null });
  });
});

describe('rating tooltip 数据', () => {
  it('reports date, rk and two-decimal rating for the selected point', () => {
    const data = buildRatingTooltip(POINTS, 2)!;
    expect(data.date).toMatch(/^\d{4}-\d{2}-\d{2}$/);
    expect(data.rank).toBe(2);
    expect(data.ratingAfter).toBe(6.5);
    const summary = formatRatingTooltipSummary(data);
    expect(summary).toContain(data.date);
    expect(summary).toContain('rk2');
    expect(summary).toContain('rating 6.50');
    expect(summary).toContain('较上一场 +5.50');
    expect(buildRatingTooltip(POINTS, -1)).toBeNull();
    expect(buildRatingTooltip(POINTS, 4)).toBeNull();
  });

  it('uses the true ratingAfter difference for the main delta, not ratingDelta', () => {
    const data = buildRatingTooltip(POINTS, 1)!;
    // POINTS[1] has ratingDelta 1 and ratingAfter 1 after a 0.00 point.
    expect(data.previousChange).toBe(1);
    expect(data.inviteEffect).toBeNull();
    expect(formatRatingTooltipLines(data)).toEqual([
      { kind: 'change', text: '较上一场 +1.00' },
    ]);
  });

  it('separates the invite-code effect from the match delta when it is visible', () => {
    const data = buildRatingTooltip(POINTS, 2)!;
    // previous ratingAfter 1 -> 6.5 is +5.50, but the server recorded +6.50:
    // the remaining -1.00 is the invite-code deduction.
    expect(data.previousChange).toBe(5.5);
    expect(data.ratingDelta).toBe(6.5);
    expect(data.inviteEffect).toBeCloseTo(-1, 10);
    expect(formatRatingTooltipLines(data)).toEqual([
      { kind: 'change', text: '较上一场 +5.50' },
      { kind: 'invite', text: '邀请码 -1.00' },
      { kind: 'match', text: '本场 +6.50' },
    ]);
  });

  it('hides sub-0.005 noise and shows the invite line from 0.005', () => {
    const base = point('base', 1_700_000_000_000, 5);
    const below = buildRatingTooltip(
      [base, { ...point('below', 1_700_000_100_000, 6.004), ratingDelta: 1 }],
      1,
    )!;
    expect(below.previousChange).toBeCloseTo(1.004, 10);
    expect(below.inviteEffect).toBeNull();
    expect(formatRatingTooltipLines(below)).toHaveLength(1);

    const at = buildRatingTooltip(
      [base, { ...point('at', 1_700_000_100_000, 6.005), ratingDelta: 1 }],
      1,
    )!;
    expect(at.inviteEffect).not.toBeNull();
    expect(formatRatingTooltipLines(at)).toEqual([
      { kind: 'change', text: '较上一场 +1.01' },
      { kind: 'invite', text: '邀请码 +0.01' },
      { kind: 'match', text: '本场 +1.00' },
    ]);
  });

  it('labels the first point as 首场, or 区间首点 when the curve is a capped window', () => {
    const first = buildRatingTooltip(POINTS, 0)!;
    expect(first.previousChange).toBeNull();
    expect(first.windowStart).toBe(false);
    expect(formatRatingTooltipLines(first)).toEqual([
      { kind: 'context', text: '首场' },
      { kind: 'match', text: '本场 ±0.00' },
    ]);

    const capped = buildRatingTooltip(POINTS, 0, 9)!;
    expect(capped.windowStart).toBe(true);
    expect(formatRatingTooltipLines(capped)).toEqual([
      { kind: 'context', text: '区间首点' },
      { kind: 'match', text: '本场 ±0.00' },
    ]);

    // A single point works too (and does not claim 首场 if it is a capped window).
    const single = buildRatingTooltip([point('only', 1_700_000_000_000, 2.5)], 0)!;
    expect(formatRatingTooltipLines(single)).toEqual([
      { kind: 'context', text: '首场' },
      { kind: 'match', text: '本场 +2.50' },
    ]);
    expect(formatRatingTooltipLines(buildRatingTooltip([point('only', 1_700_000_000_000, 2.5)], 0, 5)!)[0])
      .toEqual({ kind: 'context', text: '区间首点' });
  });

  it('rounds to two decimals and never prints -0.00', () => {
    const data = buildRatingTooltip(
      [
        point('prev', 1_700_000_000_000, 5),
        { ...point('now', 1_700_000_100_000, 4.999), ratingDelta: -0.001 },
      ],
      1,
    )!;
    const lines = formatRatingTooltipLines(data);
    expect(lines[0]).toEqual({ kind: 'change', text: '较上一场 ±0.00' });
    expect(lines.map((line) => line.text).join(' ')).not.toContain('-0.00');

    const rounded = buildRatingTooltip(
      [
        point('prev', 1_700_000_000_000, 5),
        { ...point('now', 1_700_000_100_000, 6.4949), ratingDelta: 6.5 },
      ],
      1,
    )!;
    expect(formatRatingTooltipLines(rounded).map((line) => line.text)).toEqual([
      '较上一场 +1.49',
      '邀请码 -5.01',
      '本场 +6.50',
    ]);
  });
});
