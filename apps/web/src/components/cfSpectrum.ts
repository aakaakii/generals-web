/**
 * CF Spectrum：0.01–20 的 2000 桶连续 rating 身份色。
 *
 * 设计稿给的是段头 HSL；这里按提案在相邻 stops 间线性插值 HSL，再转 RGB。
 * HSL 取整后会有重复色，所以第 1..2000 桶按顺序做 L∞ 最近邻碰撞消解，
 * 最终 2000 个 identity 色互不相同。
 *
 * 混合方案：
 * - identity 色用于图表色带、曲线节点和身份标记；
 * - 名字文本用同 hue/saturation、降低 lightness 到刚好满足浅底 4.5:1 的最近点；
 * - badge 文字/星标固定白色；badge 底色用同 hue/saturation 压深到白字 4.5:1。
 *   守卫只作用于 badge 底色，identity 色不变。
 */

export const CF_SPECTRUM_BG = '#f7f9fa';
export const CF_SPECTRUM_WHITE = '#ffffff';
export const CF_SPECTRUM_BUCKETS = 2000;
export const CF_SPECTRUM_MAX = 20;
export const CF_SPECTRUM_BUCKET_STEP = 0.01;

/** [rating, H, S, L]；rating 0.01 是首桶，20 是末桶。 */
export const CF_SPECTRUM_STOPS: ReadonlyArray<readonly [number, number, number, number]> = [
  [0.01, 145, 62, 55],
  [2.5, 150, 88, 48],
  [5, 185, 90, 52],
  [7.5, 220, 92, 54],
  [10, 270, 88, 59],
  [12.5, 315, 90, 58],
  [15, 355, 92, 56],
  [17.5, 385, 95, 55],
  [20, 408, 95, 59],
];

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

/** 任意 hue/saturation/lightness 的 sRGB hex（与 CF Spectrum 桶同一套 HSL→RGB）。 */
export function hslToHex(h: number, s: number, l: number): string {
  return toHex(hslToRgb(h, s, l));
}

/** 从 base 出发按 L∞（切比雪夫）距离由近到远找第一个未占用 RGB。 */
function uniqueColor(base: [number, number, number], used: Set<number>): [number, number, number] {
  if (!used.has(pack(base))) {
    used.add(pack(base));
    return base;
  }
  for (let d = 1; d <= 255; d += 1) {
    for (let dr = -d; dr <= d; dr += 1) {
      for (let dg = -d; dg <= d; dg += 1) {
        for (let db = -d; db <= d; db += 1) {
          if (Math.max(Math.abs(dr), Math.abs(dg), Math.abs(db)) !== d) continue;
          const r = base[0] + dr;
          const g = base[1] + dg;
          const b = base[2] + db;
          if (r < 0 || r > 255 || g < 0 || g > 255 || b < 0 || b > 255) continue;
          const candidate: [number, number, number] = [r, g, b];
          const key = pack(candidate);
          if (!used.has(key)) {
            used.add(key);
            return candidate;
          }
        }
      }
    }
  }
  throw new Error('CF Spectrum RGB 颜色空间已耗尽');
}

/** 第 k 桶（1..2000）的原始 HSL；用于派生名字色与 badge 可读性守卫。 */
function rawHsl(k: number): [number, number, number] {
  const rating = k / 100;
  let index = 0;
  while (index + 1 < CF_SPECTRUM_STOPS.length - 1 && rating > CF_SPECTRUM_STOPS[index + 1]![0]) {
    index += 1;
  }
  const a = CF_SPECTRUM_STOPS[index]!;
  const b = CF_SPECTRUM_STOPS[index + 1]!;
  const t = (rating - a[0]) / (b[0] - a[0]);
  return [a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t, a[3] + (b[3] - a[3]) * t];
}

