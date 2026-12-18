import { describe, expect, it } from 'vitest';
import {
  BASE_GOLD,
  BASE_IVORY,
  BASE_SHADOW,
  colorLuminance,
  MAP_BACKGROUND,
  MOUNTAIN_PLATE,
  NEUTRAL_PLATE,
  OCEAN_PLATE,
  qualityPixelRatio,
  qualityTextResolution,
  REMEMBERED_MOUNTAIN_PLATE,
  REMEMBERED_OCEAN_PLATE,
  REMEMBERED_PLATE,
} from './boardTheme.js';

describe('terrain knowledge contrast ladder', () => {
  it('orders unseen fog below remembered terrain below visible neutral land', () => {
    const fog = colorLuminance(MAP_BACKGROUND);
    const remembered = colorLuminance(REMEMBERED_PLATE);
    const visible = colorLuminance(NEUTRAL_PLATE);
    expect(fog).toBeLessThan(remembered);
    expect(remembered).toBeLessThan(visible);
    expect(visible - remembered).toBeGreaterThan(35);
    expect(remembered - fog).toBeGreaterThan(20);
  });

  it('separates live ocean from visible empty land by hue and luminance', () => {
    expect(colorLuminance(OCEAN_PLATE) - colorLuminance(NEUTRAL_PLATE)).toBeGreaterThan(10);
    expect((OCEAN_PLATE & 0xff) - ((OCEAN_PLATE >> 16) & 0xff)).toBeGreaterThan(80);
  });

  it('keeps remembered terrain cold and darker than every live counterpart', () => {
    expect(colorLuminance(REMEMBERED_MOUNTAIN_PLATE)).toBeLessThan(colorLuminance(MOUNTAIN_PLATE));
    expect(colorLuminance(REMEMBERED_OCEAN_PLATE)).toBeLessThan(colorLuminance(OCEAN_PLATE));
    // Remembered plates are blue-dominant, not warm.
    for (const plate of [REMEMBERED_PLATE, REMEMBERED_MOUNTAIN_PLATE, REMEMBERED_OCEAN_PLATE]) {
      const r = (plate >> 16) & 0xff;
      const b = plate & 0xff;
      expect(b).toBeGreaterThan(r);
    }
  });

  it('keeps the royal mark warm ivory/gold against a dark separator', () => {
    expect(colorLuminance(BASE_IVORY)).toBeGreaterThan(200);
    expect(colorLuminance(BASE_GOLD)).toBeGreaterThan(150);
    expect(colorLuminance(BASE_SHADOW)).toBeLessThan(30);
    for (const color of [BASE_IVORY, BASE_GOLD]) {
      const r = (color >> 16) & 0xff;
      const g = (color >> 8) & 0xff;
      const b = color & 0xff;
      expect(r).toBeGreaterThanOrEqual(g);
      expect(g).toBeGreaterThan(b);
    }
  });
});

describe('quality resolution policy', () => {
  it('lowers low quality even on 1x displays and caps standard at 2x', () => {
    expect(qualityPixelRatio(1, 'low')).toBe(0.75);
    expect(qualityPixelRatio(3, 'low')).toBe(0.75);
    expect(qualityPixelRatio(1.5, 'low')).toBe(0.75);
    expect(qualityPixelRatio(0.5, 'low')).toBe(0.375);
    expect(qualityPixelRatio(3, 'standard')).toBe(2);
    expect(qualityPixelRatio(1.5, 'standard')).toBe(1.5);
    expect(qualityPixelRatio(1, 'standard')).toBe(1);
    expect(qualityPixelRatio(Number.NaN, 'low')).toBe(0.75);
    expect(qualityPixelRatio(Number.NaN, 'standard')).toBe(1);
    for (const dpr of [1, 1.25, 1.5, 2, 3]) {
      expect(qualityPixelRatio(dpr, 'low')).toBeLessThan(qualityPixelRatio(dpr, 'standard'));
    }
    expect(qualityTextResolution('low')).toBe(1);
    expect(qualityTextResolution('standard')).toBe(2);
  });
});