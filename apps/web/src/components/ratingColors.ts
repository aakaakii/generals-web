/**
 * rating 分档配色。阈值严格为：0 灰；(0,1] 青绿；(1,5] 蓝；(5,10] 紫；
 * (10,13] 橙；(13,16] 偏红橙；(16,20] 深红；>20 黑红。
 * 每个区间用 smoothstep（两端慢、中间快）从深墨色激进地提到该档最亮色，让
 * 同一档内的高分名字明显更亮、更有层次；黑红档的名字红字与深红档同红，首字墨黑，
 * 曲线背景则单独用更黑的中性墨色并提高不透明度，避免和深红背景混在一起。
 */

export type RatingTier =
  | 'gray'
  | 'teal'
  | 'blue'
  | 'purple'
  | 'orange'
  | 'redorange'
  | 'crimson'
  | 'blackred';

export interface RatingPalette {
  tier: RatingTier;
  /** 分档中文名 */
  label: string;
  /** 名字主色；黑红档为除首字外的红色 */
  name: string;
  /** 首字颜色；只有黑红档是墨黑 */
  nameLead: string;
  /** badge 底色，与名字主色一致 */
  badgeBg: string;
  /** badge 文字：深底白字、浅底墨字，取对比度更高者 */
  badgeText: string;
  /** 星标颜色 */
  badgeStar: string;
  /** badge 描边；无描边为 null */
  badgeEdge: string | null;
  /** rating 曲线背景带颜色；黑红档刻意压黑，与深红档区分 */
  chartBg: string;
  /** 曲线背景带不透明度；黑红档比普通分档更厚，确保在亮色面板上读成黑色 */
  chartOpacity: number;
}

const INK = '#15171c';
const WHITE = '#ffffff';

/** 亮色面板底色，对比度按它校验 */
export const RATING_LIGHT_BG = '#f7f9fa';

interface RatingBandDefinition {
  /** 区间上界；黑红档为 Infinity */
  upTo: number;
  /** 区间下界，用于把 rating 归一成 0..1 的插值参数 */
  fromRating: number;
  /** 黑红档没有固定上界，用一个 10 分跨度做渐进提亮 */
  span?: number;
  tier: RatingTier;
  label: string;
  /** smoothstep 插值两端颜色（t=0 / t=1） */
  from: string;
  to: string;
  /** 仅曲线背景使用的颜色（不传时等同名字颜色） */
  chartFrom?: string;
  chartTo?: string;
  /** 仅曲线背景使用的不透明度 */
  chartOpacity?: number;
}

const BANDS: readonly RatingBandDefinition[] = [
  { upTo: 0, fromRating: 0, tier: 'gray', label: '灰', from: '#5b636c', to: '#5b636c' },
  { upTo: 1, fromRating: 0, tier: 'teal', label: '青绿', from: '#04231f', to: '#007d6f' },
  { upTo: 5, fromRating: 1, tier: 'blue', label: '蓝', from: '#06164a', to: '#2a69d8' },
  { upTo: 10, fromRating: 5, tier: 'purple', label: '紫', from: '#22055e', to: '#9540ee' },
  { upTo: 13, fromRating: 10, tier: 'orange', label: '橙', from: '#4a2000', to: '#bd5000' },
  { upTo: 16, fromRating: 13, tier: 'redorange', label: '偏红橙', from: '#5a1800', to: '#cf3d0d' },
  { upTo: 20, fromRating: 16, tier: 'crimson', label: '深红', from: '#4a0610', to: '#d52540' },
  {
    upTo: Number.POSITIVE_INFINITY,
    fromRating: 20,
    span: 10,
    tier: 'blackred',
    label: '黑红',
    from: '#d52540',
    to: '#d52540',
    chartFrom: '#111418',
    chartTo: '#20242b',
    chartOpacity: 0.3,
  },
];

function channel(value: number): number {
  const s = value / 255;
  return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
}

function luminance(hex: string): number {
  const n = parseInt(hex.slice(1), 16);
  return (
    0.2126 * channel((n >> 16) & 255) +
    0.7152 * channel((n >> 8) & 255) +
    0.0722 * channel(n & 255)
  );
}

/** WCAG 对比度，测试用同一份实现校验 */
export function contrastRatio(a: string, b: string): number {
  const la = luminance(a);
  const lb = luminance(b);
  return (Math.max(la, lb) + 0.05) / (Math.min(la, lb) + 0.05);
}

