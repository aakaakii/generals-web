import {
  RATING_MAX,
  RATING_SURFACE_BG,
  RATING_WHITE,
  accessibleNameColor,
  contrastRatio,
  hslToHex,
  whiteTextBadgeBg,
} from './ratingColorMath.js';

export { contrastRatio };

/**
 * rating 配色（第十六轮）：回到第十三轮的六档常规配色族，每档按区间均分三份。
 *
 * 阈值仍严格为：0 灰；(0,1] 青绿；(1,5] 蓝；(5,10] 紫；(10,13] 橙；
 * (13,16] 偏红橙；(16,20] 深红；>20 动态彩色谱。
 *
 * 常规档内先 value = roundRating(rating)，再 p = (value - lower) / (upper - lower)：
 * p < 1/3 为暗（第十三轮 from 端点）；1/3 <= p < 2/3 为原色（smoothstep(0.5) = 0.5，
 * 即两端的 RGB 中点）；p >= 2/3 为亮（第十三轮 to 端点）。18 个三阶色对浅底
 * #f7f9fa 与白字都达标，因此常规档的 name / identityColor / badgeBg / chartBg
 * 直接使用三阶色，badge 文字与星标固定白色。
 *
 * >20 仍沿同一 S/L 做动态色相循环（hue = 408 + (rating - 20) * 36，每 +10 转
 * 一整圈）：identityColor / 图表色带 / 曲线节点用动态原色；名字文本用同色相、
 * 浅底 4.5:1 的可读深色；badge 底色用同色相压深到白字 4.5:1。
 */

export type RatingTier =
  | 'gray'
  | 'teal'
  | 'blue'
  | 'purple'
  | 'orange'
  | 'redorange'
  | 'crimson'
  | 'over';

/** 会拆成暗/原色/亮三阶的六个常规档 */
export type RatingRegularTier = Exclude<RatingTier, 'gray' | 'over'>;

export type RatingColorFamily = '青绿' | '蓝' | '紫' | '橙' | '偏红橙' | '深红';
export type RatingColorName = RatingColorFamily | '灰';

export type RatingStep = 'dark' | 'original' | 'bright';
export type RatingStepLabel = '暗' | '原色' | '亮';

export const RATING_STEPS: readonly RatingStep[] = ['dark', 'original', 'bright'];

export const RATING_STEP_LABELS: Record<RatingStep, RatingStepLabel> = {
  dark: '暗',
  original: '原色',
  bright: '亮',
};

/** 一个常规档的完整三阶配色；dark / bright 是第十三轮 from / to 端点。 */
export interface RatingColorBand {
  tier: RatingRegularTier;
  /** 主档的中性范围标签，如 '0–1' */
  label: string;
  colorName: RatingColorFamily;
  lower: number;
  upper: number;
  /** 暗：第十三轮 from 端点 */
  dark: string;
  /** 原色：mixRatingColor(dark, bright, 0.5) 的 RGB 中点 */
  original: string;
  /** 亮：第十三轮 to 端点 */
  bright: string;
}

export interface RatingPalette {
  tier: RatingTier;
  /** 分档中性范围标签：'灰' / '0–1' … '16–20' / '20+' */
  label: string;
  /** 主档颜色名（'青绿' … '深红'，0 灰为 '灰'）；>20 是动态色相，没有固定档名 */
  colorName: RatingColorName | null;
  /** 三阶：dark / original / bright；0 灰与 >20 不拆三阶，为 null */
  step: RatingStep | null;
  /** 三阶中文：'暗' / '原色' / '亮'；0 灰与 >20 为 null */
  stepLabel: RatingStepLabel | null;
  /** 名字文本色；常规档即三阶色本身，>20 为同色相、浅底 4.5:1 的可读深色 */
  name: string;
  /** 首字颜色；与 name 相同 */
  nameLead: string;
  /** badge 底色；常规档即三阶色本身（0 为 #5b636c），>20 压深到白字 4.5:1 */
  badgeBg: string;
  /** badge 文字：固定白色 */
  badgeText: string;
  /** 星标颜色：与 badge 文字同为白色 */
  badgeStar: string;
  /** badge 描边；始终为 null */
  badgeEdge: string | null;
  /** rating 曲线背景带颜色；常规档即三阶色，>20 为动态原色 */
  chartBg: string;
  /** 曲线背景带不透明度；所有档位一致 */
  chartOpacity: number;
  /** 曲线节点/身份标记色；常规档即三阶色，>20 为动态原色 */
  identityColor: string;
}

/** 亮色面板底色，对比度按它校验 */
export const RATING_LIGHT_BG = RATING_SURFACE_BG;

/** 主档边界：0 灰，其后每个区间都是 (lower, upper]。 */
export const RATING_BAND_EDGES = [0, 1, 5, 10, 13, 16, 20] as const;

const TIER_LABELS: Record<RatingTier, string> = {
  gray: '灰',
  teal: '0–1',
  blue: '1–5',
  purple: '5–10',
  orange: '10–13',
  redorange: '13–16',
  crimson: '16–20',
  over: '20+',
};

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

function makeBand(
  tier: RatingRegularTier,
  colorName: RatingColorFamily,
  lower: number,
  upper: number,
  dark: string,
  bright: string,
): RatingColorBand {
  return {
    tier,
    label: TIER_LABELS[tier],
    colorName,
    lower,
    upper,
    dark,
    original: mixRatingColor(dark, bright, 0.5),
    bright,
  };
}

