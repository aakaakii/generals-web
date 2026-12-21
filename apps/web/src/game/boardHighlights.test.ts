import { describe, expect, it } from 'vitest';
import type { Graphics } from 'pixi.js';
import { drawBoardHighlights, type BoardHighlightsInput } from './boardHighlights.js';

interface DrawnRect {
  x: number;
  y: number;
  width: number;
  height: number;
  stroke?: { width: number; color: number; alpha: number };
  fill?: { color: number; alpha: number };
}

function recordingGraphics(): { graphics: Graphics; rects: DrawnRect[]; cleared: () => number } {
  const rects: DrawnRect[] = [];
  let stroke: DrawnRect['stroke'];
  let fill: DrawnRect['fill'];
  let clears = 0;
  const graphics = {
    clear() {
      clears += 1;
    },
    lineStyle(value: { width: number; color: number; alpha: number } | 0) {
      stroke = value === 0 ? undefined : { ...value };
    },
    beginFill(color: number, alpha: number) {
      fill = { color, alpha };
    },
    endFill() {
      fill = undefined;
    },
    drawRoundedRect(x: number, y: number, width: number, height: number) {
      rects.push({ x, y, width, height, ...(stroke ? { stroke: { ...stroke } } : {}), ...(fill ? { fill: { ...fill } } : {}) });
    },
    moveTo() {},
    lineTo() {},
  } as unknown as Graphics;
  return { graphics, rects, cleared: () => clears };
}

function input(overrides: Partial<BoardHighlightsInput> = {}): BoardHighlightsInput {
  return {
    manualMarker: null,
    spectatorFocuses: [],
    spectating: false,
    zoom: 1,
    ...overrides,
  };
}

describe('board highlights', () => {
  it('draws the local manual marker with a thick dark keel, gold band and bright core', () => {
    const recorder = recordingGraphics();
    drawBoardHighlights(recorder.graphics, input({ manualMarker: { x: 2, y: 3 } }));
    expect(recorder.cleared()).toBe(1);
    expect(recorder.rects.some((rect) => rect.fill?.color === 0xffd83d && rect.fill.alpha === 0.2)).toBe(true);
    expect(recorder.rects.some((rect) => rect.stroke?.color === 0x241500 && rect.stroke.width >= 8)).toBe(true);
    expect(recorder.rects.some((rect) => rect.stroke?.color === 0xffd83d && rect.stroke.width >= 5)).toBe(true);
    expect(recorder.rects.some((rect) => rect.stroke?.color === 0xfff8cf)).toBe(true);
  });

  it('keeps stroke weights constant on screen across the zoom range', () => {
    for (const zoom of [0.12, 0.5, 1, 3]) {
      const recorder = recordingGraphics();
      drawBoardHighlights(recorder.graphics, input({
        manualMarker: { x: 1, y: 1 },
        zoom,
      }));
      const gold = recorder.rects.find(
        (rect) => rect.stroke?.color === 0xffd83d,
      )?.stroke;
      expect(gold).toBeDefined();
      expect(gold!.width * Math.min(zoom, 2.7)).toBeCloseTo(5.2, 5);
    }
  });

  it('draws every spectator focus with player colour, a white core and stacked rings', () => {
    const recorder = recordingGraphics();
    drawBoardHighlights(recorder.graphics, input({
      spectating: true,
      spectatorFocuses: [
        { playerId: 1, x: 2, y: 3, color: 0x00ff00 },
        { playerId: 2, x: 2, y: 3, color: 0xff0000 },
        { playerId: 3, x: 5, y: 6, color: 0x0000ff },
      ],
      zoom: 0.5,
    }));
    const strokes = recorder.rects.flatMap((rect) => rect.stroke ? [rect.stroke] : []);
    expect(strokes.some((stroke) => stroke.color === 0x020811 && stroke.width === 14.4)).toBe(true);
    expect(strokes.some((stroke) => stroke.color === 0x29ff29)).toBe(true);
    expect(strokes.some((stroke) => stroke.color === 0x2929ff)).toBe(true);
    expect(strokes.some((stroke) => stroke.width === 2.7)).toBe(true);
    // Same-tile focuses occupy separate concentric rectangles.
    const atFirstTile = recorder.rects.filter(
      (rect) => rect.x <= 2 * 48 + 0.01 && rect.y <= 3 * 48 + 0.01 && rect.width >= 48,
    );
    expect(atFirstTile).toHaveLength(6);
  });

  it('shows only the matching highlight family in each mode', () => {
    const active = recordingGraphics();
    drawBoardHighlights(active.graphics, input({
      manualMarker: { x: 1, y: 1 },
      spectating: false,
      spectatorFocuses: [{ playerId: 1, x: 4, y: 4, color: 0x00ff00 }],
    }));
    expect(active.rects.some((rect) => rect.fill?.color === 0x38ff38)).toBe(false);
    expect(active.rects.some((rect) => rect.fill?.color === 0xffd83d)).toBe(true);

    const spectator = recordingGraphics();
    drawBoardHighlights(spectator.graphics, input({
      manualMarker: { x: 1, y: 1 },
      spectating: true,
      spectatorFocuses: [{ playerId: 1, x: 4, y: 4, color: 0x00ff00 }],
    }));
    expect(spectator.rects.some((rect) => rect.fill?.color === 0x38ff38)).toBe(true);
    expect(spectator.rects.some((rect) => rect.fill?.color === 0xffd83d)).toBe(false);
  });
});
