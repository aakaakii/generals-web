import { describe, expect, it } from 'vitest';
import {
  RATING_MAX,
  RATING_SURFACE_BG,
  RATING_WHITE,
  accessibleNameColor,
  contrastRatio,
  hslToHex,
  whiteTextBadgeBg,
} from './ratingColorMath.js';

describe('rating 颜色数学', () => {
  it('暴露亮底、白字与 rating 上限常量', () => {
    expect(RATING_SURFACE_BG).toBe('#f7f9fa');
    expect(RATING_WHITE).toBe('#ffffff');
    expect(RATING_MAX).toBe(20);
  });

  it('hslToHex 覆盖基本色相，并把超过 360 / 负的 hue 回绕', () => {
    expect(hslToHex(0, 100, 50)).toBe('#ff0000');
    expect(hslToHex(120, 100, 50)).toBe('#00ff00');
    expect(hslToHex(240, 100, 50)).toBe('#0000ff');
    expect(hslToHex(408, 95, 59)).toBe('#fad233');
    expect(hslToHex(408, 95, 59)).toBe(hslToHex(48, 95, 59));
    expect(hslToHex(-312, 95, 59)).toBe(hslToHex(48, 95, 59));
    expect(hslToHex(360, 95, 59)).toBe(hslToHex(0, 95, 59));
  });

  it('contrastRatio 与 WCAG 端点一致', () => {
    expect(contrastRatio('#000000', '#ffffff')).toBeCloseTo(21, 5);
    expect(contrastRatio('#ffffff', '#ffffff')).toBeCloseTo(1, 10);
    expect(contrastRatio('#5b636c', '#ffffff')).toBeGreaterThanOrEqual(4.5);
    expect(contrastRatio('#f7f9fa', '#ffffff')).toBeLessThan(1.2);
    expect(contrastRatio('#007d6f', '#f7f9fa')).toBeGreaterThan(4.5);
  });

  it('accessibleNameColor 把亮色压到浅底 4.5:1 的最近 lightness，暗色原样返回', () => {
    const raw = hslToHex(48, 95, 59);
    expect(contrastRatio(raw, RATING_SURFACE_BG)).toBeLessThan(4.5);
    const name = accessibleNameColor(48, 95, 59);
    expect(name).not.toBe(raw);
    expect(contrastRatio(name, RATING_SURFACE_BG)).toBeGreaterThanOrEqual(4.5);

    const dark = hslToHex(48, 95, 20);
    expect(contrastRatio(dark, RATING_SURFACE_BG)).toBeGreaterThanOrEqual(4.5);
    expect(accessibleNameColor(48, 95, 20)).toBe(dark);
  });

  it('whiteTextBadgeBg 只在白字不足 4.5:1 时压深，已达标时原样返回', () => {
    const raw = hslToHex(48, 95, 59);
    expect(contrastRatio(raw, RATING_WHITE)).toBeLessThan(4.5);
    const badge = whiteTextBadgeBg(48, 95, 59);
    expect(badge).not.toBe(raw);
    expect(contrastRatio(badge, RATING_WHITE)).toBeGreaterThanOrEqual(4.5);

    const dark = hslToHex(48, 95, 20);
    expect(contrastRatio(dark, RATING_WHITE)).toBeGreaterThanOrEqual(4.5);
    expect(whiteTextBadgeBg(48, 95, 20)).toBe(dark);
  });

  it('>20 的整个色相循环都有浅底可读名字色与白字可读 badge 底色', () => {
    for (let step = 0; step < 36; step += 1) {
      const hue = 408 + step * 10;
      const raw = hslToHex(hue, 95, 59);
      const name = accessibleNameColor(hue, 95, 59);
      const badge = whiteTextBadgeBg(hue, 95, 59);
      expect(contrastRatio(name, RATING_SURFACE_BG), `name at hue ${hue}`).toBeGreaterThanOrEqual(4.5);
      expect(contrastRatio(badge, RATING_WHITE), `badge at hue ${hue}`).toBeGreaterThanOrEqual(4.5);
      if (contrastRatio(raw, RATING_SURFACE_BG) >= 4.5) {
        expect(name, `raw name kept at hue ${hue}`).toBe(raw);
      } else {
        expect(name, `name darkened at hue ${hue}`).not.toBe(raw);
      }
      if (contrastRatio(raw, RATING_WHITE) >= 4.5) {
        expect(badge, `raw badge kept at hue ${hue}`).toBe(raw);
      } else {
        expect(badge, `badge darkened at hue ${hue}`).not.toBe(raw);
      }
    }
  });
});
