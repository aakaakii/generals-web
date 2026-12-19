import type { RatingHistoryPoint } from '@generals/protocol';
import {
  formatRating,
  formatRatingDelta,
  getRatingPalette,
  type RatingTier,
} from './ratingColors.js';

/** Band edges shared with ratingColors: 0 grey, (0,1] teal, ... (16,20] crimson, >20 black-red. */
export const RATING_BAND_EDGES = [0, 1, 5, 10, 13, 16, 20] as const;

export interface RatingBand {
  from: number;
  to: number;
  tier: string;
  label: string;
  color: string;
  opacity: number;
}

/**
 * Colour bands clipped to the visible rating range. Each band keeps the
 * ratingColors semantics, so a curve never crosses into a colour it did not earn.
 * The contract is "0 is grey; (0, 1] is teal; ...". Rating is never negative, so
 * at a domain starting at 0 the grey [−∞, 0] band collapses to the single point
 * 0. It is kept as a zero-width band at the front so the legend and the zero
 * baseline agree with the grey node a 0-rated player sees.
 */
export function buildRatingBands(yMin: number, yMax: number): RatingBand[] {
  const bounds: Array<{ from: number; to: number; sample: number }> = [
    { from: Number.NEGATIVE_INFINITY, to: 0, sample: 0 },
  ];
  for (let index = 0; index < RATING_BAND_EDGES.length - 1; index += 1) {
    const from = RATING_BAND_EDGES[index]!;
    const to = RATING_BAND_EDGES[index + 1]!;
    bounds.push({ from, to, sample: (from + to) / 2 });
  }
  const last = RATING_BAND_EDGES[RATING_BAND_EDGES.length - 1]!;
  bounds.push({ from: last, to: Number.POSITIVE_INFINITY, sample: last + 0.5 });

  const bands: RatingBand[] = [];
  for (const bound of bounds) {
    const from = Math.max(bound.from, yMin);
    const to = Math.min(bound.to, yMax);
    if (!(to > from)) {
      // The grey band only touches the visible domain at exactly 0.
      if (bound.from === Number.NEGATIVE_INFINITY && yMin === 0 && yMax > 0) {
        const palette = getRatingPalette(0);
        bands.push({
          from: 0,
          to: 0,
          tier: palette.tier,
          label: palette.label,
          color: palette.chartBg,
          opacity: palette.chartOpacity,
        });
      }
      continue;
    }
    const palette = getRatingPalette(bound.sample);
    bands.push({
      from,
      to,
      tier: palette.tier,
      label: palette.label,
      color: palette.chartBg,
      opacity: palette.chartOpacity,
    });
  }
  return bands;
}

/** Fritsch–Carlson tangents: smooth, and guaranteed not to overshoot the data. */
export function monotoneTangents(xs: readonly number[], ys: readonly number[]): number[] {
  const count = xs.length;
  if (count === 0) return [];
  if (count === 1) return [0];
  const slopes: number[] = [];
  for (let index = 0; index < count - 1; index += 1) {
    const span = xs[index + 1]! - xs[index]!;
    slopes.push(span === 0 ? 0 : (ys[index + 1]! - ys[index]!) / span);
  }
  const tangents: number[] = new Array<number>(count).fill(0);
  tangents[0] = slopes[0]!;
  tangents[count - 1] = slopes[count - 2]!;
  for (let index = 1; index < count - 1; index += 1) {
    const before = slopes[index - 1]!;
    const after = slopes[index]!;
    tangents[index] = before * after <= 0 ? 0 : (before + after) / 2;
  }
  for (let index = 0; index < count - 1; index += 1) {
    const slope = slopes[index]!;
    if (slope === 0) {
      tangents[index] = 0;
      tangents[index + 1] = 0;
      continue;
    }
    const alpha = tangents[index]! / slope;
    const beta = tangents[index + 1]! / slope;
    const sum = alpha * alpha + beta * beta;
    if (sum > 9) {
      const tau = 3 / Math.sqrt(sum);
      tangents[index] = tau * alpha * slope;
      tangents[index + 1] = tau * beta * slope;
    }
  }
  return tangents;
}

