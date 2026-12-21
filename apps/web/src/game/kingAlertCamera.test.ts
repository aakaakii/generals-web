import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { TileType, type GameEvent } from '@generals/game-core';
import {
  applyOwnKingDiscoveryAlert,
  type OwnKingDiscoveryDeps,
} from './kingAlertCamera.js';
import { kingDiscoveryNoticeFor } from './kingDiscoveryNotice.js';
import { BaseReturnLatch, MoveKeyboardController } from './moveKeyboard.js';

const WIDTH = 7;
const HEIGHT = 6;
const OWN_PLAYER = 2;
const ENEMY_PLAYER = 1;
const OTHER_PLAYER = 3;
const OWN_KING = { x: 5, y: 4 };
const ENEMY_KING = { x: 1, y: 1 };

const helperSource = readFileSync(
  fileURLToPath(new URL('./kingAlertCamera.ts', import.meta.url)),
  'utf8',
);

function sighting(observerId: number | null, ownerId: number): GameEvent {
  return {
    type: 'kingDiscovered',
    tick: 9,
    observerId,
    ownerId,
    king: { x: 0, y: 0 },
    triggerTile: null,
    armyBefore: 12,
    armyAfter: 1,
  };
}

function liveGame(ownBase = true) {
  const terrain = new Uint8Array(WIDTH * HEIGHT);
  const owner = new Uint32Array(WIDTH * HEIGHT);
  const place = (point: { x: number; y: number }, terrainType: number, ownerId: number) => {
    const idx = point.y * WIDTH + point.x;
    terrain[idx] = terrainType;
    owner[idx] = ownerId;
  };
  place(ENEMY_KING, TileType.Base, ENEMY_PLAYER);
  if (ownBase) place(OWN_KING, TileType.Base, OWN_PLAYER);
  return { width: WIDTH, height: HEIGHT, terrain, owner };
}

interface BoardDouble {
  recenterCalls: Array<[number, number]>;
  otherCalls: string[];
  recenter(x: number, y: number): void;
  setSelected(...args: unknown[]): void;
  setPath(...args: unknown[]): void;
  focusBlocked(...args: unknown[]): void;
}

function boardDouble(): BoardDouble {
  const recenterCalls: Array<[number, number]> = [];
  const otherCalls: string[] = [];
  return {
    recenterCalls,
    otherCalls,
    recenter(x, y) {
      recenterCalls.push([x, y]);
    },
    setSelected() {
      otherCalls.push('setSelected');
    },
    setPath() {
      otherCalls.push('setPath');
    },
    focusBlocked() {
      otherCalls.push('focusBlocked');
    },
  };
}

function setup(overrides: Partial<OwnKingDiscoveryDeps> = {}) {
  const board = boardDouble();
  const latch = new BaseReturnLatch();
  const counts = { stopRepeat: 0, clearGWaitNotice: 0 };
  const deps: OwnKingDiscoveryDeps = {
    game: liveGame(),
    playerId: OWN_PLAYER,
    readOnly: false,
    replaying: false,
    board,
    stopRepeat: () => {
      counts.stopRepeat += 1;
    },
    latch,
    clearGWaitNotice: () => {
      counts.clearGWaitNotice += 1;
    },
    ...overrides,
  };
  return { board, latch, counts, deps };
}

function dangerNotice() {
  const notice = kingDiscoveryNoticeFor([sighting(null, OWN_PLAYER)], OWN_PLAYER);
  expect(notice?.tone).toBe('danger');
  return notice;
}

