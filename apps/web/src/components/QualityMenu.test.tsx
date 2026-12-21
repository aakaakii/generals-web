import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { QualityMenu, QualityPopover } from './QualityMenu.js';
import type { QualityLevel } from '../quality.js';

function popover(quality: QualityLevel, continuousMoveRate: number): string {
  return renderToStaticMarkup(
    <QualityPopover
      quality={quality}
      continuousMoveRate={continuousMoveRate}
      onQualityChange={() => undefined}
      onRateChange={() => undefined}
      menuId="menu"
      rateId="rate"
    />,
  );
}

describe('QualityPopover (two local-only groups)', () => {
  it('renders render intensity and continuous movement inside one accessible dialog', () => {
    const html = popover('low', 14);

    expect(html).toContain('role="dialog"');
    expect(html).toContain('aria-label="画面与操作"');
    expect(html).toContain('<strong>画面与操作</strong>');
    expect(html).toContain('仅保存在本机浏览器，立即应用');

    expect(html).toContain('渲染强度');
    expect(html).toContain('连续移动');
    expect(html.match(/本机生效/g)).toHaveLength(2);

    // Standard / low render options keep their pressed state.
    expect(html).toContain('aria-label="渲染强度"');
    expect(html.match(/aria-pressed="false"/g)).toHaveLength(1);
    expect(html.match(/aria-pressed="true"/g)).toHaveLength(1);

    // Continuous movement: 1–20 integer slider + steppers, current value 14.
    expect(html).toContain('type="range"');
    expect(html).toContain('min="1"');
    expect(html).toContain('max="20"');
    expect(html).toContain('step="1"');
    expect(html).toContain('value="14"');
    expect(html).toContain('aria-label="连续移动频率"');
    expect(html).toContain('aria-valuetext="每秒 14 步"');
    expect(html).toContain('aria-label="减慢连续移动"');
    expect(html).toContain('aria-label="加快连续移动"');
    expect(html).toContain('按住 IJKL 的连发速度');
    expect(html).toContain('id="rate"');
    expect(html).toContain('for="rate"');
  });

  it('disables the stepper at the range bounds', () => {
    let html = popover('standard', 1);
    expect(html).toMatch(/aria-label="减慢连续移动"[^>]*disabled=""/);
    expect(html).not.toMatch(/aria-label="加快连续移动"[^>]*disabled/);

    html = popover('standard', 20);
    expect(html).not.toMatch(/aria-label="减慢连续移动"[^>]*disabled/);
    expect(html).toMatch(/aria-label="加快连续移动"[^>]*disabled=""/);
  });
});

describe('QualityMenu trigger (shared gear)', () => {
  it('keeps the trigger as the only control when closed and labels the topbar entry 设置', () => {
    const topbar = renderToStaticMarkup(<QualityMenu variant="topbar" />);
    expect(topbar).not.toContain('role="dialog"');
    expect(topbar).not.toContain('连续移动');
    expect(topbar).toContain('aria-expanded="false"');
    expect(topbar).toContain('aria-label="设置"');
    expect(topbar).toContain('aria-haspopup="dialog"');
    expect(topbar).toContain('<span>设置</span>');
    expect(topbar).toContain('title="画面与操作设置"');

    const game = renderToStaticMarkup(<QualityMenu variant="game" />);
    expect(game).not.toContain('role="dialog"');
    expect(game).not.toContain('<span>设置</span>');
    expect(game).toContain('aria-label="设置"');
  });
});
