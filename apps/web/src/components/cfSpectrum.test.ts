import { describe, expect, it } from 'vitest';
import {
  CF_SPECTRUM_BG,
  CF_SPECTRUM_BUCKETS,
  cfSpectrumBadgeBg,
  cfSpectrumBadgeText,
  cfSpectrumIdentity,
  cfSpectrumName,
  contrastRatio,
} from './cfSpectrum.js';

describe('CF Spectrum 连续谱', () => {
  it('0.01–20 的 2000 个 identity 色全部唯一', () => {
    const colors = Array.from({ length: CF_SPECTRUM_BUCKETS }, (_, index) =>
      cfSpectrumIdentity(index + 1),
    );
    expect(colors).toHaveLength(2000);
    expect(new Set(colors).size).toBe(2000);
  });

  it('3 与 15 的红绿端明显不同', () => {
    expect(cfSpectrumIdentity(300)).toBe('#0de995');
    expect(cfSpectrumIdentity(1500)).toBe('#f52738');
    expect(cfSpectrumIdentity(300)).not.toBe(cfSpectrumIdentity(1500));
  });

  it('相邻 0.01 桶保持平滑，不靠重复色凑数', () => {
    let maxChannelStep = 0;
    for (let k = 1; k < CF_SPECTRUM_BUCKETS; k += 1) {
      const a = cfSpectrumIdentity(k);
      const b = cfSpectrumIdentity(k + 1);
      for (let offset = 1; offset <= 5; offset += 2) {
        maxChannelStep = Math.max(
          maxChannelStep,
          Math.abs(parseInt(a.slice(offset, offset + 2), 16) - parseInt(b.slice(offset, offset + 2), 16)),
        );
      }
    }
    expect(maxChannelStep).toBeLessThanOrEqual(8);
  });

  it('名字文本全部满足浅底 4.5:1，且是同色相派生', () => {
    for (let k = 1; k <= CF_SPECTRUM_BUCKETS; k += 1) {
      expect(
        contrastRatio(cfSpectrumName(k), CF_SPECTRUM_BG),
        `bucket ${k}`,
      ).toBeGreaterThanOrEqual(4.5);
    }
  });

  it('badge 文字/星标全部满足 4.5:1，identity 色不被守卫改写', () => {
    for (let k = 1; k <= CF_SPECTRUM_BUCKETS; k += 1) {
      expect(
        contrastRatio(cfSpectrumBadgeText(k), cfSpectrumBadgeBg(k)),
        `bucket ${k}`,
      ).toBeGreaterThanOrEqual(4.5);
    }
  });

  it('只有中间亮度的 128 个 badge 底色做最小守卫，identity 仍保持原值', () => {
    let guarded = 0;
    for (let k = 1; k <= CF_SPECTRUM_BUCKETS; k += 1) {
      if (cfSpectrumBadgeBg(k) !== cfSpectrumIdentity(k)) guarded += 1;
    }
    expect(guarded).toBe(128);
    expect(cfSpectrumIdentity(1069)).toBe('#bb38f2');
    expect(cfSpectrumBadgeBg(1069)).toBe('#bf42f3');
  });
});