describe('own capital danger alert camera pull', () => {
  it('recenters on the own capital, stops the hold and arms the G latch', () => {
    const { board, latch, counts, deps } = setup();
    const notice = kingDiscoveryNoticeFor([sighting(null, OWN_PLAYER)], OWN_PLAYER);
    expect(notice).toEqual({
      tone: 'danger',
      text: '你的王城已被对手发现！',
      durationMs: 3600,
    });

    expect(applyOwnKingDiscoveryAlert(notice, deps)).toEqual(OWN_KING);
    expect(board.recenterCalls).toEqual([[OWN_KING.x, OWN_KING.y]]);
    expect(board.otherCalls).toEqual([]);
    expect(counts.stopRepeat).toBe(1);
    expect(counts.clearGWaitNotice).toBe(1);
    expect(latch.waiting).toBe(true);
  });

  it('keeps the danger notice as the only prompt and handles a mixed batch once', () => {
    const shown: Array<{ text: string; tone: string; durationMs: number }> = [];
    const { board, latch, counts, deps } = setup();
    // Mirrors GameView's onGameEvents callback: one notice per batch.
    const events: GameEvent[] = [
      sighting(OWN_PLAYER, ENEMY_PLAYER),
      sighting(null, OWN_PLAYER),
      sighting(null, OWN_PLAYER),
      sighting(OTHER_PLAYER, ENEMY_PLAYER),
    ];
    const discovery = kingDiscoveryNoticeFor(events, OWN_PLAYER);
    if (discovery) {
      shown.push(discovery);
      applyOwnKingDiscoveryAlert(discovery, deps);
    }

    expect(shown).toEqual([
      { text: '你的王城已被对手发现！', tone: 'danger', durationMs: 3600 },
    ]);
    expect(shown.some((notice) => notice.text.includes('再按 G'))).toBe(false);
    expect(board.recenterCalls).toEqual([[OWN_KING.x, OWN_KING.y]]);
    expect(counts.stopRepeat).toBe(1);
    expect(counts.clearGWaitNotice).toBe(1);
    expect(latch.waiting).toBe(true);
  });

  it('is presentation-only: no notice text, plan, selection, focus or network access', () => {
    expect(helperSource).not.toMatch(
      /showNotice|再按 G|焦点已聚焦王城|refocusMovePlan|applyPlan|sendMove|cancelMoves|planRef|setSelected|setPath|focusBlocked/,
    );
    expect(helperSource).not.toMatch(/WebSocket|fetch\(/);
  });

  it('ignores the observer discovery tone and leaves the latch untouched', () => {
    const { board, latch, counts, deps } = setup();
    const discovery = kingDiscoveryNoticeFor([sighting(OWN_PLAYER, ENEMY_PLAYER)], OWN_PLAYER);
    expect(discovery?.tone).toBe('discovery');

    expect(applyOwnKingDiscoveryAlert(discovery, deps)).toBeNull();
    expect(board.recenterCalls).toEqual([]);
    expect(counts.stopRepeat).toBe(0);
    expect(counts.clearGWaitNotice).toBe(0);
    expect(latch.waiting).toBe(false);
    // Without a danger alert a fresh G is still the original first press
    // (recenter only), not the second-press focus branch.
    expect(latch.press()).toBe(false);
  });

  it('leaves a pre-armed latch waiting on a discovery notice', () => {
    const { latch, counts, deps } = setup();
    expect(latch.press()).toBe(false);
    const discovery = kingDiscoveryNoticeFor([sighting(OWN_PLAYER, ENEMY_PLAYER)], OWN_PLAYER);

    expect(applyOwnKingDiscoveryAlert(discovery, deps)).toBeNull();
    expect(latch.waiting).toBe(true);
    expect(counts.clearGWaitNotice).toBe(0);
  });

  it('ignores a null notice and unrelated events entirely', () => {
    const { board, latch, counts, deps } = setup();
    expect(kingDiscoveryNoticeFor([sighting(OTHER_PLAYER, ENEMY_PLAYER)], OWN_PLAYER)).toBeNull();
    expect(applyOwnKingDiscoveryAlert(null, deps)).toBeNull();
    expect(board.recenterCalls).toEqual([]);
    expect(counts.stopRepeat).toBe(0);
    expect(counts.clearGWaitNotice).toBe(0);
    expect(latch.waiting).toBe(false);
  });

  it('stops an active IJKL repeat and lets no further step run', () => {
    const scheduled = new Map<number, () => void>();
    let nextTimer = 0;
    const steps: Array<[number, number, boolean]> = [];
    const controller = new MoveKeyboardController({
      step: (dx, dy, focusOnly) => {
        steps.push([dx, dy, focusOnly]);
        return 'stepped';
      },
      rate: () => 10,
      schedule: (callback) => {
        nextTimer += 1;
        scheduled.set(nextTimer, callback);
        return nextTimer;
      },
      cancel: (handle) => {
        scheduled.delete(handle);
      },
      now: () => 0,
    });
    controller.keyDown('l');
    expect(controller.repeating).toBe(true);
    expect(controller.heldKeyCount).toBe(1);
    expect(steps).toEqual([[1, 0, false]]);

    const board = boardDouble();
    const latch = new BaseReturnLatch();
    const recentered = applyOwnKingDiscoveryAlert(dangerNotice(), {
      game: liveGame(),
      playerId: OWN_PLAYER,
      readOnly: false,
      replaying: false,
      board,
      stopRepeat: () => controller.stopRepeat(),
      latch,
      clearGWaitNotice: () => {},
    });

    expect(recentered).toEqual(OWN_KING);
    expect(board.recenterCalls).toEqual([[OWN_KING.x, OWN_KING.y]]);
    expect(board.otherCalls).toEqual([]);
    expect(controller.repeating).toBe(false);
    expect(controller.heldKeyCount).toBe(0);
    expect(scheduled.size).toBe(0);
    // Any stray callback that might still be queued finds no held key.
    for (const callback of [...scheduled.values()]) callback();
    expect(steps).toEqual([[1, 0, false]]);
    expect(latch.waiting).toBe(true);
  });

  it('makes the next G the second press (focus only), from a fresh or an already-armed latch', () => {
    const fresh = setup();
    applyOwnKingDiscoveryAlert(dangerNotice(), fresh.deps);
    expect(fresh.latch.waiting).toBe(true);
    expect(fresh.latch.press()).toBe(true);
    expect(fresh.latch.waiting).toBe(false);
    // One more press is back to the ordinary first-G behavior.
    expect(fresh.latch.press()).toBe(false);

    const armed = setup();
    // The user had already pressed G once; the alert must not consume that.
    expect(armed.latch.press()).toBe(false);
    expect(armed.latch.waiting).toBe(true);
    applyOwnKingDiscoveryAlert(dangerNotice(), armed.deps);
    expect(armed.latch.waiting).toBe(true);
    expect(armed.latch.press()).toBe(true);
    expect(armed.latch.waiting).toBe(false);

    const untouched = new BaseReturnLatch();
    expect(untouched.press()).toBe(false);
  });

  it.each<[string, Partial<OwnKingDiscoveryDeps>]>([
    ['spectating/read-only', { readOnly: true }],
    ['replaying a snapshot', { replaying: true }],
    ['a view with no live seat', { playerId: null }],
    ['a view with no live snapshot', { game: null }],
    ['an unmounted board', { board: null }],
  ])('ignores the danger alert while %s', (_label, override) => {
    const { board, latch, counts, deps } = setup(override);
    expect(applyOwnKingDiscoveryAlert(dangerNotice(), deps)).toBeNull();
    expect(board.recenterCalls).toEqual([]);
    expect(counts.stopRepeat).toBe(0);
    expect(counts.clearGWaitNotice).toBe(0);
    expect(latch.waiting).toBe(false);
  });

  it('does not clear an already-armed latch on an ignored read-only or replay alert', () => {
    for (const override of [{ readOnly: true }, { replaying: true }]) {
      const { latch, deps } = setup(override);
      expect(latch.press()).toBe(false);
      applyOwnKingDiscoveryAlert(dangerNotice(), deps);
      expect(latch.waiting).toBe(true);
    }
  });

  it('ignores a danger alert when the seat has no own capital', () => {
    const { board, latch, counts, deps } = setup({ game: liveGame(false) });
    expect(applyOwnKingDiscoveryAlert(dangerNotice(), deps)).toBeNull();
    expect(board.recenterCalls).toEqual([]);
    expect(board.otherCalls).toEqual([]);
    expect(counts.stopRepeat).toBe(0);
    expect(counts.clearGWaitNotice).toBe(0);
    expect(latch.waiting).toBe(false);
  });
});
