/**
 * Rating 配色用到的颜色数学：sRGB 相对亮度/对比度、HSL→hex，以及 >20 动态
 * 色相循环派生“浅底可读名字色”和“白字可读 badge 底色”的 helper。
 *
 * 0–20 的六档端点与较暗/较亮两份颜色在 ratingColors.ts；本文件不保存连续谱桶表。
 */

export const RATING_SURFACE_BG = '#f7f9fa';
export const RATING_WHITE = '#ffffff';
export const RATING_MAX = 20;

function channel(value: number): number {
  const s = value / 255;
  return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
}

export function contrastRatio(a: string, b: string): number {
  const luminance = (hex: string): number => {
    const n = parseInt(hex.slice(1), 16);
    return (
      0.2126 * channel((n >> 16) & 255) +
      0.7152 * channel((n >> 8) & 255) +
      0.0722 * channel(n & 255)
    );
  };
  const la = luminance(a);
  const lb = luminance(b);
  return (Math.max(la, lb) + 0.05) / (Math.min(la, lb) + 0.05);
}

function hslToRgb(h: number, s: number, l: number): [number, number, number] {
  const hue = (((h % 360) + 360) % 360) / 360;
  const saturation = s / 100;
  const lightness = l / 100;
  const c = (1 - Math.abs(2 * lightness - 1)) * saturation;
  const x = c * (1 - Math.abs(((hue * 6) % 2) - 1));
  const m = lightness - c / 2;
  let rgb: [number, number, number];
  switch (Math.floor(hue * 6)) {
    case 0:
      rgb = [c, x, 0];
      break;
    case 1:
      rgb = [x, c, 0];
      break;
    case 2:
      rgb = [0, c, x];
      break;
    case 3:
      rgb = [0, x, c];
      break;
    case 4:
      rgb = [x, 0, c];
      break;
    default:
      rgb = [c, 0, x];
  }
  return rgb.map((value) => Math.round((value + m) * 255)) as [number, number, number];
}

const pack = ([r, g, b]: [number, number, number]): number => (r << 16) | (g << 8) | b;
const toHex = ([r, g, b]: [number, number, number]): string =>
  `#${pack([r, g, b]).toString(16).padStart(6, '0')}`;

/** 任意 hue/saturation/lightness 的 sRGB hex；hue 可超出 360 并自动回绕。 */
export function hslToHex(h: number, s: number, l: number): string {
  return toHex(hslToRgb(h, s, l));
}

/** 名字文本：同 hue/saturation 下，满足浅底 4.5:1 的最接近 lightness。 */
export function accessibleNameColor(h: number, s: number, l: number): string {
  const raw = toHex(hslToRgb(h, s, l));
  if (contrastRatio(raw, RATING_SURFACE_BG) >= 4.5) return raw;
  let lo = 0;
  let hi = l;
  for (let iteration = 0; iteration < 24; iteration += 1) {
    const mid = (lo + hi) / 2;
    if (contrastRatio(toHex(hslToRgb(h, s, mid)), RATING_SURFACE_BG) >= 4.5) lo = mid;
    else hi = mid;
  }
  return toHex(hslToRgb(h, s, lo));
}

/**
 * badge 底色：同 hue/saturation 下，白字对比度 >= 4.5:1 的最近 lightness。
 * 输入色已达标时原样返回；否则只压深（降低 lightness），不再改走墨字。
 */
export function whiteTextBadgeBg(h: number, s: number, l: number): string {
  const raw = toHex(hslToRgb(h, s, l));
  if (contrastRatio(raw, RATING_WHITE) >= 4.5) return raw;
  let lo = 0;
  let hi = l;
  for (let iteration = 0; iteration < 24; iteration += 1) {
    const mid = (lo + hi) / 2;
    if (contrastRatio(toHex(hslToRgb(h, s, mid)), RATING_WHITE) >= 4.5) lo = mid;
    else hi = mid;
  }
  return toHex(hslToRgb(h, s, lo));
}
