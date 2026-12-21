import {
  useEffect,
  useId,
  useRef,
  useState,
  type CSSProperties,
  type KeyboardEvent as ReactKeyboardEvent,
  type PointerEvent as ReactPointerEvent,
} from 'react';
import type { RatingHistoryPoint } from '@generals/protocol';
import {
  RATING_BANDS,
  RATING_BAND_EDGES,
  RATING_STEPS,
  RATING_STEP_BANDS,
  RATING_STEP_LABELS,
  formatRating,
  getRatingPalette,
  roundRating,
  type RatingStep,
  type RatingStepLabel,
  type RatingTier,
} from './ratingColors.js';

/**
 * Major thresholds (still used for the axis grid lines): 0 grey, (0,1] teal, ...
 * (16,20] crimson, >20 dynamic. The background is drawn from the 18 finer
 * sub-bands in ratingColors.
 */
export { RATING_BAND_EDGES, RATING_STEP_EDGES } from './ratingColors.js';

export interface RatingBand {
  from: number;
  to: number;
  tier: RatingTier;
  /** 主档中性范围标签，如 '0–1' */
  label: string;
  /** 主档颜色名；0 灰为 '灰'，>20 为 null */
  colorName: string | null;
  /** 三阶；0 灰与 >20 为 null */
  step: RatingStep | null;
  stepLabel: RatingStepLabel | null;
  color: string;
  opacity: number;
}

/**
 * Colour bands clipped to the visible rating range. Every regular tier is split
 * into its three equal step sub-bands (dark → original → bright), so a curve
 * never crosses into a colour it did not earn. The contract is still "0 is
 * grey; (0, 1] is teal; ...". Rating is never negative, so at a domain starting
 * at 0 the grey [−∞, 0] band collapses to the single point 0. It is kept as a
 * zero-width band at the front so the zero baseline agrees with the grey node a
 * 0-rated player sees.
 */
