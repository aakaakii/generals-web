import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

const source = readFileSync(fileURLToPath(new URL('./GameView.tsx', import.meta.url)), 'utf8');
const boardCss = readFileSync(fileURLToPath(new URL('../game/boardExtras.css', import.meta.url)), 'utf8');
const qualityCss = readFileSync(fileURLToPath(new URL('../styles/quality.css', import.meta.url)), 'utf8');

/** Every declaration block whose selector line is exactly `selector`. */
function rules(selector: string, css: string): string[] {
  const escaped = selector.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  return [...css.matchAll(new RegExp(`(?:^|\\n)\\s*${escaped}\\s*\\{([^}]*)\\}`, 'g'))].map(
    (match) => match[1],
  );
}

function rule(selector: string, css: string): string {
  const [first] = rules(selector, css);
  if (first === undefined) throw new Error(`missing CSS rule: ${selector}`);
  return first;
}

describe('in-game quality gear placement', () => {
  it('renders the gear once, in its own HUD host outside the leaderboard heading', () => {
    expect(source.match(/<QualityMenu variant="game" \/>/g)).toHaveLength(1);
    expect(source).toMatch(
      /<div className="game-hud game-quality-host">\s*<QualityMenu variant="game" \/>\s*<\/div>/,
    );
    const headingTools = source.match(
      /<div className="leaderboard-heading-tools">([\s\S]*?)<\/div>/,
    );
    expect(headingTools).not.toBeNull();
    expect(headingTools?.[1]).not.toContain('QualityMenu');
  });

  it('pins the host to the viewport corner above the right rail', () => {
    const host = rule('.game-screen .game-quality-host', boardCss);
    expect(host).toMatch(/top:\s*16px/);
    expect(host).toMatch(/right:\s*16px/);
    expect(host).toMatch(/z-index:\s*14/);

    const rail = rule('.game-screen .game-right-rail', boardCss);
    const railTop = Number(rail.match(/top:\s*(\d+)px/)?.[1] ?? '0');
    // 16px inset + 38px trigger + breathing room: the rail never sits under the gear.
    expect(railTop).toBeGreaterThanOrEqual(16 + 38);
    expect(rail).toMatch(/max-height:\s*calc\(100dvh - 80px\)/);
  });

  it('keeps the game popover right-aligned and inside a short window', () => {
    const clamped = rules('.quality-menu-game .quality-popover', qualityCss).find((body) =>
      body.includes('max-width'),
    );
    expect(clamped).toBeDefined();
    expect(clamped).toMatch(/right:\s*0/);
    expect(clamped).toMatch(/max-width:\s*calc\(100vw - 32px\)/);
    expect(clamped).toMatch(/max-height:\s*calc\(100dvh - 80px\)/);
  });
});

describe('first-sighting capital alert presentation', () => {
  it('subscribes to regular game events and uses a red, three-pulse owner notice', () => {
    expect(source).toMatch(/return onGameEvents\(\(events\) => \{/);
    expect(source).toMatch(/kingDiscoveryNoticeFor\(events, playerId\)/);
    expect(source).toMatch(/game-notice-\$\{notice\.tone\}/);
    expect(source).toMatch(/notice\.tone === 'danger' \? 'alert' : 'status'/);
    const hudCss = readFileSync(
      fileURLToPath(new URL('../styles/game-hud-round4.css', import.meta.url)),
      'utf8',
    );
    expect(rule('.game-screen .game-notice-danger', hudCss)).toMatch(/border-left-color:\s*#c61e3e/);
    expect(hudCss).toMatch(/\.game-screen \.game-notice-danger\s*\{\s*animation:\s*king-discovery-alert\s+460ms ease-in-out 3;/);
    expect(hudCss).toMatch(/@media \(prefers-reduced-motion: no-preference\)/);
  });
});
