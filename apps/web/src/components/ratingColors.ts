import { RATING_WHITE } from './ratingColorMath.js';

export { contrastRatio } from './ratingColorMath.js';

/**
 * Rating 配色（第十八轮）：按用户提供的 8 色表，每 2 分一档。
 *
 * 0 保持灰；常规档为 (0,2] 翡翠绿、(2,4] 电光青、(4,6] 极光蓝、(6,8] 深紫晶、
 * (8,10] 洋红、(10,12] 猩红、(12,14] 熔焰橙、(14,16] 耀眼金；>16 动态彩色。
 *
 * raw 是参考表的原色：用于图表色带、曲线节点、图例色块和身份标记。
 * 名字用同色相、浅底 4.5:1 的可读色；badge 底色压到白字 4.5:1，badge 文字/星标
 * 始终白色。两张派生色都由参考原色沿同色相压深得到，不改变色相身份。
 */

export type RatingTier =
  | 'gray'
  | 'emerald'
  | 'cyan'
  | 'blue'
  | 'violet'
  | 'magenta'
  | 'crimson'
  | 'orange'
  | 'gold'
  | 'over';

export type RatingRegularTier = Exclude<RatingTier, 'gray' | 'over'>;

export type RatingColorName =
  | '翡翠绿'
  | '电光青'
  | '极光蓝'
  | '深紫晶'
  | '洋红'
  | '猩红'
  | '熔焰橙'
  | '耀眼金'
  | '灰';

export const RATING_LIGHT_BG = '#f7f9fa';
export const RATING_OVER_THRESHOLD = 16;
export const RATING_BAND_EDGES = [0, 2, 4, 6, 8, 10, 12, 14, 16] as const;

/** 参考图的 8 个原色，按档位顺序。 */
export const RATING_RAW_COLORS = [
  '#2DDD7C',
  '#16E0F3',
  '#1C7EF5',
  '#963AF2',
  '#F435E1',
  '#F62839',
  '#F96521',
  '#FAD233',
] as const;

/** 同色相、浅底 4.5:1 的可读名字色。 */
export const RATING_OVER_NAME_COLORS = [
  '#158347',
  '#077f8b',
  '#0a6ee8',
  '#963af2',
  '#cf0bbb',
  '#e50a1c',
  '#cc4406',
  '#8b7003',
] as const;

/** 同色相、白字 4.5:1 的 badge 底色。 */
export const RATING_OVER_BADGE_COLORS = [
  '#168849',
  '#07838f',
  '#0b71ef',
  '#963af2',
  '#d50cc1',
  '#ed0a1d',
  '#d34606',
  '#907304',
] as const;

export interface RatingColorBand {
  tier: RatingRegularTier;
  /** 中性范围标签，如 '0–2' */
  label: string;
  colorName: RatingColorName;
  lower: number;
  upper: number;
  /** 参考表原色；用于图表色带、节点、身份标记 */
  raw: string;
  /** 名字可读色 */
  name: string;
  /** 白字 badge 底色 */
  badgeBg: string;
}

export const RATING_BANDS: readonly RatingColorBand[] = [
  { tier: 'emerald', label: '0–2', colorName: '翡翠绿', lower: 0, upper: 2, raw: RATING_RAW_COLORS[0], name: RATING_OVER_NAME_COLORS[0], badgeBg: RATING_OVER_BADGE_COLORS[0] },
  { tier: 'cyan', label: '2–4', colorName: '电光青', lower: 2, upper: 4, raw: RATING_RAW_COLORS[1], name: RATING_OVER_NAME_COLORS[1], badgeBg: RATING_OVER_BADGE_COLORS[1] },
  { tier: 'blue', label: '4–6', colorName: '极光蓝', lower: 4, upper: 6, raw: RATING_RAW_COLORS[2], name: RATING_OVER_NAME_COLORS[2], badgeBg: RATING_OVER_BADGE_COLORS[2] },
  { tier: 'violet', label: '6–8', colorName: '深紫晶', lower: 6, upper: 8, raw: RATING_RAW_COLORS[3], name: RATING_OVER_NAME_COLORS[3], badgeBg: RATING_OVER_BADGE_COLORS[3] },
  { tier: 'magenta', label: '8–10', colorName: '洋红', lower: 8, upper: 10, raw: RATING_RAW_COLORS[4], name: RATING_OVER_NAME_COLORS[4], badgeBg: RATING_OVER_BADGE_COLORS[4] },
  { tier: 'crimson', label: '10–12', colorName: '猩红', lower: 10, upper: 12, raw: RATING_RAW_COLORS[5], name: RATING_OVER_NAME_COLORS[5], badgeBg: RATING_OVER_BADGE_COLORS[5] },
  { tier: 'orange', label: '12–14', colorName: '熔焰橙', lower: 12, upper: 14, raw: RATING_RAW_COLORS[6], name: RATING_OVER_NAME_COLORS[6], badgeBg: RATING_OVER_BADGE_COLORS[6] },
  { tier: 'gold', label: '14–16', colorName: '耀眼金', lower: 14, upper: 16, raw: RATING_RAW_COLORS[7], name: RATING_OVER_NAME_COLORS[7], badgeBg: RATING_OVER_BADGE_COLORS[7] },
];

