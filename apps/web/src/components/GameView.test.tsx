import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

const source = readFileSync(fileURLToPath(new URL('./GameView.tsx', import.meta.url)), 'utf8');
const boardCss = readFileSync(fileURLToPath(new URL('../game/boardExtras.css', import.meta.url)), 'utf8');
const qualityCss = readFileSync(fileURLToPath(new URL('../styles/quality.css', import.meta.url)), 'utf8');
const hudCss = readFileSync(
  fileURLToPath(new URL('../styles/game-hud-round4.css', import.meta.url)),
  'utf8',
);
const controlsSource = readFileSync(
  fileURLToPath(new URL('../game/gameViewControls.ts', import.meta.url)),
  'utf8',
);
const moveKeyboardSource = readFileSync(
  fileURLToPath(new URL('../game/moveKeyboard.ts', import.meta.url)),
  'utf8',
);
const kingAlertCameraSource = readFileSync(
  fileURLToPath(new URL('../game/kingAlertCamera.ts', import.meta.url)),
  'utf8',
);
const qualitySource = readFileSync(fileURLToPath(new URL('../quality.ts', import.meta.url)), 'utf8');
const qualityMenuSource = readFileSync(
  fileURLToPath(new URL('./QualityMenu.tsx', import.meta.url)),
  'utf8',
);
const spectatorBannerSource = readFileSync(
  fileURLToPath(new URL('./SpectatorBanner.tsx', import.meta.url)),
  'utf8',
);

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
    expect(rule('.game-screen .game-notice-danger', hudCss)).toMatch(/border-left-color:\s*#c61e3e/);
    expect(hudCss).toMatch(/\.game-screen \.game-notice-danger\s*\{\s*animation:\s*king-discovery-alert\s+460ms ease-in-out 3;/);
    expect(hudCss).toMatch(/@media \(prefers-reduced-motion: no-preference\)/);
  });
});

