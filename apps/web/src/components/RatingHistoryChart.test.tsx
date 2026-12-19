import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import type { RatingHistoryPoint } from '@generals/protocol';
import {
  RatingHistoryChart,
  buildRatingBands,
  buildSmoothPath,
  createMonotoneInterpolator,
  monotoneTangents,
  ratingBandLabel,
} from './RatingHistoryChart.js';
import { getRatingPalette } from './ratingColors.js';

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
  it('keeps the zero-rated point grey and maps (0, 1] to teal', () => {
    const bands = buildRatingBands(0, 21);
    expect(bands.map((band) => band.tier)).toEqual([
      'gray',
      'teal',
      'blue',
      'purple',
      'orange',
      'redorange',
      'crimson',
      'blackred',
    ]);
    // Rating 0 belongs to the grey band; it is a zero-width marker at y=0
    // rather than being folded into the teal background.
    expect(bands[0]).toMatchObject({ from: 0, to: 0, tier: 'gray', label: '灰' });
    expect(bands[0]!.color).toBe(getRatingPalette(0).chartBg);
    expect(bands[1]).toMatchObject({ from: 0, to: 1 });
    expect(bands[2]).toMatchObject({ from: 1, to: 5 });
    expect(bands[6]).toMatchObject({ from: 16, to: 20 });
    expect(bands[7]).toMatchObject({ from: 20, to: 21 });
  });

  it('renders legend labels that state the exclusive lower boundary', () => {
    const bands = buildRatingBands(0, 23);
    expect(ratingBandLabel(bands[0]!, 23)).toBe('0 灰');
    expect(ratingBandLabel(bands[1]!, 23)).toBe('(0,1] 青绿');
    expect(ratingBandLabel(bands[2]!, 23)).toBe('(1,5] 蓝');
    expect(ratingBandLabel(bands[6]!, 23)).toBe('(16,20] 深红');
    expect(ratingBandLabel(bands[bands.length - 1]!, 23)).toBe('>20 黑红');
  });

  it('uses the palette colour of each band', () => {
    const bands = buildRatingBands(0, 21);
    expect(bands[1]!.color).toBe(getRatingPalette(0.5).chartBg);
    expect(bands[3]!.color).toBe(getRatingPalette(7.5).chartBg);
    expect(bands[7]!.color).toBe(getRatingPalette(20.5).chartBg);
    expect(bands[7]!.color).not.toBe(getRatingPalette(20).chartBg);
    expect(bands[7]!.opacity).toBeGreaterThan(bands[6]!.opacity);
  });

  it('clips bands to the visible range and drops empty ones', () => {
    expect(buildRatingBands(0, 0.5)).toEqual([
      expect.objectContaining({ from: 0, to: 0, tier: 'gray' }),
      expect.objectContaining({ from: 0, to: 0.5, tier: 'teal' }),
    ]);
    expect(buildRatingBands(3, 4)).toEqual([
      expect.objectContaining({ from: 3, to: 4, tier: 'blue' }),
    ]);
    // Only a domain that actually extends below zero gets a grey area; its
    // label stays ≤0 rather than claiming (0, 1] is grey.
    const negative = buildRatingBands(-1, 2);
    expect(negative[0]).toMatchObject({ from: -1, to: 0, tier: 'gray' });
    expect(ratingBandLabel(negative[0]!, 2)).toBe('≤0 灰');
    expect(ratingBandLabel(negative[1]!, 2)).toBe('(0,1] 青绿');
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

  it('draws bands, threshold edges, the curve, and first/last hints', () => {
    const html = renderToStaticMarkup(<RatingHistoryChart points={POINTS} />);
    expect(html).toContain('rating-chart-line');
    expect(html).toContain(getRatingPalette(0.5).chartBg);
    expect(html).toContain(getRatingPalette(0).chartBg);
    expect(html).toContain(getRatingPalette(0).badgeBg);
    expect(html).toContain(getRatingPalette(20.5).chartBg);
    expect(html).toContain(`fill-opacity="${getRatingPalette(20.5).chartOpacity}"`);
    expect(html).toContain(getRatingPalette(20.5).badgeBg);
    expect(html).toContain('>20<');
    expect(html).toContain('>0.00<');
    expect(html).toContain('>21.00<');
    expect(html).toContain('4 场计分对局');
    expect(html.match(/rating-chart-node/g)).toHaveLength(4);
    expect(html).toContain('rating-chart-legend');
    // Rating 0 is grey: both the legend and a visible zero baseline say so.
    expect(html).toContain('0 灰');
    expect(html).toContain('(0,1] 青绿');
    expect(html).not.toContain('0–1 青绿');
    expect(html).toContain('rating-chart-zero');
    expect(html).toContain('&gt;20 黑红');
    // Same-day matches show readable HH:mm endpoints instead of identical dates.
    expect(html).toMatch(/<text[^>]*>\d{2}:\d{2}<\/text>/);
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
    expect(html).toContain(`fill="${getRatingPalette(0).badgeBg}"`);
    expect(html).not.toContain('>0–1');
  });

  it('says so when the server capped the curve', () => {
    const html = renderToStaticMarkup(
      <RatingHistoryChart points={POINTS.slice(0, 2)} total={9} />,
    );
    expect(html).toContain('最近 2 场计分对局（共 9 场）');
  });
});