export interface RatingPalette {
  tier: RatingTier;
  /** 范围/动态标签：'灰' / '0–2' … '14–16' / '动态彩色' */
  label: string;
  colorName: RatingColorName | null;
  /** 名字文本色；>16 为代表色回退，字母由 CSS 动画逐字换色 */
  name: string;
  nameLead: string;
  /** badge 底色 */
  badgeBg: string;
  /** badge 文字：固定白色 */
  badgeText: string;
  badgeStar: string;
  badgeEdge: string | null;
  /** 图表色带/节点；常规档为 raw */
  chartBg: string;
  chartOpacity: number;
  identityColor: string;
}

const GRAY_COLOR = '#5b636c';

function grayPalette(): RatingPalette {
  return {
    tier: 'gray',
    label: '灰',
    colorName: '灰',
    name: GRAY_COLOR,
    nameLead: GRAY_COLOR,
    badgeBg: GRAY_COLOR,
    badgeText: RATING_WHITE,
    badgeStar: RATING_WHITE,
    badgeEdge: null,
    chartBg: GRAY_COLOR,
    chartOpacity: 0.12,
    identityColor: GRAY_COLOR,
  };
}

/** >16：统一动态彩色；具体色相和逐字 delay 由 PlayerLabel/CSS 动画给出。 */
function overPalette(): RatingPalette {
  const fallback = RATING_OVER_NAME_COLORS[3];
  return {
    tier: 'over',
    label: '动态彩色',
    colorName: null,
    name: fallback,
    nameLead: fallback,
    badgeBg: RATING_OVER_BADGE_COLORS[3],
    badgeText: RATING_WHITE,
    badgeStar: RATING_WHITE,
    badgeEdge: null,
    chartBg: RATING_RAW_COLORS[3],
    chartOpacity: 0.12,
    identityColor: RATING_RAW_COLORS[3],
  };
}

export function getRatingPalette(rating: number): RatingPalette {
  const value = roundRating(rating);
  if (value <= 0) return grayPalette();
  if (value > RATING_OVER_THRESHOLD) return overPalette();
  const band = RATING_BANDS.find((candidate) => value > candidate.lower && value <= candidate.upper) ?? RATING_BANDS[0]!;
  return {
    tier: band.tier,
    label: band.label,
    colorName: band.colorName,
    name: band.name,
    nameLead: band.name,
    badgeBg: band.badgeBg,
    badgeText: RATING_WHITE,
    badgeStar: RATING_WHITE,
    badgeEdge: null,
    chartBg: band.raw,
    chartOpacity: 0.12,
    identityColor: band.raw,
  };
}

/** 短描述，供 PlayerLabel title / 读屏使用：'翡翠绿 0–2' / '0 灰' / '>16 动态彩色'。 */
export function ratingPaletteDescriptor(palette: RatingPalette): string {
  if (palette.tier === 'gray') return '0 灰';
  if (palette.tier === 'over') return '>16 动态彩色';
  return palette.colorName ? `${palette.colorName} ${palette.label}` : palette.label;
}

/** 固定两位小数；0.01 显示 0.01，-0.00 归一成 0.00。 */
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