function readableOn(bg: string): string {
  return contrastRatio(WHITE, bg) >= contrastRatio(INK, bg) ? WHITE : INK;
}

/** 两端慢、中间快的 smoothstep，输入自动夹在 [0,1] */
export function smoothstepUnit(t: number): number {
  const x = Math.max(0, Math.min(1, Number.isFinite(t) ? t : 0));
  return x * x * (3 - 2 * x);
}

/** 按 smoothstep 进度混合两个十六进制颜色 */
export function mixRatingColor(from: string, to: string, progress: number): string {
  const t = smoothstepUnit(progress);
  const a = parseInt(from.slice(1), 16);
  const b = parseInt(to.slice(1), 16);
  const mix = (shift: number): number => {
    const av = (a >> shift) & 255;
    const bv = (b >> shift) & 255;
    return Math.round(av + (bv - av) * t);
  };
  const r = mix(16);
  const g = mix(8);
  const bl = mix(0);
  return `#${((r << 16) | (g << 8) | bl).toString(16).padStart(6, '0')}`;
}

function bandColorFor(value: number, band: RatingBandDefinition): string {
  const span = band.span ?? (band.upTo - band.fromRating);
  if (!Number.isFinite(span) || span <= 0) return band.from;
  const progress = (value - band.fromRating) / span;
  return mixRatingColor(band.from, band.to, progress);
}

export function getRatingPalette(rating: number): RatingPalette {
  const value = Number.isFinite(rating) ? rating : 0;
  const band = BANDS.find((item) => value <= item.upTo) ?? BANDS[BANDS.length - 1]!;
  const name = bandColorFor(value, band);
  const chartProgress = band.span === undefined
    ? (value - band.fromRating) / Math.max(1e-9, band.upTo - band.fromRating)
    : (value - band.fromRating) / band.span;
  const chartBg = band.chartFrom && band.chartTo
    ? mixRatingColor(band.chartFrom, band.chartTo, chartProgress)
    : name;
  const blackred = band.tier === 'blackred';
  const badgeText = readableOn(name);
  return {
    tier: band.tier,
    label: band.label,
    name,
    nameLead: blackred ? INK : name,
    badgeBg: name,
    badgeText,
    badgeStar: badgeText,
    badgeEdge: blackred ? INK : null,
    chartBg,
    chartOpacity: band.chartOpacity ?? 0.12,
  };
}

/** 固定两位小数；0.01 显示 0.01，-0.00 归一成 0.00 */
/**
 * One two-decimal rounding contract for every rating display. Server values
 * can have four decimals (e.g. 1.005); the tiny epsilon makes half-cent cases
 * round consistently instead of depending on binary floating-point noise.
 */
export function roundRating(value: number): number {
  if (!Number.isFinite(value)) return 0;
  const scaled = value * 100;
  const rounded = (Math.sign(scaled) * Math.round(Math.abs(scaled) + 1e-9)) / 100;
  return rounded === 0 ? 0 : rounded;
}

export function formatRating(rating: number): string {
  const rounded = roundRating(rating);
  if (rounded === 0) return '0.00';
  return rounded.toFixed(2);
}

/** 增量两位小数，带符号 */
export function formatRatingDelta(delta: number): string {
  const rounded = roundRating(delta);
  if (rounded === 0) return '±0.00';
  return `${rounded > 0 ? '+' : '-'}${Math.abs(rounded).toFixed(2)}`;
}

export type WinRateBand = 'empty' | 'low' | 'mid' | 'high';

export interface WinRateColor {
  band: WinRateBand;
  color: string;
}

/**
 * Win rate is a separate performance signal, not a rating tier. It stays in a
 * cool slate/jade family so it never looks like a player's rating colour.
 */
export function getWinRateColor(games: number, wins: number): WinRateColor {
  if (!Number.isFinite(games) || games <= 0) return { band: 'empty', color: '#5b636c' };
  const rate = Math.max(0, Math.min(1, (Number.isFinite(wins) ? wins : 0) / games));
  if (rate < 0.5) return { band: 'low', color: '#566574' };
  if (rate < 0.7) return { band: 'mid', color: '#0a6b62' };
  return { band: 'high', color: '#17633d' };
}
