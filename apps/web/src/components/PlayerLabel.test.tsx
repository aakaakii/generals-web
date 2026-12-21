import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { PlayerLabel } from './PlayerLabel.js';
import {
  RATING_BANDS,
  RATING_OVER_NAME_COLORS,
  contrastRatio,
  getRatingPalette,
} from './ratingColors.js';

function render(rating: number, username = 'Alpha'): string {
  return renderToStaticMarkup(<PlayerLabel username={username} rating={rating} />);
}

describe('PlayerLabel 八档配色与 >16 动态字母', () => {
  it('八档名字与 badge 用同色相可读派生色，title 标出颜色名与 2 分范围', () => {
    for (const band of RATING_BANDS) {
      const rating = (band.lower + band.upper) / 2;
      const html = render(rating);
      expect(html).toContain(`player-label-${band.tier}`);
      expect(html).toContain(`style="color:${band.name}"`);
      expect(html).toContain(`background-color:${band.badgeBg}`);
      expect(html).toContain('color:#ffffff');
      expect(html).toContain(`title="Alpha · ${band.colorName} ${band.label} ${rating.toFixed(2)}"`);
    }
    expect(render(0.25)).toContain('title="Alpha · 翡翠绿 0–2 0.25"');
    expect(render(15.75)).toContain('title="Alpha · 耀眼金 14–16 15.75"');
  });

  it('0 灰保持 #5b636c 与白字', () => {
    const palette = getRatingPalette(0);
    const html = render(0);
    expect(palette.tier).toBe('gray');
    expect(html).toContain('player-label-gray');
    expect(html).toContain('style="color:#5b636c"');
    expect(html).toContain('background-color:#5b636c');
    expect(html).toContain('title="Alpha · 0 灰 0.00"');
    expect(html).toContain('color:#ffffff');
    expect(contrastRatio('#5b636c', '#ffffff')).toBeGreaterThanOrEqual(4.5);
  });

  it('>16 每个名字字母单独渲染，不同色并带不同 animation-delay', () => {
    const rating = 25.5;
    const palette = getRatingPalette(rating);
    const html = render(rating, 'Generals');
    expect(palette.tier).toBe('over');
    expect(html).toContain('player-label-over');
    expect((html.match(/class="player-label-letter"/g) ?? []).length).toBe(8);
    const delays = [...html.matchAll(/animation-delay:(-?[0-9.]+)s/g)].map((match) => Number(match[1]));
    expect(delays).toHaveLength(8);
    expect(new Set(delays).size).toBe(8);
    expect(delays[0]).toBe(0);
    expect(delays[1]).toBeLessThan(delays[0]!);
    for (const color of RATING_OVER_NAME_COLORS) expect(html).toContain(`color:${color}`);
    expect(html).toContain('background-color:#963af2');
    expect(html).toContain('title="Generals · &gt;16 动态彩色 25.50"');
    expect(html).toContain('color:#ffffff');
    expect(contrastRatio(palette.badgeBg, '#ffffff')).toBeGreaterThanOrEqual(4.5);
  });
});