/** Hermite evaluation of the same curve, for tests and hit-testing. */
export function createMonotoneInterpolator(
  xs: readonly number[],
  ys: readonly number[],
): (x: number) => number {
  const count = xs.length;
  if (count === 0) return () => 0;
  if (count === 1) return () => ys[0]!;
  const tangents = monotoneTangents(xs, ys);
  return (x: number) => {
    if (x <= xs[0]!) return ys[0]!;
    if (x >= xs[count - 1]!) return ys[count - 1]!;
    let index = 0;
    while (index < count - 2 && x > xs[index + 1]!) index += 1;
    const span = xs[index + 1]! - xs[index]!;
    const t = span === 0 ? 0 : (x - xs[index]!) / span;
    const t2 = t * t;
    const t3 = t2 * t;
    return (
      (2 * t3 - 3 * t2 + 1) * ys[index]! +
      (t3 - 2 * t2 + t) * span * tangents[index]! +
      (-2 * t3 + 3 * t2) * ys[index + 1]! +
      (t3 - t2) * span * tangents[index + 1]!
    );
  };
}

export interface ChartPoint {
  x: number;
  y: number;
}

function round2(value: number): number {
  return Math.round(value * 100) / 100;
}

/** Monotone cubic path through the points; control points stay inside each span. */
export function buildSmoothPath(points: readonly ChartPoint[]): string {
  if (points.length === 0) return '';
  const start = points[0]!;
  if (points.length === 1) return `M ${round2(start.x)} ${round2(start.y)}`;
  const xs = points.map((point) => point.x);
  const ys = points.map((point) => point.y);
  const tangents = monotoneTangents(xs, ys);
  let path = `M ${round2(xs[0]!)} ${round2(ys[0]!)}`;
  for (let index = 0; index < points.length - 1; index += 1) {
    const span = xs[index + 1]! - xs[index]!;
    const c1x = xs[index]! + span / 3;
    const c1y = ys[index]! + (tangents[index]! * span) / 3;
    const c2x = xs[index + 1]! - span / 3;
    const c2y = ys[index + 1]! - (tangents[index + 1]! * span) / 3;
    path += ` C ${round2(c1x)} ${round2(c1y)}, ${round2(c2x)} ${round2(c2y)}, ${round2(xs[index + 1]!)} ${round2(ys[index + 1]!)}`;
  }
  return path;
}

const WIDTH = 720;
const HEIGHT = 230;
const PAD_LEFT = 52;
const PAD_RIGHT = 22;
const PAD_TOP = 28;
const PAD_BOTTOM = 32;
const PLOT_WIDTH = WIDTH - PAD_LEFT - PAD_RIGHT;
const PLOT_HEIGHT = HEIGHT - PAD_TOP - PAD_BOTTOM;

function compactEdge(value: number): string {
  return Number.isInteger(value) ? String(value) : value.toFixed(1);
}

const CANONICAL_RATING_BAND_LABELS: Record<RatingTier, string> = {
  gray: '≤0 灰',
  teal: '(0,1] 青绿',
  blue: '(1,5] 蓝',
  purple: '(5,10] 紫',
  orange: '(10,13] 橙',
  redorange: '(13,16] 偏红橙',
  crimson: '(16,20] 深红',
  blackred: '>20 黑红',
};

/**
 * Legend text uses the ratingColors thresholds (not the clipped drawing
 * extent), so it always states which values earn a colour. The grey band's
 * zero-width marker reads "0 灰" instead of pretending to cover (0, 1].
 */
export function ratingBandLabel(band: RatingBand, _yMax?: number): string {
  if (band.tier === 'gray') {
    if (band.from === 0 && band.to === 0) return '0 灰';
    return band.from < 0 ? `≤${compactEdge(band.to)} ${band.label}` : `(${compactEdge(band.from)},${compactEdge(band.to)}] ${band.label}`;
  }
  return CANONICAL_RATING_BAND_LABELS[band.tier as RatingTier] ?? `${compactEdge(band.from)}–${compactEdge(band.to)} ${band.label}`;
}

