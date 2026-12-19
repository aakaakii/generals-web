import { describe, expect, it } from 'vitest';
import {
  ABSOLUTE_MIN_BOARD_ZOOM,
  boardMinZoom,
  fitMapZoom,
  MIN_BOARD_ZOOM,
  minZoomForMap,
  WIDE_VIEW_MAP_FACTOR,
} from './boardFit.js';

const TILE = 48;
const margin = 0.94;

/** Same normal default zoom the board uses (rounded to a whole world pixel). */
function defaultZoom(screenWidth: number, screenHeight: number): number {
  const fit = Math.min(screenWidth / (21 * TILE), screenHeight / (13 * TILE));
  const clamped = Math.min(Math.max(fit, 0.68), 1.66);
  return Math.round(clamped * TILE) / TILE;
}

function fitAt(screenWidth: number, screenHeight: number, mapWidth: number, mapHeight: number): number {
  return fitMapZoom({
    screenWidth,
    screenHeight,
    mapWidth,
    mapHeight,
    tileSize: TILE,
    minZoom: MIN_BOARD_ZOOM,
    maxZoom: defaultZoom(screenWidth, screenHeight),
  });
}

describe('preset map opening fit', () => {
  it('12×9 on 1440×900: the whole map fits, capped by the regular default zoom', () => {
    const zoom = fitAt(1440, 900, 12, 9);
    expect(defaultZoom(1440, 900)).toBeCloseTo(1.4375, 4);
    // Raw fit is min(2.5, 2.0833)*.94 ≈ 1.958, but the board must not open
    // closer than its normal default zoom → clamp is the default (1.4375).
    expect(zoom).toBeCloseTo(defaultZoom(1440, 900), 5);
    expect(12 * TILE * zoom).toBeLessThanOrEqual(1440);
    expect(9 * TILE * zoom).toBeLessThanOrEqual(900);
    // The fit math (with margin) would place the map fully inside the view.
    const raw = Math.min(1440 / (12 * TILE), 900 / (9 * TILE)) * margin;
    expect(12 * TILE * raw).toBeLessThanOrEqual(1440);
    expect(9 * TILE * raw).toBeLessThanOrEqual(900);
  });

  it('12×9 on a larger screen still never exceeds default zoom but stays fully visible', () => {
    const zoom = fitAt(1920, 1080, 12, 9);
    expect(zoom).toBeCloseTo(defaultZoom(1920, 1080), 5);
    expect(12 * TILE * zoom).toBeLessThanOrEqual(1920);
    expect(9 * TILE * zoom).toBeLessThanOrEqual(1080);
  });

  it('50×50 on 1920×1080 fits at ≈0.42 — above the floor, below default', () => {
    const zoom = fitAt(1920, 1080, 50, 50);
    expect(zoom).toBeCloseTo(Math.min(1920 / 2400, 1080 / 2400) * margin, 5);
    expect(zoom).toBeGreaterThan(MIN_BOARD_ZOOM);
    expect(zoom).toBeLessThan(defaultZoom(1920, 1080));
    expect(50 * TILE * zoom).toBeLessThanOrEqual(1080);
    expect(50 * TILE * zoom).toBeLessThanOrEqual(1920);
  });

  it('50×50 on 1440×900 clamps up to the MIN zoom floor (never lower)', () => {
    expect(fitAt(1440, 900, 50, 50)).toBe(MIN_BOARD_ZOOM);
    // At the floor the tall map only just exceeds the viewport; that is the
    // deliberate price of not breaking the shared zoom clamp.
    expect(50 * TILE * MIN_BOARD_ZOOM).toBeGreaterThan(900);
  });

  it('128×128 is always capped by the MIN zoom floor (no below-floor fit)', () => {
    for (const [w, h] of [[1440, 900], [1920, 1080], [2560, 1440], [390, 844]]) {
      expect(fitAt(w, h, 128, 128)).toBe(MIN_BOARD_ZOOM);
    }
    // The viewport then shows a large centred region rather than the whole map.
    expect(128 * TILE * MIN_BOARD_ZOOM).toBeGreaterThan(1440);
  });

  it('a tiny 4×3 map is not over-zoomed: the default zoom is the upper bound', () => {
    expect(fitAt(1440, 900, 4, 3)).toBe(defaultZoom(1440, 900));
  });

  it('keeps the 6% margin for a normally fitted map', () => {
    const zoom = fitAt(1200, 900, 25, 25);
    const expected = Math.min(1200 / (25 * TILE), 900 / (25 * TILE)) * margin;
    expect(zoom).toBeCloseTo(expected, 6);
    expect(25 * TILE * zoom).toBeCloseTo(900 * margin, 5);
    expect(25 * TILE * zoom).toBeLessThan(900);
  });

  it('uses the exact shared floor value and refuses to go below it', () => {
    expect(MIN_BOARD_ZOOM).toBe(0.38);
    const lower = fitMapZoom({
      screenWidth: 100, screenHeight: 100, mapWidth: 128, mapHeight: 128,
      tileSize: TILE, minZoom: MIN_BOARD_ZOOM, maxZoom: 1.66,
    });
    expect(lower).toBe(MIN_BOARD_ZOOM);
    const tiny = fitMapZoom({
      screenWidth: 1440, screenHeight: 900, mapWidth: 0, mapHeight: 0,
      tileSize: TILE, minZoom: MIN_BOARD_ZOOM, maxZoom: 1.2,
    });
    expect(tiny).toBe(1.2);
  });
});