export function buildRatingBands(yMin: number, yMax: number): RatingBand[] {
  const bounds: Array<{ from: number; to: number; sample: number }> = [
    { from: Number.NEGATIVE_INFINITY, to: 0, sample: 0 },
  ];
  for (const band of RATING_STEP_BANDS) {
    bounds.push({ from: band.lower, to: band.upper, sample: (band.lower + band.upper) / 2 });
  }
  const last = RATING_BAND_EDGES[RATING_BAND_EDGES.length - 1]!;
  bounds.push({ from: last, to: Number.POSITIVE_INFINITY, sample: last + 0.5 });

  const bands: RatingBand[] = [];
  for (const bound of bounds) {
    const from = Math.max(bound.from, yMin);
    const to = Math.min(bound.to, yMax);
    const palette = getRatingPalette(bound.sample);
    if (!(to > from)) {
      // The grey band only touches the visible domain at exactly 0.
      if (bound.from === Number.NEGATIVE_INFINITY && yMin === 0 && yMax > 0) {
        bands.push({
          from: 0,
          to: 0,
          tier: palette.tier,
          label: palette.label,
          colorName: palette.colorName,
          step: palette.step,
          stepLabel: palette.stepLabel,
          color: palette.chartBg,
          opacity: palette.chartOpacity,
        });
      }
      continue;
    }
    bands.push({
      from,
      to,
      tier: palette.tier,
      label: palette.label,
      colorName: palette.colorName,
      step: palette.step,
      stepLabel: palette.stepLabel,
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

/**
 * Two-decimal rounding for tooltip deltas. The tiny nudge absorbs binary
 * floating-point error at exact half-cent boundaries (6.005 - 5 is stored as
 * 1.0049999…), and zero is normalised so it never prints as -0.00.
 */
function roundRatingValue(value: number): number {
  return roundRating(value);
}

function formatTooltipDelta(value: number): string {
  const rounded = roundRatingValue(value);
  if (rounded === 0) return '±0.00';
  return `${rounded > 0 ? '+' : '-'}${Math.abs(rounded).toFixed(2)}`;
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

/**
 * Text for one drawn band. It uses the unclipped ratingColors thresholds, so it
 * always states which values earn a colour, and names the colour family plus
 * its step ("青绿 (0,1] · 暗"). The grey band's zero-width marker reads
 * "0 灰" instead of pretending to cover (0, 1].
 */
export function ratingBandLabel(band: RatingBand, _yMax?: number): string {
  if (band.tier === 'gray') {
    if (band.from === 0 && band.to === 0) return '0 灰';
    return band.from < 0 ? `≤${compactEdge(band.to)} ${band.label}` : `(${compactEdge(band.from)},${compactEdge(band.to)}] ${band.label}`;
  }
  if (band.tier === 'over') return '>20 彩色';
  const source = RATING_BANDS.find((candidate) => candidate.tier === band.tier);
  if (!band.colorName || !band.stepLabel) return band.label;
  if (!source) return `${band.colorName} · ${band.stepLabel}`;
  return `${band.colorName} (${source.lower},${source.upper}] · ${band.stepLabel}`;
}

/**
 * Compact legend swatch for the dynamic >20 range: one pill showing a few
 * samples of the hue cycle instead of pretending the range has a single colour.
 */
const OVER_LEGEND_GRADIENT = `linear-gradient(90deg, ${[20.5, 23, 25.5, 28, 30]
  .map((rating) => getRatingPalette(rating).chartBg)
  .join(', ')})`;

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

/* ---------- Interaction & tooltip (pure, unit-tested) --------------------- */

/** Index of the point whose x is nearest to `x`; -1 for an empty chart. */
export function nearestPointIndex(xs: readonly number[], x: number): number {
  if (xs.length === 0 || !Number.isFinite(x)) return -1;
  let low = 0;
  let high = xs.length - 1;
  while (low < high) {
    const mid = (low + high) >> 1;
    if (xs[mid]! < x) low = mid + 1;
    else high = mid;
  }
  if (low === 0) return 0;
  const before = xs[low - 1]!;
  const after = xs[low]!;
  // Ties go to the older point (lower index).
  return x - before <= after - x ? low - 1 : low;
}

export interface RatingChartKeyTarget {
  handled: boolean;
  index: number | null;
}

/** Keyboard selection shared by the chart's focusable hit layer. */
export function ratingChartKeyTarget(
  key: string,
  activeIndex: number | null,
  count: number,
): RatingChartKeyTarget {
  if (count <= 0) return { handled: false, index: activeIndex };
  const current =
    activeIndex === null ? null : Math.min(Math.max(0, activeIndex), count - 1);
  switch (key) {
    case 'ArrowRight':
      return { handled: true, index: current === null ? 0 : Math.min(count - 1, current + 1) };
    case 'ArrowLeft':
      return { handled: true, index: current === null ? count - 1 : Math.max(0, current - 1) };
    case 'Home':
      return { handled: true, index: 0 };
    case 'End':
      return { handled: true, index: count - 1 };
    case 'Escape':
      return { handled: true, index: null };
    default:
      return { handled: false, index: activeIndex };
  }
}

export type RatingTooltipLineKind = 'context' | 'change' | 'invite' | 'match';

export interface RatingTooltipLine {
  kind: RatingTooltipLineKind;
  text: string;
}

export interface RatingTooltipData {
  index: number;
  matchId: string;
  date: string;
  rank: number;
  ratingAfter: number;
  ratingDelta: number;
  /**
   * True rating change since the previous visible point:
   * current.ratingAfter - previous.ratingAfter. Null on the first visible point.
   */
  previousChange: number | null;
  /**
   * previousChange - current.ratingDelta, when its magnitude is at least 0.005
   * (i.e. visible at two decimals). Negative means the invite code deducted
   * rating; null means there is nothing meaningful to report.
   */
  inviteEffect: number | null;
  /** The first point of a capped "recent N" window is not the account's first match. */
  windowStart: boolean;
}

export function buildRatingTooltip(
  points: readonly RatingHistoryPoint[],
  index: number,
  total?: number,
): RatingTooltipData | null {
  if (!Number.isInteger(index) || index < 0 || index >= points.length) return null;
  const point = points[index]!;
  const previous = index > 0 ? points[index - 1]! : null;
  const previousChange = previous ? point.ratingAfter - previous.ratingAfter : null;
  let inviteEffect: number | null = null;
  if (previousChange !== null) {
    const effect = previousChange - point.ratingDelta;
    // Show the line only when the effect is visible at two decimals, i.e.
    // |effect| >= 0.005 after rounding (see roundRatingValue).
    if (Number.isFinite(effect) && roundRatingValue(effect) !== 0) inviteEffect = effect;
  }
  return {
    index,
    matchId: point.matchId,
    date: formatFullDate(point.endedAt),
    rank: point.rank,
    ratingAfter: point.ratingAfter,
    ratingDelta: point.ratingDelta,
    previousChange,
    inviteEffect,
    windowStart: index === 0 && typeof total === 'number' && total > points.length,
  };
}

export function formatRatingTooltipLines(data: RatingTooltipData): RatingTooltipLine[] {
  if (data.previousChange === null) {
    return [
      { kind: 'context', text: data.windowStart ? '区间首点' : '首场' },
      { kind: 'match', text: `本场 ${formatTooltipDelta(data.ratingDelta)}` },
    ];
  }
  const lines: RatingTooltipLine[] = [
    { kind: 'change', text: `较上一场 ${formatTooltipDelta(data.previousChange)}` },
  ];
  if (data.inviteEffect !== null) {
    // Keep the match's own delta next to the invite effect so a purchase is
    // never mistaken for the result of the match itself.
    lines.push({ kind: 'invite', text: `邀请码 ${formatTooltipDelta(data.inviteEffect)}` });
    lines.push({ kind: 'match', text: `本场 ${formatTooltipDelta(data.ratingDelta)}` });
  }
  return lines;
}

export function formatRatingTooltipSummary(data: RatingTooltipData): string {
  return [
    data.date,
    `rk${data.rank}`,
    `rating ${formatRating(data.ratingAfter)}`,
    ...formatRatingTooltipLines(data).map((line) => line.text),
  ].join(' · ');
}

/* ---------- Component ----------------------------------------------------- */

const TOOLTIP_HEIGHT = 132;
const TOOLTIP_GAP = 12;
const TOOLTIP_HALF_WIDTH = 112;

export interface RatingHistoryChartProps {
  points: readonly RatingHistoryPoint[];
  /** Rated settlements in total, when the server capped the curve. */
  total?: number;
}

export function RatingHistoryChart({ points, total }: RatingHistoryChartProps) {
  const sorted = points
    .filter((point) => Number.isFinite(point.endedAt) && Number.isFinite(point.ratingAfter))
    .sort((a, b) => a.endedAt - b.endedAt || a.matchId.localeCompare(b.matchId));

  if (sorted.length === 0) {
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

  return <RatingHistoryChartBody points={sorted} total={total} />;
}

function RatingHistoryChartBody({
  points,
  total,
}: {
  points: RatingHistoryPoint[];
  total?: number;
}) {
  const count = points.length;
  const { yMin, yMax } = ratingDomain(points);
  const bands = buildRatingBands(yMin, yMax);
  const areaBands = bands.filter((band) => band.to > band.from);
  // Zero-width grey band at rating 0: draw it as a visible baseline marker so
  // a 0-rated curve sits on grey rather than on the teal (0, 1] fill.
  const zeroBands = bands.filter((band) => band.to === band.from);
  const nodes: ChartPoint[] = points.map((point, index) => ({
    x: scaleX(index, count),
    y: scaleY(point.ratingAfter, yMin, yMax),
  }));
  const nodeXs = nodes.map((node) => node.x);
  const path = buildSmoothPath(nodes);
  const edges = RATING_BAND_EDGES.filter((edge) => edge > yMin && edge < yMax);
  const first = points[0]!;
  const last = points[count - 1]!;
  const firstNode = nodes[0]!;
  const lastNode = nodes[count - 1]!;
  const capped = typeof total === 'number' && total > count;
  const sameDay = dateKey(first.endedAt) !== '' && dateKey(first.endedAt) === dateKey(last.endedAt);
  const firstEdgeLabel = formatChartEdge(first.endedAt, sameDay);
  const lastEdgeLabel = formatChartEdge(last.endedAt, sameDay);

  const [activeIndex, setActiveIndex] = useState<number | null>(null);
  const [activeSource, setActiveSource] = useState<'pointer' | 'keyboard' | null>(null);
  const [stageWidth, setStageWidth] = useState(0);
  const stageRef = useRef<HTMLDivElement | null>(null);
  const pointerTypeRef = useRef('mouse');
  const tooltipId = useId();
  const helpId = useId();

  // A profile refresh can replace the curve with fewer points; never leave the
  // selection pointing past the end.
  useEffect(() => {
    setActiveIndex((current) => (current === null ? null : Math.min(current, count - 1)));
  }, [count]);

  useEffect(() => {
    const stage = stageRef.current;
    if (!stage) return;
    const measure = () => {
      const width = stage.getBoundingClientRect().width;
      if (Number.isFinite(width) && width > 0) setStageWidth(width);
    };
    measure();
    if (typeof ResizeObserver === 'undefined') return;
    const observer = new ResizeObserver(measure);
    observer.observe(stage);
    return () => observer.disconnect();
  }, []);

  const selectFromPointer = (event: ReactPointerEvent<HTMLButtonElement>) => {
    pointerTypeRef.current = event.pointerType || 'mouse';
    const rect = event.currentTarget.getBoundingClientRect();
    if (rect.width <= 0) return;
    // The hit button covers exactly the plot (PAD_LEFT..PAD_LEFT+PLOT_WIDTH),
    // so convert its local x back to viewBox units and pick the nearest node.
    const viewBoxX = PAD_LEFT + ((event.clientX - rect.left) / rect.width) * PLOT_WIDTH;
    const index = nearestPointIndex(nodeXs, viewBoxX);
    if (index < 0) return;
    setActiveIndex(index);
    setActiveSource('pointer');
  };

  const clearSelection = () => {
    setActiveIndex(null);
    setActiveSource(null);
  };

  const handlePointerLeave = () => {
    // A tapped touch point keeps its tooltip; mouse hover clears on leave.
    if (pointerTypeRef.current === 'touch') return;
    if (activeSource === 'pointer') clearSelection();
  };

  const handlePointerCancel = () => {
    if (activeSource === 'pointer') clearSelection();
  };

  const handleBlur = () => {
    // Keyboard selection belongs to focus; a tapped touch tooltip dismisses
    // when the finger's button loses focus. Mouse hover is cleared on leave.
    if (activeSource === 'keyboard' || pointerTypeRef.current === 'touch') clearSelection();
  };

  const handleKeyDown = (event: ReactKeyboardEvent<HTMLButtonElement>) => {
    const target = ratingChartKeyTarget(event.key, activeIndex, count);
    if (!target.handled) return;
    event.preventDefault();
    if (target.index === null) {
      clearSelection();
      return;
    }
    setActiveIndex(target.index);
    setActiveSource('keyboard');
  };

  const handleFocus = () => {
    const stage = stageRef.current;
    if (!stage) return;
    const width = stage.getBoundingClientRect().width;
    if (Number.isFinite(width) && width > 0) setStageWidth(width);
  };

  const tooltip =
    activeIndex === null ? null : buildRatingTooltip(points, activeIndex, total);
  const activeNode = activeIndex === null ? null : (nodes[activeIndex] ?? null);
  const activePoint = activeIndex === null ? null : (points[activeIndex] ?? null);
  const activeColor = activePoint
    ? getRatingPalette(activePoint.ratingAfter).identityColor
    : undefined;
  const tooltipLines = tooltip ? formatRatingTooltipLines(tooltip) : [];
  const tooltipSummary = tooltip ? formatRatingTooltipSummary(tooltip) : '';

  let tooltipStyle: CSSProperties | undefined;
  let tooltipPlacementClass = '';
  if (tooltip && activeNode) {
    const anchorPercent = (activeNode.x / WIDTH) * 100;
    // clamp() keeps the tooltip inside the stage at both left and right edges.
    const left = `clamp(${TOOLTIP_HALF_WIDTH}px, ${anchorPercent.toFixed(3)}%, calc(100% - ${TOOLTIP_HALF_WIDTH}px))`;
    if (stageWidth > 0) {
      const stageHeight = stageWidth * (HEIGHT / WIDTH);
      const anchorY = (activeNode.y / HEIGHT) * stageHeight;
      const spaceAbove = anchorY - TOOLTIP_GAP;
      const spaceBelow = stageHeight - anchorY - TOOLTIP_GAP;
      // Near the top there is no room above: flip below. If neither side fits,
      // use the roomier side; the top is then clamped into the stage.
      const below = spaceAbove < TOOLTIP_HEIGHT && spaceBelow > spaceAbove;
      const top = below
        ? Math.min(anchorY + TOOLTIP_GAP, Math.max(0, stageHeight - TOOLTIP_HEIGHT))
        : Math.max(0, anchorY - TOOLTIP_GAP - TOOLTIP_HEIGHT);
      tooltipStyle = { left, top: `${Math.round(top)}px` };
    } else {
      // First render / no measurement yet: position from the viewBox and let
      // CSS translate it above or below the anchor.
      const below = activeNode.y < PAD_TOP + 100;
      tooltipPlacementClass = below ? ' is-below' : ' is-above';
      tooltipStyle = { left, top: `${(activeNode.y / HEIGHT) * 100}%` };
    }
  }

  return (
    <section className="profile-chart" aria-label="rating 曲线">
      <div className="profile-section-head">
        <h2>rating 曲线</h2>
        <span>
          {capped ? `最近 ${count} 场计分对局（共 ${total} 场）` : `${count} 场计分对局`}
        </span>
      </div>

      <div className="rating-chart-legend" aria-label="评级分带图例">
        <span className="rating-chart-legend-order">每档 暗 → 原色 → 亮</span>
        <span className="rating-chart-legend-item">
          <i style={{ background: getRatingPalette(0).chartBg }} aria-hidden="true" />
          <span>0 灰</span>
        </span>
        {RATING_BANDS.map((band) => (
          <span className="rating-chart-legend-group" key={`legend-${band.tier}`}>
            <span className="rating-chart-legend-group-label">
              {band.colorName} ({band.lower},{band.upper}]
            </span>
            <span className="rating-chart-legend-steps">
              {RATING_STEPS.map((step) => {
                const description = `${band.colorName} (${band.lower},${band.upper}] · ${RATING_STEP_LABELS[step]}`;
                return (
                  <i
                    key={step}
                    data-step={step}
                    style={{ background: band[step] }}
                    title={description}
                    role="img"
                    aria-label={description}
                  />
                );
              })}
            </span>
          </span>
        ))}
        <span className="rating-chart-legend-item">
          <i
            style={{ background: OVER_LEGEND_GRADIENT }}
            title=">20 按 rating 动态换色"
            aria-hidden="true"
          />
          <span>&gt;20 彩色</span>
        </span>
      </div>

      <div className="rating-chart-stage" ref={stageRef}>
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

          {activeNode && (
            <line
              className="rating-chart-guide"
              x1={activeNode.x}
              x2={activeNode.x}
              y1={PAD_TOP}
              y2={PAD_TOP + PLOT_HEIGHT}
            />
          )}

          {points.map((point, index) => (
            <circle
              key={point.matchId}
              className="rating-chart-node"
              cx={nodes[index]!.x}
              cy={nodes[index]!.y}
              r={2.6}
              fill={getRatingPalette(point.ratingAfter).identityColor}
            />
          ))}

          {activeNode && activeColor && (
            <g className="rating-chart-active" aria-hidden="true">
              <circle
                className="rating-chart-halo"
                cx={activeNode.x}
                cy={activeNode.y}
                r={9}
                fill={activeColor}
              />
              <circle
                className="rating-chart-active-dot"
                cx={activeNode.x}
                cy={activeNode.y}
                r={4.4}
                fill={activeColor}
              />
            </g>
          )}
        </svg>

        <button
          type="button"
          className="rating-chart-hit"
          tabIndex={0}
          role="slider"
          aria-orientation="horizontal"
          aria-label="rating 曲线选点"
          aria-valuemin={0}
          aria-valuemax={count}
          aria-valuenow={activeIndex === null ? 0 : activeIndex + 1}
          aria-valuetext={tooltip ? tooltipSummary : '未选择数据点'}
          aria-describedby={helpId}
          onPointerMove={selectFromPointer}
          onPointerDown={selectFromPointer}
          onPointerLeave={handlePointerLeave}
          onPointerCancel={handlePointerCancel}
          onFocus={handleFocus}
          onBlur={handleBlur}
          onKeyDown={handleKeyDown}
        />

        <div
          id={tooltipId}
          className={`rating-chart-tooltip${tooltipPlacementClass}`}
          role="tooltip"
          hidden={!tooltip}
          style={tooltipStyle}
        >
          {tooltip && (
            <>
              <div className="rating-chart-tooltip-head">
                <span className="rating-chart-tooltip-date">{tooltip.date}</span>
                <span className="rating-chart-tooltip-rank">rk{tooltip.rank}</span>
              </div>
              <div className="rating-chart-tooltip-rating">
                <span>rating</span>
                <strong>{formatRating(tooltip.ratingAfter)}</strong>
              </div>
              <div className="rating-chart-tooltip-lines">
                {tooltipLines.map((line, index) => (
                  <span
                    key={`${line.kind}-${index}`}
                    className={`rating-chart-tooltip-line is-${line.kind}${
                      line.kind === 'invite' && tooltip.inviteEffect !== null && tooltip.inviteEffect < 0
                        ? ' is-negative'
                        : ''
                    }`}
                  >
                    {line.text}
                  </span>
                ))}
              </div>
            </>
          )}
        </div>

        <p id={helpId} className="rating-chart-sr">
          在曲线上移动指针或点击选择数据点；聚焦后用左右方向键切换，Home 和 End
          跳到首尾，Esc 清除。
        </p>
        <p className="rating-chart-sr" aria-live="polite" aria-atomic="true">
          {tooltipSummary}
        </p>
      </div>

      {count === 1 && (
        <p className="profile-chart-note">只有 1 场计分对局，再来一场就能连成曲线。</p>
      )}
    </section>
  );
}