describe('own capital discovery danger alert camera pull', () => {
  it('recenters like the first G press without touching plan, focus or the network', () => {
    expect(source).toContain(
      "import { applyOwnKingDiscoveryAlert } from '../game/kingAlertCamera.js'",
    );
    expect(source).toMatch(
      /showNoticeRef\.current\(discovery\.text, discovery\.tone, discovery\.durationMs\)/,
    );
    expect(source).toMatch(/if \(discovery\.tone !== 'danger'\) return;/);
    expect(source).toMatch(/applyOwnKingDiscoveryAlert\(discovery, \{/);
    expect(source).toMatch(/game: gameRef\.current/);
    expect(source).toMatch(/readOnly: readOnlyRef\.current/);
    expect(source).toMatch(/replaying: replayingRef\.current/);
    expect(source).toMatch(/board: boardRef\.current/);
    expect(source).toMatch(/latch: gLatchRef\.current/);
    expect(source).toMatch(/stopRepeat: \(\) => moveKeyboardRef\.current\?\.stopRepeat\(\)/);
    expect(source).toMatch(/gWaitNoticeIdRef\.current = null/);

    // The DOM-free helper only drives the existing G side effects: it has no
    // handle on notices, selection/focus, the move plan or any sender.
    expect(kingAlertCameraSource).toContain('board.recenter(base.x, base.y)');
    expect(kingAlertCameraSource).toContain('deps.stopRepeat()');
    expect(kingAlertCameraSource).toContain('deps.latch.clear()');
    expect(kingAlertCameraSource).toContain('deps.latch.press()');
    expect(kingAlertCameraSource).not.toMatch(
      /showNotice|再按 G|焦点已聚焦王城|refocusMovePlan|applyPlan|sendMove|cancelMoves|planRef|setSelected|setPath|focusBlocked/,
    );
  });

  it('reads the event-time seat, game and mode from refs and keeps the danger notice first', () => {
    const subscription = source.match(
      /return onGameEvents\(\(events\) => \{([\s\S]*?)\n    \}\);/,
    );
    expect(subscription).not.toBeNull();
    const body = subscription?.[1] ?? '';
    expect(body).toMatch(/const playerId = playerIdRef\.current;/);
    expect(body).toContain('kingDiscoveryNoticeFor(events, playerId)');
    expect(body).toMatch(/showNoticeRef\.current\(discovery\.text/);
    expect(body.indexOf('showNoticeRef.current(discovery.text')).toBeGreaterThan(-1);
    expect(body.indexOf('showNoticeRef.current(discovery.text')).toBeLessThan(
      body.indexOf('applyOwnKingDiscoveryAlert(discovery'),
    );
    expect(body).not.toMatch(/refocusMovePlan|applyPlan|sendMove|cancelMoves/);
    expect(body).not.toContain('再按 G 聚焦王城');
  });
});

describe('keyboard movement contract', () => {
  it('removes Space but maps arrow keys to AWSD single-step movement', () => {
    // The global handler has no Space branch or recenter shortcut. Focused
    // buttons keep their native Space/Enter activation without swallowing the
    // event, so a held IJKL repeat can still be stopped by that activation.
    expect(source).not.toMatch(/if \(key === ' '\)/);
    expect(source).not.toMatch(/Space only returns/);
    expect(source).not.toContain('Space recenter');
    expect(source).not.toMatch(/\bMOVE_KEYS\b/);
    const singleKeys = controlsSource.match(/SINGLE_STEP_KEYS[^{]*\{([\s\S]*?)\};/)?.[1] ?? '';
    const continuousKeys = controlsSource.match(/CONTINUOUS_MOVE_KEYS[^{]*\{([\s\S]*?)\};/)?.[1] ?? '';
    expect(singleKeys).toMatch(/w:\s*\[0, -1\]/);
    expect(singleKeys).toMatch(/arrowup:\s*\[0, -1\]/);
    expect(singleKeys).toMatch(/arrowleft:\s*\[-1, 0\]/);
    expect(singleKeys).toMatch(/arrowdown:\s*\[0, 1\]/);
    expect(singleKeys).toMatch(/arrowright:\s*\[1, 0\]/);
    expect(continuousKeys).toMatch(/i:\s*\{\s*dx: 0, dy: -1/);
    expect(continuousKeys).not.toMatch(/arrow/i);
    expect(singleKeys + continuousKeys).not.toMatch(/\bspace\b/i);
    expect(moveKeyboardSource).not.toMatch(/arrow/i);
  });

  it('documents AWSD single-step, IJKL repeat, Shift focus-only and two-press G in the HUD', () => {
    expect(source).toMatch(
      /<kbd>W<\/kbd><kbd>A<\/kbd><kbd>S<\/kbd><kbd>D<\/kbd><\/span>单步/,
    );
    expect(source).toMatch(
      /<kbd>I<\/kbd><kbd>J<\/kbd><kbd>K<\/kbd><kbd>L<\/kbd><\/span>连发/,
    );
    expect(source).toMatch(/<kbd>Shift<\/kbd>只移焦点/);
    expect(source).toMatch(/<kbd>G<\/kbd>回王城 · 再按聚焦/);
    expect(source).toContain('再按 G 聚焦王城');
    // Spectating and replay both advertise IJKL continuous inspection.
    expect(source).toContain('单步巡视');
    expect(source).toContain('连发巡视');
    // The replay dock carries the same IJKL hint (the control strip is hidden
    // while read-only).
    expect(source).toContain('AWSD 单步 · IJKL 连发 · 不出兵');
    expect(spectatorBannerSource).toContain('AWSD 单步 · IJKL 连发巡视焦点');
    expect(spectatorBannerSource).toContain('Shift 只移焦点');
    expect(source).not.toContain('方向键');
    expect(spectatorBannerSource).not.toContain('方向键');
  });

  it('routes movement through the repeat controller with latest-value refs and reset listeners', () => {
    expect(source).toContain('new MoveKeyboardController(');
    expect(source).toMatch(/rate: \(\) => continuousMoveRateRef\.current/);
    expect(source).toMatch(/step: \(dx, dy, focusOnly\) => stepRef\.current\(dx, dy, focusOnly\)/);
    expect(source).toMatch(
      /controller\.keyDown\(key, \{ shiftKey: event\.shiftKey, repeat: event\.repeat \}\)/,
    );
    expect(source).toMatch(/if \(event\.repeat\) return;/);
    expect(source).toContain('moveKeyboardRef.current?.blockDirection(');
    expect(source).toContain('result.blocked.to.x - result.blocked.from.x');
    expect(source).toContain('result.blocked.to.y - result.blocked.from.y');
    expect(source).toMatch(/else if \(result\.closed\) \{\s*moveKeyboardRef\.current\?\.stopRepeat\(\);/);
    expect(source).toContain('controller.stopRepeat();');
    expect(source).toContain("addEventListener('pointerdown', clearHeldAndLatch, true)");
    expect(source).toContain("addEventListener('blur', clearHeldAndLatch)");
    expect(source).toContain("addEventListener('visibilitychange', clearHeldAndLatch)");
    expect(source).toContain("addEventListener('wheel', handleWheel");
    expect(source).toContain("addEventListener('focusin', handleFocusIn, true)");
    expect(source).toContain('moveKeyboardRef.current?.blockDirection(');
    expect(source).toContain('controller.stopRepeat()');
    expect(source).toContain('refocusMovePlan(planRef.current, base)');
    expect(source).toContain('refocusMovePlan(planRef.current, next)');
    expect(source).toContain('rate: () => continuousMoveRateRef.current');
    // Two-press G latch: armed/consumed through the pure latch, cleared by
    // every other keydown plus pointer/wheel/blur/visibility/room/menu/chat.
    expect(source).toContain('gLatchRef.current.press()');
    expect(source).toContain('gLatchRef.current.clear()');
    expect(source).toContain('[roomIdentity, readOnly, replaying, qualityMenuOpen, chatOpen]');
    expect(source).toContain("showNoticeRef.current('再按 G 聚焦王城', 'info')");
  });

  it('keeps the 1440×900 control strip inside the centre lane between dock and actions', () => {
    const strip = rule('.game-screen .control-strip', hudCss);
    expect(strip).toMatch(/gap:\s*7px/);
    expect(strip).toMatch(/padding:\s*0 10px/);
    expect(strip).toMatch(/font-size:\s*10\.5px/);
    const kbd = rule('.game-screen .control-strip kbd', hudCss);
    expect(kbd).toMatch(/min-width:\s*19px/);
    expect(kbd).toMatch(/height:\s*20px/);
    expect(hudCss).toMatch(
      /@media \(max-width: 1400px\) \{\s*\.game-screen \.control-strip \.control-hint-aux \{\s*display: none;/,
    );
    expect(source).toContain('control-hint control-hint-aux');
  });
});

describe('settings popover: render intensity and continuous movement', () => {
  it('groups both local-only preferences inside the shared gear menu', () => {
    expect(qualityMenuSource).toContain('<strong>画面与操作</strong>');
    expect(qualityMenuSource).toContain('渲染强度');
    expect(qualityMenuSource).toContain('连续移动');
    expect(qualityMenuSource.match(/本机生效/g)).toHaveLength(2);
    expect(qualityMenuSource).toMatch(/\{variant === 'topbar' && <span>设置<\/span>\}/);
    expect(qualityMenuSource).toContain('aria-label="画面与操作"');
    expect(qualityMenuSource).toContain('type="range"');
    expect(qualityMenuSource).toContain('aria-valuetext={`每秒 ${continuousMoveRate} 步`}');
    expect(qualityMenuSource).toMatch(/aria-label="减慢连续移动"/);
    expect(qualityMenuSource).toMatch(/aria-label="加快连续移动"/);
    expect(qualityMenuSource).toContain('min={MIN_CONTINUOUS_MOVE_RATE}');
    expect(qualityMenuSource).toContain('max={MAX_CONTINUOUS_MOVE_RATE}');
    expect(qualityMenuSource).toContain('step={1}');
  });

  it('persists the rate locally without changing the quality storage key', () => {
    expect(qualitySource).toContain("QUALITY_STORAGE_KEY = 'generals-quality'");
    expect(qualitySource).toContain("CONTINUOUS_MOVE_RATE_STORAGE_KEY = 'generals-continuous-move-rate'");
    expect(qualitySource).toContain('DEFAULT_CONTINUOUS_MOVE_RATE = 10');
    expect(qualitySource).toContain('MIN_CONTINUOUS_MOVE_RATE = 1');
    expect(qualitySource).toContain('MAX_CONTINUOUS_MOVE_RATE = 50');
    expect(qualitySource).toMatch(/normalizeContinuousMoveRate/);
    expect(qualitySource).toContain('setContinuousMoveRate');
    // The render-quality path and the local-only rate never hit the network.
    expect(qualitySource).not.toMatch(/fetch\(|WebSocket|send/);
  });

  it('styles the two groups and the range control in the existing light popover', () => {
    expect(qualityCss).toContain('.quality-section');
    expect(qualityCss).toContain('.quality-rate-slider');
    expect(qualityCss).toContain('.quality-rate-step');
    expect(qualityCss).toMatch(/\.quality-rate-slider:focus-visible/);
    expect(qualityCss).toMatch(/accent-color:\s*var\(--accent-strong\)/);
  });
});

describe('replay snapshot viewer eligibility', () => {
  it('shows and accepts replay inspection only while spectating or eliminated', () => {
    expect(source).toContain('const canViewReplay = spectating;');
    expect(source).toMatch(/const replaySelectedId = canViewReplay\s*&& replaySelection/);
    expect(source).toContain('const showReplayTimeline = canViewReplay;');
    expect(source).toMatch(
      /const handleReplaySelect = useCallback\(\(snapshotId: string\) => \{\s*if \(!canViewReplay\) return;[\s\S]*?getReplaySnapshot\(snapshotId\);/,
    );
    // The server is authoritative; the client never requests while active.
    expect(source).toMatch(
      /if \(!replaySelectedId \|\| replaySnapshotRecord\) return;[\s\S]*?getReplaySnapshot\(replaySelectedId\);/,
    );
  });
});

describe('live focus sharing and local tile marker', () => {
  it('publishes only an active player\'s selected tile and never sends while read-only', () => {
    expect(source).toContain('const playerFocuses = useAppStore((state) => state.playerFocuses);');
    expect(source).toContain('const sendFocus = useAppStore((state) => state.sendFocus);');
    expect(source).toMatch(
      /if \(!selected \|\| readOnly \|\| playerId === null\) return;\s*sendFocus\(selected\.x, selected\.y\);/,
    );
    expect(source).toContain('setSpectatorFocuses(replaying ? [] : playerFocuses)');
  });

  it('toggles the local marker on the same tile and moves it on another tile', () => {
    expect(source).toContain('onTileRightClick: (x, y) => tileRightClickRef.current(x, y)');
    expect(source).toMatch(
      /if \(readOnlyRef\.current\) return;[\s\S]*?const next = current && sameTile\(current, \{ x, y \}\) \? null : \{ x, y \};[\s\S]*?boardRef\.current\?\.setManualMarker\(next\);/,
    );
    expect(source).toMatch(/manualMarkerRef\.current = null;/);
  });
});