describe('dynamic minimum zoom', () => {
  const minZoomAt = (
    screenWidth: number,
    screenHeight: number,
    mapWidth: number,
    mapHeight: number,
  ) => boardMinZoom({
    screenWidth, screenHeight, mapWidth, mapHeight, tileSize: TILE,
  });

  it('keeps the regular 0.38 floor for small maps', () => {
    expect(MIN_BOARD_ZOOM).toBe(0.38);
    expect(minZoomAt(1440, 900, 12, 9)).toBe(MIN_BOARD_ZOOM);
    expect(minZoomAt(1440, 900, 21, 13)).toBe(MIN_BOARD_ZOOM);
    expect(minZoomAt(1920, 1080, 30, 20)).toBe(MIN_BOARD_ZOOM);
  });

  it('lets 128×128 on 1440×900 zoom out to ≈0.098', () => {
    const zoom = minZoomAt(1440, 900, 128, 128);
    expect(zoom).toBeCloseTo(0.0977, 4);
    expect(zoom).toBeLessThan(MIN_BOARD_ZOOM);
    expect(zoom).toBeGreaterThan(ABSOLUTE_MIN_BOARD_ZOOM);
  });

  it('always allows a viewport spanning >= 1.5× the map on BOTH axes', () => {
    for (const [w, h] of [[1440, 900], [1920, 1080], [2560, 1440], [390, 844]]) {
      for (const [mw, mh] of [[12, 9], [21, 13], [50, 50], [64, 96], [128, 128]]) {
        const zoom = minZoomAt(w, h, mw, mh);
        expect(zoom).toBeLessThanOrEqual(MIN_BOARD_ZOOM);
        expect(zoom).toBeGreaterThanOrEqual(ABSOLUTE_MIN_BOARD_ZOOM);
        expect(w / zoom).toBeGreaterThanOrEqual(WIDE_VIEW_MAP_FACTOR * mw * TILE - 1e-6);
        expect(h / zoom).toBeGreaterThanOrEqual(WIDE_VIEW_MAP_FACTOR * mh * TILE - 1e-6);
      }
    }
  });

  it('never drops below the absolute safety bound', () => {
    const extreme = minZoomAt(320, 240, 512, 512);
    expect(extreme).toBeCloseTo(240 / (1.5 * 512 * TILE), 8);
    expect(extreme).toBeGreaterThan(ABSOLUTE_MIN_BOARD_ZOOM);
    expect(minZoomAt(1, 1, 512, 512)).toBe(ABSOLUTE_MIN_BOARD_ZOOM);
    expect(ABSOLUTE_MIN_BOARD_ZOOM).toBe(0.001);
  });

  it('falls back to the plain floor for degenerate inputs', () => {
    expect(minZoomAt(0, 900, 128, 128)).toBe(MIN_BOARD_ZOOM);
    expect(minZoomAt(1440, Number.NaN, 128, 128)).toBe(MIN_BOARD_ZOOM);
    expect(minZoomAt(1440, 900, 0, 0)).toBe(MIN_BOARD_ZOOM);
    expect(minZoomAt(1440, 900, 128, 128)).toBe(minZoomForMap({
      screenWidth: 1440, screenHeight: 900, mapWidth: 128, mapHeight: 128, tileSize: TILE,
    }));
  });

  it('lets the preset fit open below 0.38 once the dynamic floor allows it', () => {
    const dynamic = minZoomAt(1440, 900, 128, 128);
    const zoom = fitMapZoom({
      screenWidth: 1440,
      screenHeight: 900,
      mapWidth: 128,
      mapHeight: 128,
      tileSize: TILE,
      minZoom: dynamic,
      maxZoom: defaultZoom(1440, 900),
    });
    expect(zoom).toBeCloseTo(Math.min(1440 / (128 * TILE), 900 / (128 * TILE)) * margin, 5);
    expect(zoom).toBeLessThan(MIN_BOARD_ZOOM);
    expect(zoom).toBeGreaterThanOrEqual(dynamic);
    // The whole map now fits inside the viewport.
    expect(128 * TILE * zoom).toBeLessThanOrEqual(900);
  });
});
