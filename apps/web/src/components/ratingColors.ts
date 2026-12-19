/**
 * rating 分档配色。阈值严格为：0 灰；(0,1] 青绿；(1,5] 蓝；(5,10] 紫；
 * (10,13] 橙；(13,16] 偏红橙；(16,20] 深红；>20 黑红。
 * 只给颜色与格式，结构交给 PlayerLabel，测试共用同一份。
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
  /** 名字主色；黑红档为除首字外的深红 */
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
}

const INK = '#15171c';
const WHITE = '#ffffff';
/** 黑红档的深红 */
const BLACK_RED = '#8f1220';

/** 亮色面板底色，对比度按它校验 */
export const RATING_LIGHT_BG = '#f7f9fa';

const BANDS: Array<{ upTo: number; tier: RatingTier; label: string; color: string }> = [
  { upTo: 0, tier: 'gray', label: '灰', color: '#5b636c' },
  { upTo: 1, tier: 'teal', label: '青绿', color: '#0a6b62' },
  { upTo: 5, tier: 'blue', label: '蓝', color: '#1b4fc4' },
  { upTo: 10, tier: 'purple', label: '紫', color: '#6d28d9' },
  { upTo: 13, tier: 'orange', label: '橙', color: '#a85a00' },
  { upTo: 16, tier: 'redorange', label: '偏红橙', color: '#b8430f' },
  { upTo: 20, tier: 'crimson', label: '深红', color: '#a11b2d' },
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

export function getRatingPalette(rating: number): RatingPalette {
  const value = Number.isFinite(rating) ? rating : 0;
  const band = BANDS.find((item) => value <= item.upTo);
  if (!band) {
    return {
      tier: 'blackred',
      label: '黑红',
      name: BLACK_RED,
      nameLead: INK,
      badgeBg: BLACK_RED,
      badgeText: readableOn(BLACK_RED),
      badgeStar: INK,
      badgeEdge: INK,
    };
  }
  const badgeText = readableOn(band.color);
  return {
    tier: band.tier,
    label: band.label,
    name: band.color,
    nameLead: band.color,
    badgeBg: band.color,
    badgeText,
    badgeStar: badgeText,
    badgeEdge: null,
  };
}

/** 固定两位小数；0.01 显示 0.01，-0.00 归一成 0.00 */
export function formatRating(rating: number): string {
  const value = Number.isFinite(rating) ? rating : 0;
  const rounded = Math.round(value * 100) / 100;
  if (rounded === 0) return '0.00';
  return rounded.toFixed(2);
}

/** 增量两位小数，带符号 */
export function formatRatingDelta(delta: number): string {
  const value = Number.isFinite(delta) ? delta : 0;
  const rounded = Math.round(value * 100) / 100;
  if (rounded === 0) return '±0.00';
  return `${rounded > 0 ? '+' : '-'}${Math.abs(rounded).toFixed(2)}`;
}