function buildRawPalette(): string[] {
  const used = new Set<number>();
  const palette = new Array<string>(CF_SPECTRUM_BUCKETS + 1);
  for (let k = 1; k <= CF_SPECTRUM_BUCKETS; k += 1) {
    const [h, s, l] = rawHsl(k);
    palette[k] = toHex(uniqueColor(hslToRgb(h, s, l), used));
  }
  return palette;
}

/** 名字文本：同 hue/saturation 下，满足浅底 4.5:1 的最接近 lightness。 */
export function accessibleNameColor(h: number, s: number, l: number): string {
  const raw = toHex(hslToRgb(h, s, l));
  if (contrastRatio(raw, CF_SPECTRUM_BG) >= 4.5) return raw;
  let lo = 0;
  let hi = l;
  for (let iteration = 0; iteration < 24; iteration += 1) {
    const mid = (lo + hi) / 2;
    if (contrastRatio(toHex(hslToRgb(h, s, mid)), CF_SPECTRUM_BG) >= 4.5) lo = mid;
    else hi = mid;
  }
  return toHex(hslToRgb(h, s, lo));
}

/**
 * badge 底色：同 hue/saturation 下，白字对比度 >= 4.5:1 的最近 lightness。
 * 原色已达标时原样返回；否则只压深（降低 lightness），不再改走墨字。
 */
export function whiteTextBadgeBg(h: number, s: number, l: number): string {
  const raw = toHex(hslToRgb(h, s, l));
  if (contrastRatio(raw, CF_SPECTRUM_WHITE) >= 4.5) return raw;
  let lo = 0;
  let hi = l;
  for (let iteration = 0; iteration < 24; iteration += 1) {
    const mid = (lo + hi) / 2;
    if (contrastRatio(toHex(hslToRgb(h, s, mid)), CF_SPECTRUM_WHITE) >= 4.5) lo = mid;
    else hi = mid;
  }
  return toHex(hslToRgb(h, s, lo));
}

interface CfSpectrumTables {
  identity: string[];
  name: string[];
  badgeBg: string[];
}

let tables: CfSpectrumTables | null = null;

function ensureTables(): CfSpectrumTables {
  if (tables) return tables;
  const identity = buildRawPalette();
  const name = new Array<string>(CF_SPECTRUM_BUCKETS + 1);
  const badgeBg = new Array<string>(CF_SPECTRUM_BUCKETS + 1);
  for (let k = 1; k <= CF_SPECTRUM_BUCKETS; k += 1) {
    const [h, s, l] = rawHsl(k);
    const identityColor = identity[k]!;
    name[k] = accessibleNameColor(h, s, l);
    // identity 本身已能托住白字时原样使用；否则按同 hue/saturation 压深。
    badgeBg[k] =
      contrastRatio(identityColor, CF_SPECTRUM_WHITE) >= 4.5
        ? identityColor
        : whiteTextBadgeBg(h, s, l);
  }
  tables = { identity, name, badgeBg };
  return tables;
}

function bucket(k: number): number {
  if (!Number.isInteger(k) || k < 1 || k > CF_SPECTRUM_BUCKETS) {
    throw new RangeError(`CF Spectrum bucket must be an integer in 1..${CF_SPECTRUM_BUCKETS}`);
  }
  return k;
}

/** 原始 CF Spectrum identity 色（碰撞消解后）。 */
export function cfSpectrumIdentity(k: number): string {
  return ensureTables().identity[bucket(k)]!;
}

/** 名字文本用的同色相可读深色（浅底 4.5:1）。 */
export function cfSpectrumName(k: number): string {
  return ensureTables().name[bucket(k)]!;
}

/** badge 底色：同 hue/saturation 压深到白字 4.5:1；identity 色不变。 */
export function cfSpectrumBadgeBg(k: number): string {
  return ensureTables().badgeBg[bucket(k)]!;
}

/** badge 文字/星标色：所有桶固定白色（底色已保证白字 4.5:1）。 */
export function cfSpectrumBadgeText(k: number): string {
  bucket(k);
  return CF_SPECTRUM_WHITE;
}
