/**
 * Pure world-space viewport math shared by PixiBoard and tests.
 *
 * The board renders in world pixels (one tile = TILE_SIZE), while the camera
 * stores its centre and zoom in the same space. Culling uses an expanded world
 * rectangle so a fast pan never exposes an undrawn edge before the next redraw.
 */

export interface WorldRect {
  left: number;
  top: number;
  right: number;
  bottom: number;
}

export interface TileBounds {
  minX: number;
  minY: number;
  maxX: number;
  maxY: number;
}

export interface CameraView {
  x: number;
  y: number;
  zoom: number;
}

/** Default extra tile ring kept drawn beyond the visible viewport. */
export const DEFAULT_VIEWPORT_SAFETY_TILES = 3;
/** Zoom at and above which the normal safety ring is enough. */
export const OVERVIEW_SAFETY_ZOOM = 0.6;
/** Maximum extra ring used at the widest overview to amortize fast drags. */
export const MAX_OVERVIEW_SAFETY_EXTRA_TILES = 9;

function safeZoom(zoom: number): number {
  return Number.isFinite(zoom) && zoom > 0 ? zoom : 1;
}

/** World-space rectangle currently visible through a CSS-pixel viewport. */
export function cameraWorldViewport(
  camera: CameraView,
  screenWidth: number,
  screenHeight: number,
  out?: WorldRect,
): WorldRect {
  const zoom = safeZoom(camera.zoom);
  const halfWidth = Math.max(1, screenWidth) / (2 * zoom);
  const halfHeight = Math.max(1, screenHeight) / (2 * zoom);
  const rect = out ?? { left: 0, top: 0, right: 0, bottom: 0 };
  rect.left = camera.x - halfWidth;
  rect.top = camera.y - halfHeight;
  rect.right = camera.x + halfWidth;
  rect.bottom = camera.y + halfHeight;
  return rect;
}

/** Expand a world rectangle by a non-negative pixel margin on every side. */
export function padWorldRect(rect: WorldRect, padding: number): WorldRect {
  const amount = Number.isFinite(padding) ? Math.max(0, padding) : 0;
  return {
    left: rect.left - amount,
    top: rect.top - amount,
    right: rect.right + amount,
    bottom: rect.bottom + amount,
  };
}

export function intersectWorldRects(a: WorldRect, b: WorldRect): WorldRect | null {
  const left = Math.max(a.left, b.left);
  const top = Math.max(a.top, b.top);
  const right = Math.min(a.right, b.right);
  const bottom = Math.min(a.bottom, b.bottom);
  if (right < left || bottom < top) return null;
  return { left, top, right, bottom };
}

export function rectContainsRect(
  outer: WorldRect,
  inner: WorldRect,
  epsilon = 1e-6,
): boolean {
  return inner.left >= outer.left - epsilon
    && inner.top >= outer.top - epsilon
    && inner.right <= outer.right + epsilon
    && inner.bottom <= outer.bottom + epsilon;
}

export function rectsIntersect(a: WorldRect, b: WorldRect): boolean {
  return a.right >= b.left && a.left <= b.right
    && a.bottom >= b.top && a.top <= b.bottom;
}

export function pointInRect(
  x: number,
  y: number,
  rect: WorldRect,
  padding = 0,
): boolean {
  const amount = Number.isFinite(padding) ? Math.max(0, padding) : 0;
  return x >= rect.left - amount
    && x <= rect.right + amount
    && y >= rect.top - amount
    && y <= rect.bottom + amount;
}

/**
 * Inclusive tile range covering `viewport` plus `safetyTiles` beyond it,
 * clipped to the playable map. An empty map yields an inverted empty range.
 */
export function tileBoundsForViewport(
  viewport: WorldRect,
  tileSize: number,
  mapWidth: number,
  mapHeight: number,
  safetyTiles = DEFAULT_VIEWPORT_SAFETY_TILES,
): TileBounds {
  const tile = Number.isFinite(tileSize) && tileSize > 0 ? tileSize : 1;
  const width = Math.max(0, Math.floor(mapWidth));
  const height = Math.max(0, Math.floor(mapHeight));
  if (width === 0 || height === 0) return { minX: 0, minY: 0, maxX: -1, maxY: -1 };
  const safety = Number.isFinite(safetyTiles) ? Math.max(0, safetyTiles) : 0;
  const padded = padWorldRect(viewport, safety * tile);
  return {
    minX: Math.min(width - 1, Math.max(0, Math.floor(padded.left / tile))),
    minY: Math.min(height - 1, Math.max(0, Math.floor(padded.top / tile))),
    maxX: Math.min(width - 1, Math.max(0, Math.ceil(padded.right / tile) - 1)),
    maxY: Math.min(height - 1, Math.max(0, Math.ceil(padded.bottom / tile) - 1)),
  };
}

/**
 * Keep a wider pre-drawn ring at overview zoom. Fast wide-view drags can cross
 * several tiles per frame; a three-tile ring would force a full Graphics
 * rebuild every frame. The extra margin is kept local to the viewport and is
 * capped so memory and first-frame work stay bounded.
 */
export function viewportSafetyTilesForZoom(zoom: number): number {
  const z = safeZoom(zoom);
  if (z >= OVERVIEW_SAFETY_ZOOM) return DEFAULT_VIEWPORT_SAFETY_TILES;
  const extra = Math.min(
    MAX_OVERVIEW_SAFETY_EXTRA_TILES,
    Math.ceil((OVERVIEW_SAFETY_ZOOM - z) * 40),
  );
  return DEFAULT_VIEWPORT_SAFETY_TILES + extra;
}

/**
 * Whether the playable portion of `viewport` is already inside the last
 * culled redraw. Viewing the known abyss outside the map does not require a
 * redraw; without this clip, a camera resting at a map edge would redraw every
 * frame because the unclipped viewport extends past the tile coverage.
 */
export function viewportCoveredByDrawnMap(
  viewport: WorldRect,
  drawnCoverage: WorldRect | null,
  mapWidth: number,
  mapHeight: number,
  tileSize: number,
): boolean {
  if (!drawnCoverage) return false;
  // Allocation-free equivalent of intersect(viewport, mapRect) + containment.
  // This runs once per rAF while the camera is at rest or gliding.
  const mapRight = Math.max(0, mapWidth) * tileSize;
  const mapBottom = Math.max(0, mapHeight) * tileSize;
  const left = Math.max(viewport.left, 0);
  const top = Math.max(viewport.top, 0);
  const right = Math.min(viewport.right, mapRight);
  const bottom = Math.min(viewport.bottom, mapBottom);
  if (right < left || bottom < top) return false;
  const epsilon = 1e-6;
  return left >= drawnCoverage.left - epsilon
    && top >= drawnCoverage.top - epsilon
    && right <= drawnCoverage.right + epsilon
    && bottom <= drawnCoverage.bottom + epsilon;
}

export function worldRectForTileBounds(bounds: TileBounds, tileSize: number): WorldRect {
  return {
    left: bounds.minX * tileSize,
    top: bounds.minY * tileSize,
    right: (bounds.maxX + 1) * tileSize,
    bottom: (bounds.maxY + 1) * tileSize,
  };
}

export function isTileInBounds(x: number, y: number, bounds: TileBounds): boolean {
  return x >= bounds.minX && x <= bounds.maxX && y >= bounds.minY && y <= bounds.maxY;
}