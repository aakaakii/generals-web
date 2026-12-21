import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { PlayerLabel } from './PlayerLabel.js';
import {
  RATING_STEP_BANDS,
  contrastRatio,
  getRatingPalette,
  ratingPaletteDescriptor,
  roundRating,
} from './ratingColors.js';

function render(rating: number, username = 'Alpha'): string {
  return renderToStaticMarkup(<PlayerLabel username={username} rating={rating} />);
}

describe('PlayerLabel 两阶配色', () => {
  it('12 个常规端点色都用于名字、首字与 badge，title 标出颜色族、范围与较暗/较亮', () => {
    expect(RATING_STEP_BANDS).toHaveLength(12);
    for (const band of RATING_STEP_BANDS) {
      const rating = roundRating((band.lower + band.upper) / 2);
      const palette = getRatingPalette(rating);
      const html = render(rating);
      expect(palette.step).toBe(band.step);
      expect(palette.stepLabel).toBe(band.stepLabel);
      expect(palette.identityColor).toBe(band.color);
      expect(html).toContain(`player-label-${band.tier}`);
      expect(html).toContain(`style="color:${band.color}"`);
      expect(html).toContain(`background-color:${band.color}`);
      expect(html).toContain('color:#ffffff');
      expect(html).toContain(
        `title="Alpha · ${band.colorName} ${band.label} · ${band.stepLabel} ${rating.toFixed(2)}"`,
      );
      expect(['较暗', '较亮']).toContain(band.stepLabel);
    }
    expect(render(0.25)).toContain('title="Alpha · 青绿 0–1 · 较暗 0.25"');
    expect(render(0.5)).toContain('title="Alpha · 青绿 0–1 · 较亮 0.50"');
  });

  it('0 灰保持 #5b636c 与白字，不拆两份', () => {
    const palette = getRatingPalette(0);
    const html = render(0);
    expect(palette.step).toBeNull();
    expect(palette.stepLabel).toBeNull();
    expect(html).toContain('player-label-gray');
    expect(html).toContain('style="color:#5b636c"');
    expect(html).toContain('background-color:#5b636c');
    expect(html).toContain('title="Alpha · 0 灰 0.00"');
    expect(html).toContain('color:#ffffff');
    expect(contrastRatio('#5b636c', '#ffffff')).toBeGreaterThanOrEqual(4.5);
  });

  it('>20 保留动态色与可读派生，不拆两份', () => {
    const rating = 25.5;
    const palette = getRatingPalette(rating);
    const html = render(rating);
    expect(palette.tier).toBe('over');
    expect(palette.step).toBeNull();
    expect(palette.stepLabel).toBeNull();
    expect(ratingPaletteDescriptor(palette)).toBe('20+');
    expect(html).toContain('player-label-over');
    expect(html).toContain(`style="color:${palette.nameLead}"`);
    expect(html).toContain(`background-color:${palette.badgeBg}`);
    expect(html).toContain('title="Alpha · 20+ 25.50"');
    expect(html).toContain('color:#ffffff');
    expect(contrastRatio(palette.badgeBg, '#ffffff')).toBeGreaterThanOrEqual(4.5);
  });
});
