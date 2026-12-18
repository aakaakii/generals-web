import { describe, expect, it } from 'vitest';
import { TileType } from '@generals/game-core';
import {
  BLOOM_MAX_REACH,
  bloomReachForStrength,
  bloomSampleCount,
  bloomStrengthForArmy,
  collectBloomSources,
  computeBloomRoi,
  createBloomField,
  stepBloomField,
  updateBloomTargets,
  type BloomBoardState,
} from './bloomField.js';
import type { Palette } from './boardTheme.js';

interface TestBoard extends BloomBoardState {
  terrain: Uint8Array;
  owner: Uint32Array;
  army: Int32Array;
  visible: Uint8Array;
}

function board(width: number, height: number): TestBoard {
  return {
    width,
    height,
    terrain: new Uint8Array(width * height).fill(TileType.Empty),
    owner: new Uint32Array(width * height),
    army: new Int32Array(width * height),
    visible: new Uint8Array(width * height).fill(1),
  };
}

const palette: Palette = { base: 0x112233, light: 0x334455, glow: 0x123456 };
const paletteFor = (): Palette => palette;

function put(
  state: TestBoard,
  x: number,
  y: number,
  terrain: number,
  ownerId: number,
  army: number,
): void {
  const idx = y * state.width + x;
  state.terrain[idx] = terrain;
  state.owner[idx] = ownerId;
  state.army[idx] = army;
}

describe('bloom army response and connected aggregation', () => {
  it('is zero at or below the minimum, grows monotonically and saturates', () => {
    expect(bloomStrengthForArmy(8)).toBe(0);
    expect(bloomStrengthForArmy(7)).toBe(0);
    expect(bloomStrengthForArmy(-100)).toBe(0);
    const low = bloomStrengthForArmy(20);
    const high = bloomStrengthForArmy(300);
    expect(low).toBeGreaterThan(0);
    expect(high).toBeGreaterThan(low);
    expect(bloomStrengthForArmy(3000)).toBeCloseTo(1, 10);
    expect(bloomStrengthForArmy(100000)).toBeCloseTo(1, 10);
  });

  it('shares a component aggregate across same-owner visible land only', () => {
    const state = board(5, 2);
    put(state, 1, 0, TileType.Empty, 1, 100);
    put(state, 2, 0, TileType.Empty, 1, 20);
    put(state, 0, 1, TileType.Empty, 1, 60); // diagonal, separate component
    put(state, 2, 1, TileType.Ocean, 1, 1000); // ocean is never territory
    put(state, 3, 0, TileType.Empty, 1, 1000);
    state.visible[0 * 5 + 3] = 0; // remembered, not visible
    put(state, 4, 0, TileType.Empty, 2, 10);
    put(state, 1, 1, TileType.Neutral, 0, 50);
    put(state, 3, 1, TileType.Empty, 1, 1000);
    state.visible[1 * 5 + 3] = 0; // fogged owner cell

    const field = createBloomField();
    updateBloomTargets(state, paletteFor, field);

    const strong = bloomStrengthForArmy(100);
    const weak = bloomStrengthForArmy(20);
    const aggregate = strong * 0.7 + ((strong + weak) / 2) * 0.3;
    const idx = (x: number, y: number): number => y * 5 + x;
    expect(field.intensityTarget[idx(1, 0)]).toBeCloseTo(strong, 6);
    expect(field.intensityTarget[idx(2, 0)]).toBeCloseTo(aggregate, 6);
    expect(field.intensityTarget[idx(0, 1)]).toBeCloseTo(bloomStrengthForArmy(60), 6);
    expect(field.intensityTarget[idx(2, 1)]).toBe(0); // Ocean
    expect(field.intensityTarget[idx(3, 0)]).toBe(0); // remembered
    expect(field.intensityTarget[idx(1, 1)]).toBe(0); // Neutral
    expect(field.intensityTarget[idx(3, 1)]).toBe(0); // fogged
    expect(field.intensityTarget[idx(4, 0)]).toBeGreaterThan(0); // separate owner
    // Fresh territory starts already tinted; non-territory cells do not.
    expect(Array.from(field.rgb.slice(idx(1, 0) * 3, idx(1, 0) * 3 + 3))).toEqual([0x12, 0x34, 0x56]);
    expect(Array.from(field.rgb.slice(idx(1, 1) * 3, idx(1, 1) * 3 + 3))).toEqual([0, 0, 0]);
  });
});

