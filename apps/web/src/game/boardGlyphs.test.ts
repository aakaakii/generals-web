import { describe, expect, it } from 'vitest';
import type { Graphics } from 'pixi.js';
import { TileType } from '@generals/game-core';
import {
  drawBaseIcon,
  drawCompactBaseIcon,
  drawNeutralPlate,
  drawOceanGlyph,
} from './boardGlyphs.js';
import {
  BASE_GOLD,
  BASE_IVORY,
  BASE_RING_DARK,
  NEUTRAL_GUARD_PLATE,
  NEUTRAL_PLATE,
  OCEAN_PLATE,
  OCEAN_REMEMBERED_WAVE_ALPHA,
  OCEAN_REMEMBERED_WAVE_COLOR,
  OCEAN_WAVE_ALPHA,
  OCEAN_WAVE_COLOR,
  REMEMBERED_MOUNTAIN_PLATE,
  REMEMBERED_PLATE,
} from './boardTheme.js';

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

function lineStyles(calls: Call[]): Array<Record<string, unknown>> {
  return calls
    .filter((call) => call.op === 'lineStyle')
    .map((call) => call.args[0] as Record<string, unknown>);
}

describe('board glyph rendering contracts', () => {
  it('draws the capital as a static warm-ivory/gold double ring', () => {
    const { g, calls } = recorder();
    drawBaseIcon(g, 0, 0);
    expect(lineStyles(calls).slice(0, 3)).toMatchObject([
      { width: 4.4, color: BASE_RING_DARK },
      { width: 2.05, color: BASE_IVORY },
      { width: 1.0, color: BASE_GOLD },
    ]);
  });

  it('keeps compact numbered capitals on the same warm ivory/gold rings', () => {
    const { g, calls } = recorder();
    drawCompactBaseIcon(g, 0, 0);
    const colors = lineStyles(calls).map((style) => style.color);
    expect(colors).toContain(BASE_RING_DARK);
    expect(colors).toContain(BASE_IVORY);
    expect(colors).toContain(BASE_GOLD);
  });

  it('uses distinct flat plates for unseen/remembered/live-neutral and terrain knowledge', () => {
    const { g, calls } = recorder();
    drawNeutralPlate(g, 0, 0, TileType.Empty, false);
    drawNeutralPlate(g, 48, 0, TileType.Empty, true);
    drawNeutralPlate(g, 96, 0, TileType.Mountain, true);
    drawNeutralPlate(g, 144, 0, TileType.Ocean, false);
    drawNeutralPlate(g, 192, 0, TileType.Neutral, false);
    expect(calls.filter((call) => call.op === 'beginFill').map((call) => call.args[0])).toEqual([
      NEUTRAL_PLATE,
      REMEMBERED_PLATE,
      REMEMBERED_MOUNTAIN_PLATE,
      OCEAN_PLATE,
      NEUTRAL_GUARD_PLATE,
    ]);
  });

  it('keeps live and remembered ocean wave glyphs visibly distinct', () => {
    const live = recorder();
    drawOceanGlyph(live.g, 0, 0, false);
    const remembered = recorder();
    drawOceanGlyph(remembered.g, 0, 0, true);
    expect(lineStyles(live.calls)[0]).toMatchObject({
      color: OCEAN_WAVE_COLOR,
      alpha: OCEAN_WAVE_ALPHA,
    });
    expect(lineStyles(remembered.calls)[0]).toMatchObject({
      color: OCEAN_REMEMBERED_WAVE_COLOR,
      alpha: OCEAN_REMEMBERED_WAVE_ALPHA,
    });
  });
});
