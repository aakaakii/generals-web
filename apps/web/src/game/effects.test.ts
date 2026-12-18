import { describe, expect, it } from 'vitest';
import type { Graphics } from 'pixi.js';
import { TileType, type GameEvent } from '@generals/game-core';
import { EffectScheduler } from './effects.js';

interface Call {
  op: string;
  args: unknown[];
}

function recorder(): { g: Graphics; calls: Call[] } {
  const calls: Call[] = [];
  const g = new Proxy({}, {
    get(_target, prop) {
      return (...args: unknown[]) => {
        calls.push({ op: String(prop), args });
      };
    },
  }) as unknown as Graphics;
  return { g, calls };
}

const context = { colorForPlayer: () => 0x44ccff };
const captureEvent: GameEvent = {
  type: 'tileCaptured',
  tick: 1,
  playerId: 1,
  x: 5,
  y: 5,
  terrain: TileType.Empty,
  fromOwner: 0,
  army: 8,
};
const visibleViewport = { left: 0, top: 0, right: 400, bottom: 400 };

describe('EffectScheduler idle and culling work', () => {
  it('does no Graphics work when no effect is active', () => {
    const scheduler = new EffectScheduler();
    const { g, calls } = recorder();
    scheduler.render(g, 1000, 48, visibleViewport);
    expect(calls).toHaveLength(0);
  });

  it('clears once after the last effect expires, then stays idle', () => {
    const scheduler = new EffectScheduler();
    const { g, calls } = recorder();
    scheduler.enqueue([captureEvent], context);
    const started = performance.now();
    scheduler.render(g, started + 20, 48, visibleViewport);
    expect(calls.some((call) => call.op === 'drawRoundedRect')).toBe(true);
    const drawnCalls = calls.length;
    expect(drawnCalls).toBeGreaterThan(0);

    // 460 ms capture lifetime; after it ends the previous geometry is removed.
    calls.length = 0;
    scheduler.render(g, started + 600, 48, visibleViewport);
    expect(calls.map((call) => call.op)).toEqual(['clear']);

    calls.length = 0;
    scheduler.render(g, started + 700, 48, visibleViewport);
    expect(calls).toHaveLength(0);
  });

  it('skips painting offscreen effects until they leave the layer state', () => {
    const scheduler = new EffectScheduler();
    const { g, calls } = recorder();
    scheduler.enqueue([{ ...captureEvent, x: 50, y: 50 }], context);
    const started = performance.now();
    scheduler.render(g, started + 20, 48, visibleViewport);
    expect(calls).toHaveLength(0);

    // Once drawn in the viewport and then panned away, clear once.
    calls.length = 0;
    scheduler.render(g, started + 20, 48, { left: 2300, top: 2300, right: 3000, bottom: 3000 });
    expect(calls.some((call) => call.op === 'drawRoundedRect')).toBe(true);
    calls.length = 0;
    scheduler.render(g, started + 30, 48, visibleViewport);
    expect(calls.map((call) => call.op)).toEqual(['clear']);

    calls.length = 0;
    scheduler.render(g, started + 40, 48, visibleViewport);
    expect(calls).toHaveLength(0);

    scheduler.clear();
    calls.length = 0;
    scheduler.render(g, started + 50, 48, visibleViewport);
    expect(calls).toHaveLength(0);
  });
});