function formatFullDate(ts: number): string {
  if (!Number.isFinite(ts) || ts <= 0) return '未知';
  const d = new Date(ts);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

function dateKey(ts: number): string {
  if (!Number.isFinite(ts) || ts <= 0) return '';
  const d = new Date(ts);
  return `${d.getFullYear()}-${d.getMonth()}-${d.getDate()}`;
}

function formatChartEdge(ts: number, sameDay: boolean): string {
  if (!Number.isFinite(ts) || ts <= 0) return '未知';
  const d = new Date(ts);
  const mm = String(d.getMonth() + 1).padStart(2, '0');
  const dd = String(d.getDate()).padStart(2, '0');
  if (sameDay) return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
  return `${mm}-${dd}`;
}

function scaleY(value: number, yMin: number, yMax: number): number {
  if (yMax <= yMin) return PAD_TOP + PLOT_HEIGHT;
  return PAD_TOP + PLOT_HEIGHT - ((value - yMin) / (yMax - yMin)) * PLOT_HEIGHT;
}

function scaleX(index: number, count: number): number {
  const inset = 10;
  if (count <= 1) return PAD_LEFT + PLOT_WIDTH / 2;
  return PAD_LEFT + inset + (index / (count - 1)) * (PLOT_WIDTH - inset * 2);
}

function ratingDomain(points: readonly RatingHistoryPoint[]): { yMin: number; yMax: number } {
  const values = points.map((point) => point.ratingAfter).filter(Number.isFinite);
  const lowest = Math.min(0, ...values);
  const highest = Math.max(1, ...values);
  const pad = Math.max(0.2, (highest - lowest) * 0.08);
  return { yMin: lowest < 0 ? lowest - pad : 0, yMax: highest + pad };
}

export interface RatingHistoryChartProps {
  points: readonly RatingHistoryPoint[];
  /** Rated settlements in total, when the server capped the curve. */
  total?: number;
}

export function RatingHistoryChart({ points, total }: RatingHistoryChartProps) {
  const sorted = points
    .filter((point) => Number.isFinite(point.endedAt) && Number.isFinite(point.ratingAfter))
    .sort((a, b) => a.endedAt - b.endedAt || a.matchId.localeCompare(b.matchId));
  const count = sorted.length;

  if (count === 0) {
    return (
      <section className="profile-chart" aria-label="rating 曲线">
        <div className="profile-section-head">
          <h2>rating 曲线</h2>
          <span>0 场计分对局</span>
        </div>
        <p className="profile-empty">还没有计分对局，rating 曲线为空；休闲对局不改变 rating。</p>
      </section>
    );
  }

  const { yMin, yMax } = ratingDomain(sorted);
  const bands = buildRatingBands(yMin, yMax);
  const areaBands = bands.filter((band) => band.to > band.from);
  // Zero-width grey band at rating 0: draw it as a visible baseline marker so
  // a 0-rated curve sits on grey rather than on the teal (0, 1] fill.
  const zeroBands = bands.filter((band) => band.to === band.from);
  const nodes: ChartPoint[] = sorted.map((point, index) => ({
    x: scaleX(index, count),
    y: scaleY(point.ratingAfter, yMin, yMax),
  }));
  const path = buildSmoothPath(nodes);
  const edges = RATING_BAND_EDGES.filter((edge) => edge > yMin && edge < yMax);
  const first = sorted[0]!;
  const last = sorted[count - 1]!;
  const firstNode = nodes[0]!;
  const lastNode = nodes[count - 1]!;
  const capped = typeof total === 'number' && total > count;
  const sameDay = dateKey(first.endedAt) !== '' && dateKey(first.endedAt) === dateKey(last.endedAt);
  const firstEdgeLabel = formatChartEdge(first.endedAt, sameDay);
  const lastEdgeLabel = formatChartEdge(last.endedAt, sameDay);

  return (
    <section className="profile-chart" aria-label="rating 曲线">
      <div className="profile-section-head">
        <h2>rating 曲线</h2>
        <span>
          {capped ? `最近 ${count} 场计分对局（共 ${total} 场）` : `${count} 场计分对局`}
        </span>
      </div>

      <div className="rating-chart-legend" aria-label="评级分带图例">
        {bands.map((band) => (
          <span className="rating-chart-legend-item" key={`legend-${band.from}-${band.to}`}>
            <i style={{ background: band.color }} aria-hidden="true" />
            <span>{ratingBandLabel(band, yMax)}</span>
          </span>
        ))}
      </div>

      <svg
        className="rating-chart"
        viewBox={`0 0 ${WIDTH} ${HEIGHT}`}
        role="img"
        aria-label={`rating 曲线，共 ${count} 场计分对局，从 ${formatRating(first.ratingAfter)} 到 ${formatRating(last.ratingAfter)}`}
      >
        {areaBands.map((band) => (
          <rect
            key={`${band.from}-${band.to}`}
            className="rating-chart-band"
            x={PAD_LEFT}
            y={scaleY(band.to, yMin, yMax)}
            width={PLOT_WIDTH}
            height={scaleY(band.from, yMin, yMax) - scaleY(band.to, yMin, yMax)}
            fill={band.color}
            fillOpacity={band.opacity}
          />
        ))}

        {edges.map((edge) => (
          <g key={edge} className="rating-chart-edge">
            <line
              x1={PAD_LEFT}
              x2={PAD_LEFT + PLOT_WIDTH}
              y1={scaleY(edge, yMin, yMax)}
              y2={scaleY(edge, yMin, yMax)}
            />
            <text x={PAD_LEFT - 6} y={scaleY(edge, yMin, yMax) + 3} textAnchor="end">
              {edge}
            </text>
          </g>
        ))}

        <g className="rating-chart-axis">
          <line
            x1={PAD_LEFT}
            x2={PAD_LEFT + PLOT_WIDTH}
            y1={scaleY(yMin, yMin, yMax)}
            y2={scaleY(yMin, yMin, yMax)}
          />
          <text x={PAD_LEFT - 6} y={scaleY(yMin, yMin, yMax) + 3} textAnchor="end">
            {round2(yMin)}
          </text>
          <text x={firstNode.x} y={HEIGHT - 8} textAnchor={count === 1 ? 'middle' : 'start'}>
            {firstEdgeLabel}
          </text>
          {count > 1 && (
            <text x={lastNode.x} y={HEIGHT - 8} textAnchor="end">
              {lastEdgeLabel}
            </text>
          )}
        </g>

        {zeroBands.map((band) => (
          <line
            key={`zero-${band.from}`}
            className="rating-chart-zero"
            x1={PAD_LEFT}
            x2={PAD_LEFT + PLOT_WIDTH}
            y1={scaleY(band.from, yMin, yMax)}
            y2={scaleY(band.from, yMin, yMax)}
            stroke={band.color}
            strokeOpacity={Math.max(band.opacity, 0.55)}
            strokeWidth={2}
            strokeLinecap="round"
          />
        ))}

        {count > 1 && <path className="rating-chart-line" d={path} />}

        {sorted.map((point, index) => (
          <circle
            key={point.matchId}
            className="rating-chart-node"
            cx={nodes[index]!.x}
            cy={nodes[index]!.y}
            r={2.6}
            fill={getRatingPalette(point.ratingAfter).badgeBg}
          >
            <title>
              {`${formatFullDate(point.endedAt)} · rk${point.rank} · ${formatRatingDelta(point.ratingDelta)} → ${formatRating(point.ratingAfter)}`}
            </title>
          </circle>
        ))}

        <text
          className="rating-chart-value"
          x={firstNode.x}
          y={Math.max(PAD_TOP + 12, firstNode.y - 8)}
          textAnchor={count === 1 ? 'middle' : 'start'}
        >
          {formatRating(first.ratingAfter)}
        </text>
        {count > 1 && (
          <text
            className="rating-chart-value"
            x={lastNode.x}
            y={Math.max(PAD_TOP + 10, lastNode.y - 8)}
            textAnchor="end"
          >
            {formatRating(last.ratingAfter)}
          </text>
        )}
      </svg>

      {count === 1 && (
        <p className="profile-chart-note">只有 1 场计分对局，再来一场就能连成曲线。</p>
      )}
    </section>
  );
}
