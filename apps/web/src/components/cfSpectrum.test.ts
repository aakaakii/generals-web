import { describe, expect, it } from 'vitest';
import {
  CF_SPECTRUM_BG,
  CF_SPECTRUM_BUCKETS,
  CF_SPECTRUM_WHITE,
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

  it('badge 文字/星标全部固定白色，且白字对 badge 底色 >= 4.5:1', () => {
    for (let k = 1; k <= CF_SPECTRUM_BUCKETS; k += 1) {
      expect(cfSpectrumBadgeText(k), `bucket ${k}`).toBe(CF_SPECTRUM_WHITE);
      expect(
        contrastRatio(cfSpectrumBadgeText(k), cfSpectrumBadgeBg(k)),
        `bucket ${k}`,
      ).toBeGreaterThanOrEqual(4.5);
    }
  });

  it('badge 底色只在白字不足 4.5:1 时压深，identity 2000 桶保持原值', () => {
    let guarded = 0;
    let kept = 0;
    for (let k = 1; k <= CF_SPECTRUM_BUCKETS; k += 1) {
      const identity = cfSpectrumIdentity(k);
      const badgeBg = cfSpectrumBadgeBg(k);
      if (contrastRatio(identity, CF_SPECTRUM_WHITE) >= 4.5) {
        expect(badgeBg, `bucket ${k}`).toBe(identity);
        kept += 1;
      } else {
        expect(badgeBg, `bucket ${k}`).not.toBe(identity);
        expect(contrastRatio(badgeBg, CF_SPECTRUM_WHITE), `bucket ${k}`).toBeGreaterThanOrEqual(4.5);
        guarded += 1;
      }
    }
    expect(guarded).toBeGreaterThan(0);
    expect(kept).toBeGreaterThan(0);
    expect(guarded + kept).toBe(CF_SPECTRUM_BUCKETS);
    // 典型中间亮度桶：identity 不变，只把 badge 底色压深到白字可读。
    expect(cfSpectrumIdentity(1069)).toBe('#bb38f2');
    expect(cfSpectrumBadgeBg(1069)).toBe('#b82bf2');
    expect(cfSpectrumBadgeBg(1069)).not.toBe(cfSpectrumIdentity(1069));
    // 末桶同样只压深 badge 底色，identity 仍是 CF Spectrum 原色。
    expect(cfSpectrumIdentity(2000)).toBe('#f9d132');
    expect(cfSpectrumBadgeBg(2000)).toBe('#8f7304');
  });
});
