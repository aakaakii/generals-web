import { describe, expect, it } from 'vitest';
import type { Graphics, Text } from 'pixi.js';
import {
  drawSelectionFrame,
  selectionFrameCacheFor,
  selectionFrameNeedsRedraw,
  type SelectionFrameInput,
} from './boardSelection.js';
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

describe('selection frame redraw cache', () => {
  const input = (overrides: Partial<SelectionFrameInput> = {}): SelectionFrameInput => ({
    selection: { x: 2, y: 3 },
    splitMode: false,
    spectating: false,
    zoom: 1,
    palette,
    ...overrides,
  });

  it('skips identical and sub-pixel-zoom redraws, but draws real changes', () => {
    const first = input();
    const cache = selectionFrameCacheFor(first);
    expect(selectionFrameNeedsRedraw(null, first)).toBe(true);
    expect(selectionFrameNeedsRedraw(cache, input())).toBe(false);
    expect(selectionFrameNeedsRedraw(cache, input({ zoom: 1.0001 }))).toBe(false);
    expect(selectionFrameNeedsRedraw(cache, input({ zoom: 1.01 }))).toBe(true);
    expect(selectionFrameNeedsRedraw(cache, input({ selection: { x: 3, y: 3 } }))).toBe(true);
    expect(selectionFrameNeedsRedraw(cache, input({ splitMode: true }))).toBe(true);
    expect(selectionFrameNeedsRedraw(cache, input({ palette: { ...palette, light: 0xffffff } }))).toBe(true);
  });

  it('repaints on overview threshold crossings and clears once for invisible focus', () => {
    const near = input({ zoom: 0.5599 });
    const cache = selectionFrameCacheFor(near);
    expect(selectionFrameNeedsRedraw(cache, input({ zoom: 0.5601 }))).toBe(true);

    const spectator = input({ spectating: true });
    expect(selectionFrameNeedsRedraw(cache, spectator)).toBe(true);
    const cleared = selectionFrameCacheFor(spectator);
    expect(selectionFrameNeedsRedraw(cleared, input({ spectating: true, selection: null }))).toBe(false);
    expect(selectionFrameNeedsRedraw(cleared, input({ spectating: true, zoom: 2 }))).toBe(false);
    expect(selectionFrameNeedsRedraw(cleared, input({ zoom: 1 }))).toBe(true);
  });
});
describe('selection frame below the old 0.38 floor', () => {
  const input = (overrides: Partial<SelectionFrameInput> = {}): SelectionFrameInput => ({
    selection: { x: 2, y: 3 },
    splitMode: false,
    spectating: false,
    zoom: 1,
    palette,
    ...overrides,
  });
  it('keeps a low zoom in the cache instead of collapsing it onto 0.38', () => {
    const cache = selectionFrameCacheFor(input({ zoom: 0.1 }));
    expect(cache.zoom).toBeCloseTo(0.1, 10);
    expect(cache.overview).toBe(true);
    expect(selectionFrameNeedsRedraw(cache, input({ zoom: 0.1 }))).toBe(false);
    // Distinct low zooms must repaint; the old floor made these identical.
    expect(selectionFrameNeedsRedraw(cache, input({ zoom: 0.2 }))).toBe(true);
    expect(selectionFrameNeedsRedraw(cache, input({ zoom: 0.38 }))).toBe(true);
  });

  it('still skips a sub-pixel zoom change at a very low zoom', () => {
    const cache = selectionFrameCacheFor(input({ zoom: 0.1 }));
    expect(selectionFrameNeedsRedraw(cache, input({ zoom: 0.1001 }))).toBe(false);
  });

  it('draws finite geometry at a very low zoom and for a non-finite zoom', () => {
    for (const zoom of [0.098, 0.1, 0.34, Number.NaN]) {
      const { g, calls } = recorder();
      const b = badge();
      drawSelectionFrame(g, b.text, input({ zoom, splitMode: true }));
      const numbers = calls.flatMap((call) => call.args)
        .filter((arg): arg is number => typeof arg === 'number');
      expect(numbers.length).toBeGreaterThan(0);
      for (const value of numbers) expect(Number.isFinite(value)).toBe(true);
      expect(calls.some((call) => call.op === 'drawRoundedRect')).toBe(true);
    }
  });
});
