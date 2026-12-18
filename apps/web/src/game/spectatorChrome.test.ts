import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

const css = readFileSync(fileURLToPath(new URL('./boardExtras.css', import.meta.url)), 'utf8');

function rule(selector: string): string {
  const escaped = selector.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const match = css.match(new RegExp(`(?:^|\\n)\\s*${escaped}\\s*\\{([^}]*)\\}`));
  if (!match) throw new Error(`missing CSS rule: ${selector}`);
  return match[1];
}

describe('spectator chrome layout contract', () => {
  it('centres the banner with a full-width flex lane, not a transform', () => {
    const slot = rule('.spectator-banner-slot');
    expect(slot).toMatch(/left:\s*0;/);
    expect(slot).toMatch(/right:\s*0;/);
    expect(slot).toMatch(/display:\s*flex;/);
    expect(slot).toMatch(/justify-content:\s*center;/);
    expect(slot).not.toMatch(/transform\s*:/);

    const banner = rule('.spectator-banner');
    expect(banner).not.toMatch(/translateX/);
    expect(banner).not.toMatch(/left:\s*50%/);
    // The shared hud-enter-up keyframes set translateY(0) and wipe out a
    // translateX(-50%) base; the banner now uses private vertical-only motion.
    expect(banner).toMatch(/animation:\s*spectator-banner-in/);
    expect(banner).not.toContain('hud-enter-up');

    const keyframes = css.slice(css.indexOf('@keyframes spectator-banner-in'), css.indexOf('@keyframes spectator-banner-in') + 260);
    expect(keyframes).toContain('translateY(8px)');
    expect(keyframes).toContain('translateY(0)');
    expect(keyframes).not.toContain('translateX');
  });

  it('keeps the banner lane clear of the dock on narrow viewports and chat when open', () => {
    // 783–820 px would otherwise centre within ~1 px of the 270 px player dock.
    expect(css).toMatch(/@media \(max-width: 820px\) \{[\s\S]*?\.spectator-banner-slot \{\s*bottom: 134px;/);
    expect(css).toMatch(/@media \(max-width: 560px\) \{[\s\S]*?\.spectator-banner-slot \{\s*bottom: 122px;/);
    expect(css).toMatch(/@media \(max-width: 940px\) \{\s*\.spectator-banner-hint \{\s*display: none;/);
    expect(rule('.game-screen.chat-open .spectator-banner')).toMatch(/visibility:\s*hidden/);
    // The banner's pointer-events:none lane lets board clicks pass through.
    expect(rule('.spectator-banner-slot')).toMatch(/pointer-events:\s*none/);
    expect(rule('.spectator-banner-leave')).toMatch(/pointer-events:\s*auto/);
  });

  it('provides touch-sized spectator zoom buttons above dock-actions', () => {
    const button = rule('.spectator-zoom-button');
    const width = Number(button.match(/width:\s*([\d.]+)px/)?.[1]);
    const height = Number(button.match(/height:\s*([\d.]+)px/)?.[1]);
    expect(width).toBeGreaterThanOrEqual(36);
    expect(height).toBeGreaterThanOrEqual(36);
    expect(button).toMatch(/touch-action:\s*manipulation/);

    const zoom = rule('.spectator-zoom');
    expect(zoom).toMatch(/right:\s*16px/);
    expect(zoom).toMatch(/bottom:\s*64px/);
    expect(rule('.game-screen.chat-open .spectator-zoom')).toMatch(/visibility:\s*hidden/);
  });
});
