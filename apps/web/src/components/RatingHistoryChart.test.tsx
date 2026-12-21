import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import type { RatingHistoryPoint } from '@generals/protocol';
import {
  RATING_BAND_EDGES,
  RATING_STEP_EDGES,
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
import {
  RATING_BANDS,
  RATING_STEPS,
  RATING_STEP_BANDS,
  getRatingPalette,
} from './ratingColors.js';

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
  it('keeps the zero-rated point grey and splits each regular tier into 12 sub-bands', () => {
    const bands = buildRatingBands(0, 21);
    expect(bands).toHaveLength(14);

    // Rating 0 belongs to the grey band; it is a zero-width marker at y=0
    // rather than being folded into the teal background.
    expect(bands[0]).toMatchObject({
      from: 0,
      to: 0,
      tier: 'gray',
      label: '灰',
      colorName: '灰',
      step: null,
      stepLabel: null,
    });
    expect(bands[0]!.color).toBe(getRatingPalette(0).chartBg);

    const regular = bands.slice(1, 13);
    expect(regular).toHaveLength(12);
    regular.forEach((band, index) => {
      const stepBand = RATING_STEP_BANDS[index]!;
      expect(band.tier).toBe(stepBand.tier);
      expect(band.label).toBe(stepBand.label);
      expect(band.colorName).toBe(stepBand.colorName);
      expect(band.step).toBe(stepBand.step);
      expect(band.stepLabel).toBe(stepBand.stepLabel);
      expect(band.color).toBe(stepBand.color);
      expect(band.from).toBeCloseTo(stepBand.lower, 12);
      expect(band.to).toBeCloseTo(stepBand.upper, 12);
      expect(band.opacity).toBe(0.12);
    });
    expect(new Set(regular.map((band) => band.color)).size).toBe(12);

    for (const main of RATING_BANDS) {
      const tint = regular.filter((band) => band.tier === main.tier);
      expect(tint).toHaveLength(2);
      expect(tint.map((band) => band.step)).toEqual([...RATING_STEPS]);
      expect(tint.map((band) => band.stepLabel)).toEqual(['较暗', '较亮']);
      expect(tint.map((band) => band.color)).toEqual([main.dimmer, main.brighter]);
    }

    const over = bands[bands.length - 1]!;
    expect(over).toMatchObject({
      from: 20,
      to: 21,
      tier: 'over',
      label: '20+',
      colorName: null,
      step: null,
      stepLabel: null,
    });
    expect(over.color).toBe(getRatingPalette(20.5).chartBg);
    expect(over.color).not.toBe(getRatingPalette(20).chartBg);
    expect(over.opacity).toBe(0.12);
  });

  it('exports the seven major edges and the 13 sub-band edges', () => {
    expect(RATING_BAND_EDGES).toEqual([0, 1, 5, 10, 13, 16, 20]);
    expect(RATING_STEP_EDGES).toHaveLength(13);
    expect(RATING_STEP_EDGES[0]).toBe(0);
    expect(RATING_STEP_EDGES[12]).toBe(20);
    expect(RATING_STEP_EDGES).toEqual([...RATING_STEP_BANDS.map((band) => band.lower), 20]);
  });

  it('labels each sub-band with its colour family, interval and step', () => {
    const bands = buildRatingBands(0, 23);
    expect(bands).toHaveLength(14);
    expect(ratingBandLabel(bands[0]!, 23)).toBe('0 灰');
    expect(ratingBandLabel(bands[1]!, 23)).toBe('青绿 (0,1] · 较暗');
    expect(ratingBandLabel(bands[2]!, 23)).toBe('青绿 (0,1] · 较亮');
    expect(ratingBandLabel(bands[3]!, 23)).toBe('蓝 (1,5] · 较暗');
    expect(ratingBandLabel(bands[4]!, 23)).toBe('蓝 (1,5] · 较亮');
    expect(ratingBandLabel(bands[9]!, 23)).toBe('偏红橙 (13,16] · 较暗');
    expect(ratingBandLabel(bands[10]!, 23)).toBe('偏红橙 (13,16] · 较亮');
    expect(ratingBandLabel(bands[12]!, 23)).toBe('深红 (16,20] · 较亮');
    expect(ratingBandLabel(bands[13]!, 23)).toBe('>20 彩色');
    for (const [index, stepBand] of RATING_STEP_BANDS.entries()) {
      const label = ratingBandLabel(bands[index + 1]!, 23);
      expect(label).toContain(stepBand.colorName);
      expect(label).toContain(stepBand.stepLabel);
    }
  });

  it('uses the palette colour of each of the 12 sub-bands', () => {
    const bands = buildRatingBands(0, 21);
    expect(bands[1]!.color).toBe(getRatingPalette(0.25).chartBg);
    expect(bands[1]!.color).toBe('#04231f');
    expect(bands[2]!.color).toBe(getRatingPalette(0.75).chartBg);
    expect(bands[2]!.color).toBe('#007d6f');
    expect(bands[6]!.color).toBe(getRatingPalette(8.75).chartBg);
    expect(bands[6]!.color).toBe('#9540ee');
    expect(bands[8]!.color).toBe(getRatingPalette(12.25).chartBg);
    expect(bands[8]!.color).toBe('#bd5000');
    expect(bands[12]!.color).toBe(getRatingPalette(19).chartBg);
    expect(bands[12]!.color).toBe('#d52540');
    expect(bands[13]!.color).toBe(getRatingPalette(20.5).chartBg);
    expect(bands[13]!.color).not.toBe(getRatingPalette(20).chartBg);
    expect(bands[13]!.opacity).toBe(bands[12]!.opacity);
    expect(bands[13]!.opacity).toBe(0.12);
  });

  it('clips the 12 sub-bands to the visible range and drops empty ones', () => {
    const low = buildRatingBands(0, 0.5);
    expect(low).toHaveLength(2);
    expect(low[0]).toMatchObject({ from: 0, to: 0, tier: 'gray' });
    expect(low[1]).toMatchObject({ tier: 'teal', step: 'dimmer', color: '#04231f' });
    expect(low[1]!.from).toBe(0);
    expect(low[1]!.to).toBe(0.5);

    const across = buildRatingBands(2.5, 4.5);
    expect(across.map((band) => [band.tier, band.step, band.color])).toEqual([
      ['blue', 'dimmer', '#06164a'],
      ['blue', 'brighter', '#2a69d8'],
    ]);
    expect(across[0]!.from).toBe(2.5);
    expect(across[0]!.to).toBe(3);
    expect(across[1]!.from).toBe(3);
    expect(across[1]!.to).toBe(4.5);

    const mid = buildRatingBands(3, 4);
    expect(mid.map((band) => [band.tier, band.step, band.color])).toEqual([
      ['blue', 'brighter', '#2a69d8'],
    ]);
    expect(mid[0]!.from).toBe(3);
    expect(mid[0]!.to).toBe(4);

    // Only a domain that actually extends below zero gets a grey area; its
    // label stays ≤0 grey rather than claiming (0, 1] is grey.
    const negative = buildRatingBands(-1, 2);
    expect(negative.map((band) => band.step)).toEqual([
      null,
      'dimmer',
      'brighter',
      'dimmer',
    ]);
    expect(negative[0]).toMatchObject({ from: -1, to: 0, tier: 'gray' });
    expect(ratingBandLabel(negative[0]!, 2)).toBe('≤0 灰');
    expect(ratingBandLabel(negative[1]!, 2)).toBe('青绿 (0,1] · 较暗');
    expect(ratingBandLabel(negative[2]!, 2)).toBe('青绿 (0,1] · 较亮');
    expect(negative[negative.length - 1]).toMatchObject({ tier: 'blue', step: 'dimmer', from: 1, to: 2 });

    // Domains entirely above 20 keep only the dynamic over band.
    const overOnly = buildRatingBands(20.5, 30);
    expect(overOnly).toHaveLength(1);
    expect(overOnly[0]).toMatchObject({ from: 20.5, to: 30, tier: 'over', step: null });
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

  it('draws the 12 sub-band fills, threshold edges, the curve, and first/last hints', () => {
    const html = renderToStaticMarkup(<RatingHistoryChart points={POINTS} />);
    expect(html).toContain('rating-chart-line');
    // Every one of the 12 endpoint colours is used by the legend and by a drawn band.
    for (const band of RATING_STEP_BANDS) {
      expect(html, `legend ${band.color}`).toContain(`background:${band.color}`);
      expect(html, `band fill ${band.color}`).toContain(`fill="${band.color}"`);
    }
    expect(html).toContain(getRatingPalette(0).chartBg);
    expect(html).toContain(getRatingPalette(0).identityColor);
    expect(html).toContain(getRatingPalette(20.5).chartBg);
    expect(html).toContain(`fill-opacity="${getRatingPalette(20.5).chartOpacity}"`);
    expect(html).toContain(`fill="${getRatingPalette(21).identityColor}"`);
    // 12 regular sub-band rects + one dynamic >20 rect; grey is a zero-width line.
    expect(html.match(/class="rating-chart-band"/g)).toHaveLength(13);
    expect(html).toContain('>20<');
    expect(html).toContain('4 场计分对局');
    expect(html.match(/rating-chart-node/g)).toHaveLength(4);
    expect(html).toContain('rating-chart-legend');

    // Compact grouped legend: one interval label + two adjacent swatches per tier.
    expect(html).toContain('每档 较暗 → 较亮');
    expect(html).toContain('0 灰');
    for (const band of RATING_BANDS) {
      expect(html).toContain(`${band.colorName} (${band.lower},${band.upper}]`);
    }
    expect(html).toContain('&gt;20 彩色');
    expect(html.match(/class="rating-chart-legend-group"/g)).toHaveLength(6);
    expect(html.match(/data-step="dimmer"/g)).toHaveLength(6);
    expect(html.match(/data-step="brighter"/g)).toHaveLength(6);
    expect(html.match(/data-step=/g)).toHaveLength(12);
    expect([
      ...new Set([...html.matchAll(/data-step="([^"]+)"/g)].map((match) => match[1])),
    ]).toEqual(['dimmer', 'brighter']);
    for (const band of RATING_BANDS) {
      for (const [label, name] of [['较暗', 'dimmer'], ['较亮', 'brighter']] as const) {
        const description = `${band.colorName} (${band.lower},${band.upper}] · ${label}`;
        expect(html, `legend ${name} title`).toContain(`title="${description}"`);
        expect(html, `legend ${name} aria-label`).toContain(`aria-label="${description}"`);
      }
    }
    expect(html).toContain('title="青绿 (0,1] · 较暗"');
    expect(html).toContain('title="深红 (16,20] · 较亮"');
    expect(html).not.toContain('#025047');
    expect(html).toContain('linear-gradient(90deg,');
    expect(html).not.toContain('#0de995');
    expect(html).not.toContain('黑红');
    // Rating 0 is grey: both the legend and a visible zero baseline say so.
    expect(html).toContain('rating-chart-zero');
    // Same-day matches show readable HH:mm endpoints instead of identical dates.
    expect(html).toMatch(/<text[^>]*>\d{2}:\d{2}<\/text>/);
  });

  it('uses dynamic >20 identity colours for curve nodes and the over band', () => {
    const html = renderToStaticMarkup(
      <RatingHistoryChart
        points={[
          point('a', 1_700_000_000_000, 20),
          point('b', 1_700_000_100_000, 20.01),
          point('c', 1_700_000_200_000, 25),
          point('d', 1_700_000_300_000, 30),
        ]}
      />,
    );
    expect(getRatingPalette(20).identityColor).toBe('#d52540');
    expect(html).toContain(`fill="${getRatingPalette(20).identityColor}"`);
    expect(html).toContain(`fill="${getRatingPalette(20.01).identityColor}"`);
    expect(html).toContain(`fill="${getRatingPalette(25).identityColor}"`);
    expect(html).toContain(`fill="${getRatingPalette(30).identityColor}"`);
    expect(html).toContain(getRatingPalette(20.5).chartBg);
    expect(html).toContain('&gt;20 彩色');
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
    expect(css).toContain('.rating-chart-legend-group');
    expect(css).toContain('.rating-chart-legend-steps');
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
