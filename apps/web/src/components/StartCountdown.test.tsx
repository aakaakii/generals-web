import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import {
  StartCountdown,
  countdownRemainingAt,
  countdownSeconds,
  normalizeCountdownMs,
} from './StartCountdown.js';

const css = readFileSync(fileURLToPath(new URL('../styles/lobby-room.css', import.meta.url)), 'utf8');

function rule(selector: string): string {
  const escaped = selector.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const match = css.match(new RegExp(`(?:^|\\n)\\s*${escaped}\\s*\\{([^}]*)\\}`));
  if (!match) throw new Error(`missing CSS rule: ${selector}`);
  return match[1];
}

describe('start countdown timing helpers', () => {
  it('anchors remaining time to the supplied milliseconds and a monotonic elapsed delta', () => {
    expect(countdownRemainingAt(5000, 1000, 1000)).toBe(5000);
    expect(countdownRemainingAt(5000, 1000, 3500)).toBe(2500);
    expect(countdownRemainingAt(5000, 1000, 9000)).toBe(0);
    expect(countdownRemainingAt(5000, 5000, 4500)).toBe(5000);
    expect(normalizeCountdownMs(null)).toBeNull();
    expect(normalizeCountdownMs(0)).toBeNull();
    expect(normalizeCountdownMs(-1)).toBeNull();
    expect(normalizeCountdownMs(Number.NaN)).toBeNull();
    expect(normalizeCountdownMs(Number.POSITIVE_INFINITY)).toBeNull();
    expect(normalizeCountdownMs(1200)).toBe(1200);
  });

  it('maps milliseconds to 5 -> 1 whole seconds and hides at zero', () => {
    expect(countdownSeconds(5000)).toBe(5);
    expect(countdownSeconds(4999)).toBe(5);
    expect(countdownSeconds(4001)).toBe(5);
    expect(countdownSeconds(4000)).toBe(4);
    expect(countdownSeconds(3000)).toBe(3);
    expect(countdownSeconds(1000)).toBe(1);
    expect(countdownSeconds(1)).toBe(1);
    expect(countdownSeconds(0)).toBeNull();
  });
});

describe('StartCountdown markup', () => {
  it('renders a clear blocking dialog with room code, hint and big number', () => {
    const html = renderToStaticMarkup(
      <StartCountdown remainingMs={5000} roomId=" ab12 " />,
    );
    expect(html).toContain('class="start-countdown"');
    expect(html).toContain('role="dialog"');
    expect(html).toContain('aria-modal="true"');
    expect(html).toContain('aria-labelledby="start-countdown-title"');
    expect(html).toContain('aria-describedby="start-countdown-hint"');
    expect(html).toContain('role="timer"');
    expect(html).toContain('aria-label="剩余 5 秒"');
    expect(html).toContain('class="start-countdown-number"');
    expect(html).toContain('对局即将开始');
    expect(html).toContain('全体准备');
    expect(html).toContain('[AB12]');
    expect(html).toContain('start-countdown-duration');
  });

  it('shows ceil seconds for sub-second anchors', () => {
    const html = renderToStaticMarkup(
      <StartCountdown remainingMs={2500} roomId="R9" />,
    );
    expect(html).toContain('aria-label="剩余 3 秒"');
    expect(html).toContain('>3</span>');
  });

  it('renders nothing when null or already at zero', () => {
    expect(renderToStaticMarkup(
      <StartCountdown remainingMs={null} roomId="R9" />,
    )).toBe('');
    expect(renderToStaticMarkup(
      <StartCountdown remainingMs={0} roomId="R9" />,
    )).toBe('');
  });
});

describe('countdown and switch layout contract', () => {
  it('uses a viewport-fixed opaque near-black overlay above the whole application', () => {
    const overlay = rule('.start-countdown');
    expect(overlay).toMatch(/position:\s*fixed;/);
    expect(overlay).toMatch(/inset:\s*0;/);
    const zIndex = Number(overlay.match(/z-index:\s*(\d+)/)?.[1]);
    expect(zIndex).toBeGreaterThanOrEqual(1000);
    expect(overlay).toMatch(/background:/);
    expect(overlay).toContain('#04070b');
    expect(overlay).not.toMatch(/rgba\(4,\s*7,\s*11,\s*0\.\d+\)/);
  });

  it('keeps the countdown number large and its motion restrained', () => {
    const number = rule('.start-countdown-number');
    expect(number).toMatch(/font-size:\s*clamp\(/);
    expect(number).toMatch(/tabular-nums/);
    const progress = rule('.start-countdown-progress span');
    expect(progress).toMatch(/animation:\s*start-countdown-drain/);
    expect(progress).toContain('var(--start-countdown-duration');
  });

  it('gives the intel switch a clear visual on/off state and focus treatment', () => {
    const control = rule('.app-shell .room-switch');
    const width = Number(control.match(/width:\s*([\d.]+)px/)?.[1]);
    const height = Number(control.match(/height:\s*([\d.]+)px/)?.[1]);
    expect(width).toBeGreaterThanOrEqual(40);
    expect(height).toBeGreaterThanOrEqual(24);
    expect(control).toMatch(/border-radius:\s*999px/);

    const on = rule('.app-shell .room-switch[aria-checked="true"]');
    expect(on).toMatch(/background:\s*var\(--accent\)/);
    const thumb = rule('.app-shell .room-switch[aria-checked="true"] .room-switch-thumb');
    expect(thumb).toMatch(/translateX\(20px\)/);
    expect(rule('.app-shell .room-switch:focus-visible')).toMatch(/outline:/);
  });
});
