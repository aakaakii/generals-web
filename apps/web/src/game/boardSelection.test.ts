import { describe, expect, it } from 'vitest';
import type { Graphics, Text } from 'pixi.js';
import { drawSelectionFrame } from './boardSelection.js';
import type { Palette } from './boardTheme.js';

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

function badge(): { text: Text; state: { visible: boolean; x: number; y: number; scale: number } } {
  const state = { visible: false, x: 0, y: 0, scale: 1 };
  const text = {
    get visible() { return state.visible; },
    set visible(value: boolean) { state.visible = value; },
    position: { set(x: number, y: number) { state.x = x; state.y = y; } },
    scale: { set(scale: number) { state.scale = scale; } },
  } as unknown as Text;
  return { text, state };
}

const palette: Palette = { base: 0x223344, light: 0x66aacc, glow: 0x88bbdd };

describe('selection frame and split cue', () => {
  it('hides the split badge for an ordinary selection and reveals it in split mode', () => {
    const normal = recorder();
    const normalBadge = badge();
    drawSelectionFrame(normal.g, normalBadge.text, {
      selection: { x: 2, y: 3 },
      splitMode: false,
      spectating: false,
      zoom: 1,
      palette,
    });
    expect(normalBadge.state.visible).toBe(false);
    expect(normal.calls.filter((call) => call.op === 'drawRoundedRect')).toHaveLength(2);

    const split = recorder();
    const splitBadge = badge();
    drawSelectionFrame(split.g, splitBadge.text, {
      selection: { x: 2, y: 3 },
      splitMode: true,
      spectating: false,
      zoom: 1,
      palette,
    });
    expect(splitBadge.state.visible).toBe(true);
    expect(split.calls.filter((call) => call.op === 'drawRoundedRect')).toHaveLength(4);
    expect(split.calls.some((call) => call.op === 'drawCircle')).toBe(true);
  });

  it('never draws the frame or split badge for spectators or no selection', () => {
    for (const input of [
      { selection: { x: 1, y: 1 }, splitMode: true, spectating: true, zoom: 1, palette },
      { selection: null, splitMode: true, spectating: false, zoom: 1, palette },
    ]) {
      const { g, calls } = recorder();
      const b = badge();
      drawSelectionFrame(g, b.text, input);
      expect(b.state.visible).toBe(false);
      expect(calls.filter((call) => call.op !== 'clear')).toHaveLength(0);
    }
  });
});
