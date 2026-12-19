import { describe, expect, it } from 'vitest';
import {
  cameraWorldViewport,
  intersectWorldRects,
  isTileInBounds,
  padWorldRect,
  pointInRect,
  rectContainsRect,
  rectsIntersect,
  tileBoundsForViewport,
  viewportSafetyTilesForZoom,
  viewportCoveredByDrawnMap,
  worldRectForTileBounds,
} from './viewportCulling.js';

const TILE = 48;

describe('camera world viewport', () => {
  it('projects the CSS viewport through camera centre and zoom', () => {
    expect(cameraWorldViewport({ x: 480, y: 384, zoom: 1 }, 1000, 800)).toEqual({
      left: -20,
      top: -16,
      right: 980,
      bottom: 784,
    });
    expect(cameraWorldViewport({ x: 240, y: 192, zoom: 2 }, 480, 320)).toEqual({
      left: 120,
      top: 112,
      right: 360,
      bottom: 272,
    });
    // Invalid zoom falls back to 1 instead of producing infinities.
    expect(cameraWorldViewport({ x: 0, y: 0, zoom: 0 }, 100, 100)).toEqual({
      left: -50,
      top: -50,
      right: 50,
      bottom: 50,
    });
  });

  it('reuses a scratch rectangle for per-frame viewport checks', () => {
    const scratch = { left: 0, top: 0, right: 0, bottom: 0 };
    const result = cameraWorldViewport({ x: 100, y: 80, zoom: 2 }, 400, 300, scratch);
    expect(result).toBe(scratch);
    expect(scratch).toEqual({ left: 0, top: 5, right: 200, bottom: 155 });
    cameraWorldViewport({ x: 100, y: 80, zoom: 1 }, 400, 300, scratch);
    expect(scratch).toEqual({ left: -100, top: -70, right: 300, bottom: 230 });
  });

  it('pads, intersects and tests containment in world space', () => {
    const visible = { left: 100, top: 100, right: 300, bottom: 200 };
    const padded = padWorldRect(visible, 48);
    expect(padded).toEqual({ left: 52, top: 52, right: 348, bottom: 248 });
    expect(rectContainsRect(padded, visible)).toBe(true);
    expect(rectContainsRect(visible, padded)).toBe(false);

    const outside = { left: 320, top: 0, right: 400, bottom: 100 };
    expect(rectsIntersect(padded, outside)).toBe(true);
    expect(intersectWorldRects(padded, outside)).toEqual({
      left: 320,
      top: 52,
      right: 348,
      bottom: 100,
    });
    expect(rectsIntersect(visible, outside)).toBe(false);
    expect(intersectWorldRects(visible, outside)).toBeNull();
    expect(pointInRect(310, 90, visible, 12)).toBe(true);
    expect(pointInRect(310, 90, visible)).toBe(false);
  });
});

describe('culling tile bounds and redraw coverage', () => {
  it('keeps a small ring at normal zoom and widens it only at overview', () => {
    expect(viewportSafetyTilesForZoom(1)).toBe(3);
    expect(viewportSafetyTilesForZoom(0.6)).toBe(3);
    expect(viewportSafetyTilesForZoom(0.52)).toBe(7);
    expect(viewportSafetyTilesForZoom(0.38)).toBe(12);
    expect(viewportSafetyTilesForZoom(0.1)).toBe(12);
  });

  it('covers the viewport plus the safety ring and clips to the map', () => {
    const viewport = { left: 0, top: 0, right: 100, bottom: 100 };
    const bounds = tileBoundsForViewport(viewport, TILE, 10, 8, 2);
    expect(bounds).toEqual({ minX: 0, minY: 0, maxX: 4, maxY: 4 });
    expect(worldRectForTileBounds(bounds, TILE)).toEqual({
      left: 0,
      top: 0,
      right: 240,
      bottom: 240,
    });
    expect(isTileInBounds(4, 4, bounds)).toBe(true);
    expect(isTileInBounds(5, 4, bounds)).toBe(false);
  });

  it('does not require a redraw for small pans inside the drawn safety ring', () => {
    const camera = { x: 500, y: 400, zoom: 1 };
    const screenW = 400;
    const screenH = 300;
    const initialViewport = cameraWorldViewport(camera, screenW, screenH);
    const drawnBounds = tileBoundsForViewport(initialViewport, TILE, 40, 40, 3);
    const drawnCoverage = worldRectForTileBounds(drawnBounds, TILE);
    expect(rectContainsRect(drawnCoverage, initialViewport)).toBe(true);

    // One tile of panning still stays inside the pre-drawn margin.
    const smallPan = cameraWorldViewport({ ...camera, x: camera.x + TILE }, screenW, screenH);
    expect(rectContainsRect(drawnCoverage, smallPan)).toBe(true);

    // Once the visible edge crosses the drawn coverage, a redraw is required.
    const largePan = cameraWorldViewport({ ...camera, x: camera.x + TILE * 5 }, screenW, screenH);
    expect(rectContainsRect(drawnCoverage, largePan)).toBe(false);
  });

  it('expands the drawn coverage when zooming out, but not when zooming in', () => {
    const viewport = cameraWorldViewport({ x: 960, y: 960, zoom: 1 }, 800, 600);
    const drawn = worldRectForTileBounds(tileBoundsForViewport(viewport, TILE, 40, 40, 2), TILE);
    const zoomedIn = cameraWorldViewport({ x: 960, y: 960, zoom: 2 }, 800, 600);
    const zoomedOut = cameraWorldViewport({ x: 960, y: 960, zoom: 0.5 }, 800, 600);
    expect(rectContainsRect(drawn, zoomedIn)).toBe(true);
    expect(rectContainsRect(drawn, zoomedOut)).toBe(false);
  });

  it('does not require redraws for the known abyss outside the map edge', () => {
    const mapWidth = 20;
    const mapHeight = 8;
    const edgeViewport = { left: -120, top: 40, right: 360, bottom: 400 };
    const drawn = worldRectForTileBounds(
      tileBoundsForViewport(edgeViewport, TILE, mapWidth, mapHeight, 3),
      TILE,
    );
    expect(viewportCoveredByDrawnMap(edgeViewport, drawn, mapWidth, mapHeight, TILE)).toBe(true);
    // Moving into an undrawn part of the map still asks for a redraw.
    const panned = { left: 200, top: 40, right: 1000, bottom: 400 };
    expect(viewportCoveredByDrawnMap(panned, drawn, mapWidth, mapHeight, TILE)).toBe(false);
    expect(viewportCoveredByDrawnMap(edgeViewport, null, mapWidth, mapHeight, TILE)).toBe(false);
    // Entirely outside the map has no visible playable portion to require a redraw.
    expect(viewportCoveredByDrawnMap(
      { left: -500, top: -500, right: -100, bottom: -100 },
      drawn,
      mapWidth,
      mapHeight,
      TILE,
    )).toBe(false);
    expect(viewportCoveredByDrawnMap(
      { left: -10, top: -10, right: 0, bottom: 0 },
      { left: 0, top: 0, right: 1, bottom: 1 },
      mapWidth,
      mapHeight,
      TILE,
    )).toBe(true);
  });
});