describe('bloom sources and render ROI', () => {
  it('collects a visible ocean-facing edge while rival, fog and remembered edges stay silent', () => {
    const state = board(5, 3);
    put(state, 2, 1, TileType.Empty, 1, 100);
    put(state, 2, 0, TileType.Empty, 2, 50); // visible rival above
    put(state, 3, 1, TileType.Ocean, 0, 0); // visible ocean on the right
    put(state, 2, 2, TileType.Empty, 0, 0);
    state.visible[2 * 5 + 2] = 0; // remembered below
    put(state, 1, 1, TileType.Unknown, 0, 0); // unknown fog on the left

    const intensity = new Float32Array(15);
    intensity[1 * 5 + 2] = 0.5;
    const field = collectBloomSources(state, { minX: 0, minY: 0, maxX: 4, maxY: 2 }, intensity);
    expect(field?.sources.get(1)).toEqual([{ idx: 7, x: 2, y: 1, side: 1 }]);
    // The Ocean cell itself never enters the emitter set.
    expect(field?.sources.has(0)).toBe(false);
    expect(field?.minX).toBe(96);
    expect(field?.minY).toBe(48);
    expect(field?.maxX).toBe(144);
    expect(field?.maxY).toBe(96);
  });

  it('clips the render ROI to the visible world and enforces the texture ceiling', () => {
    const field = {
      sources: new Map(),
      minX: 96,
      minY: 48,
      maxX: 144,
      maxY: 96,
    };
    expect(computeBloomRoi(field, { left: 0, top: 0, right: 500, bottom: 500 })).toEqual({
      x: 32,
      y: 0,
      width: 176,
      height: 160,
      pixelsPerWorld: 4,
    });
    expect(computeBloomRoi(field, { left: 100, top: 100, right: 150, bottom: 150 })).toEqual({
      x: 100,
      y: 100,
      width: 50,
      height: 50,
      pixelsPerWorld: 4,
    });
    const huge = {
      sources: new Map(),
      minX: -500,
      minY: -500,
      maxX: 500,
      maxY: 500,
    };
    const roi = computeBloomRoi(huge, { left: -2000, top: -2000, right: 2000, bottom: 2000 });
    expect(roi?.x).toBe(-BLOOM_MAX_REACH - 500);
    expect(roi?.pixelsPerWorld).toBeCloseTo(1024 / (1000 + BLOOM_MAX_REACH * 2), 10);
  });
});

describe('bloom smoothing and helper ranges', () => {
  it('steps intensity/RGB toward targets and repaints when zoom changes', () => {
    const field = createBloomField();
    field.intensity = new Float32Array([0]);
    field.intensityTarget = new Float32Array([1]);
    field.rgb = new Float32Array([0, 0, 0]);
    field.rgbTarget = new Float32Array([100, 100, 100]);
    field.dirty = false;
    expect(stepBloomField(field, 1, 1)).toBe(true);
    expect(field.intensity[0]).toBeGreaterThan(0);
    expect(field.intensity[0]).toBeLessThan(1);
    expect(field.rgb[0]).toBeGreaterThan(0);
    expect(field.dirty).toBe(false);

    field.intensity[0] = 1;
    field.rgb.set([100, 100, 100]);
    field.renderedZoom = 1;
    expect(stepBloomField(field, 1, 1)).toBe(false);
    expect(stepBloomField(field, 1, 1.5)).toBe(true);
  });

  it('clamps halo reach and sample count to the tuned ranges', () => {
    expect(bloomReachForStrength(0, 1)).toBe(26);
    expect(bloomReachForStrength(1, 1)).toBe(64);
    expect(bloomReachForStrength(0, 0.5)).toBe(52);
    expect(bloomReachForStrength(0, 10)).toBe(8);
    expect(bloomSampleCount(8)).toBe(14);
    expect(bloomSampleCount(64)).toBe(4);
  });
});
