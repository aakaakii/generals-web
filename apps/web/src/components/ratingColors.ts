import {
  CF_SPECTRUM_BG,
  CF_SPECTRUM_BUCKETS,
  CF_SPECTRUM_MAX,
  cfSpectrumBadgeBg,
  cfSpectrumBadgeText,
  cfSpectrumIdentity,
  cfSpectrumName,
  contrastRatio,
  readableOn,
} from './cfSpectrum.js';

export { contrastRatio };

/**
 * rating 配色。分档阈值仍严格为：0 灰；(0,1] 青绿；(1,5] 蓝；(5,10] 紫；
 * (10,13] 橙；(13,16] 偏红橙；(16,20] 深红；>20 黑红。
 *
 * 0–20 的身份色来自 CF Spectrum 的 2000 桶连续谱：badge 底色、图表色带、
 * 曲线节点用谱色；名字文本用同色相、满足浅底 4.5:1 的最近可读深色。
 * 黑红档 (>20) 保留首字墨黑 + 红字与更黑的曲线背景；0 和非法值回退灰色。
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
  /** 名字文本色；0–20 为同色相可读深色，黑红档为除首字外的红色 */
  name: string;
  /** 首字颜色；只有黑红档是墨黑 */
  nameLead: string;
  /** badge 底色；0–20 为 CF Spectrum identity（少数桶做最小可读性守卫） */
  badgeBg: string;
  /** badge 文字：深底白字、浅底墨字，取对比度更高者 */
  badgeText: string;
  /** 星标颜色 */
  badgeStar: string;
  /** badge 描边；无描边为 null */
  badgeEdge: string | null;
  /** rating 曲线背景带颜色；0–20 为原始 CF Spectrum identity */
  chartBg: string;
  /** 曲线背景带不透明度；黑红档比普通分档更厚，确保在亮色面板上读成黑色 */
  chartOpacity: number;
  /** 曲线节点/身份标记用的原始 CF Spectrum identity；黑红档为红 */
  identityColor: string;
}

const INK = '#15171c';

/** 亮色面板底色，对比度按它校验 */
export const RATING_LIGHT_BG = CF_SPECTRUM_BG;

const TIER_LABELS: Record<RatingTier, string> = {
  gray: '灰',
  teal: '0–1',
  blue: '1–5',
  purple: '5–10',
  orange: '10–13',
  redorange: '13–16',
  crimson: '16–20',
  blackred: '20+',
};

function tierFor(value: number): RatingTier {
  if (value <= 0) return 'gray';
  if (value <= 1) return 'teal';
  if (value <= 5) return 'blue';
  if (value <= 10) return 'purple';
  if (value <= 13) return 'orange';
  if (value <= 16) return 'redorange';
  if (value <= 20) return 'crimson';
  return 'blackred';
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

function grayPalette(): RatingPalette {
  const color = '#5b636c';
  const badgeText = readableOn(color);
  return {
    tier: 'gray',
    label: TIER_LABELS.gray,
    name: color,
    nameLead: color,
    badgeBg: color,
    badgeText,
    badgeStar: badgeText,
    badgeEdge: null,
    chartBg: color,
    chartOpacity: 0.12,
    identityColor: color,
  };
}

function blackredPalette(value: number): RatingPalette {
  const color = '#d52540';
  const badgeText = readableOn(color);
  return {
    tier: 'blackred',
    label: TIER_LABELS.blackred,
    name: color,
    nameLead: INK,
    badgeBg: color,
    badgeText,
    badgeStar: badgeText,
    badgeEdge: INK,
    chartBg: mixRatingColor('#111418', '#20242b', (value - 20) / 10),
    chartOpacity: 0.3,
    identityColor: color,
  };
}

export function getRatingPalette(rating: number): RatingPalette {
  // 与全站显示共用同一舍入契约：1.005 -> 1.01，20.004 -> 20.00。
  const value = roundRating(rating);
  if (value <= 0) return grayPalette();
  if (value > CF_SPECTRUM_MAX) return blackredPalette(value);

  const k = Math.min(
    CF_SPECTRUM_BUCKETS,
    Math.max(1, Math.round(value * 100)),
  );
  const tier = tierFor(value);
  const name = cfSpectrumName(k);
  const badgeBg = cfSpectrumBadgeBg(k);
  const badgeText = cfSpectrumBadgeText(k);
  const identityColor = cfSpectrumIdentity(k);
  return {
    tier,
    label: TIER_LABELS[tier],
    name,
    nameLead: name,
    badgeBg,
    badgeText,
    badgeStar: badgeText,
    badgeEdge: null,
    chartBg: identityColor,
    chartOpacity: 0.12,
    identityColor,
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