/** 第十三轮六档端点；每档三阶色在模块加载时由端点确定（原色取 RGB 中点）。 */
export const RATING_BANDS: readonly RatingColorBand[] = [
  makeBand('teal', '青绿', 0, 1, '#04231f', '#007d6f'),
  makeBand('blue', '蓝', 1, 5, '#06164a', '#2a69d8'),
  makeBand('purple', '紫', 5, 10, '#22055e', '#9540ee'),
  makeBand('orange', '橙', 10, 13, '#4a2000', '#bd5000'),
  makeBand('redorange', '偏红橙', 13, 16, '#5a1800', '#cf3d0d'),
  makeBand('crimson', '深红', 16, 20, '#4a0610', '#d52540'),
];

export interface RatingStepBand {
  tier: RatingRegularTier;
  /** 主档中性范围标签 */
  label: string;
  colorName: RatingColorFamily;
  step: RatingStep;
  stepLabel: RatingStepLabel;
  /** 该子区间在连续 rating 轴上的起点 / 终点 */
  lower: number;
  upper: number;
  color: string;
}

/** 18 个三阶子带：每个常规档均分三份，顺序固定为 暗 → 原色 → 亮。 */
export const RATING_STEP_BANDS: readonly RatingStepBand[] = RATING_BANDS.flatMap((band) => {
  const span = band.upper - band.lower;
  const edges = [band.lower, band.lower + span / 3, band.lower + (span * 2) / 3, band.upper];
  return RATING_STEPS.map((step, index) => ({
    tier: band.tier,
    label: band.label,
    colorName: band.colorName,
    step,
    stepLabel: RATING_STEP_LABELS[step],
    lower: edges[index]!,
    upper: edges[index + 1]!,
    color: band[step],
  }));
});

/** 18 个子带的 19 个边界（主档边界 + 每档两个三等分点）。 */
export const RATING_STEP_EDGES: readonly number[] = [
  ...RATING_STEP_BANDS.map((band) => band.lower),
  RATING_BAND_EDGES[RATING_BAND_EDGES.length - 1]!,
];

function bandFor(value: number): RatingColorBand | null {
  for (const band of RATING_BANDS) {
    if (value > band.lower && value <= band.upper) return band;
  }
  return null;
}

/** value 必须是已 roundRating 的值；p < 1/3 暗，p < 2/3 原色，否则亮。 */
export function ratingStepFor(band: RatingColorBand, value: number): RatingStep {
  const p = (value - band.lower) / (band.upper - band.lower);
  if (p < 1 / 3) return 'dark';
  if (p < 2 / 3) return 'original';
  return 'bright';
}

function grayPalette(): RatingPalette {
  const color = '#5b636c';
  return {
    tier: 'gray',
    label: TIER_LABELS.gray,
    colorName: '灰',
    step: null,
    stepLabel: null,
    name: color,
    nameLead: color,
    badgeBg: color,
    badgeText: RATING_WHITE,
    badgeStar: RATING_WHITE,
    badgeEdge: null,
    chartBg: color,
    chartOpacity: 0.12,
    identityColor: color,
  };
}

/** >20 的动态色相循环：从 20 点的 hue 408 起，每 +10 rating 转一整圈。 */
export const RATING_OVER_HUE_START = 408;
export const RATING_OVER_HUE_PER_RATING = 36;
export const RATING_OVER_SATURATION = 95;
export const RATING_OVER_LIGHTNESS = 59;

/** 已舍入 rating（>20）的色相；20 对应 408。 */
export function ratingOverHue(value: number): number {
  return RATING_OVER_HUE_START + (value - RATING_MAX) * RATING_OVER_HUE_PER_RATING;
}

const overPalettes = new Map<number, RatingPalette>();

function overPalette(value: number): RatingPalette {
  const cached = overPalettes.get(value);
  if (cached) return cached;
  const hue = ratingOverHue(value);
  const identityColor = hslToHex(hue, RATING_OVER_SATURATION, RATING_OVER_LIGHTNESS);
  const name = accessibleNameColor(hue, RATING_OVER_SATURATION, RATING_OVER_LIGHTNESS);
  const badgeBg = whiteTextBadgeBg(hue, RATING_OVER_SATURATION, RATING_OVER_LIGHTNESS);
  const palette: RatingPalette = {
    tier: 'over',
    label: TIER_LABELS.over,
    colorName: null,
    step: null,
    stepLabel: null,
    name,
    nameLead: name,
    badgeBg,
    badgeText: RATING_WHITE,
    badgeStar: RATING_WHITE,
    badgeEdge: null,
    chartBg: identityColor,
    chartOpacity: 0.12,
    identityColor,
  };
  overPalettes.set(value, palette);
  return palette;
}

export function getRatingPalette(rating: number): RatingPalette {
  // 与全站显示共用同一舍入契约：1.005 -> 1.01，20.004 -> 20.00。
  const value = roundRating(rating);
  if (value <= 0) return grayPalette();
  if (value > RATING_MAX) return overPalette(value);

  const band = bandFor(value);
  if (!band) return grayPalette();
  const step = ratingStepFor(band, value);
  const color = band[step];
  return {
    tier: band.tier,
    label: band.label,
    colorName: band.colorName,
    step,
    stepLabel: RATING_STEP_LABELS[step],
    name: color,
    nameLead: color,
    badgeBg: color,
    badgeText: RATING_WHITE,
    badgeStar: RATING_WHITE,
    badgeEdge: null,
    chartBg: color,
    chartOpacity: 0.12,
    identityColor: color,
  };
}

/** 短描述，供 PlayerLabel title / 读屏使用：'青绿 0–1 · 暗' / '0 灰' / '20+'。 */
export function ratingPaletteDescriptor(palette: RatingPalette): string {
  if (palette.colorName && palette.stepLabel) {
    return `${palette.colorName} ${palette.label} · ${palette.stepLabel}`;
  }
  if (palette.tier === 'gray') return '0 灰';
  return palette.label;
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
