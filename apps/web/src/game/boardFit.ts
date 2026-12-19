/**
 * The board's lowest allowed zoom. Every camera path (wheel, ±, selection
 * geometry, labels, LOD) clamps against this same value; the preset-map fit
 * must never go below it or those systems would disagree about the scale.
 */
export const MIN_BOARD_ZOOM = 0.38;

/**
 * Highest allowed zoom. It lives next to the floor so C's 20%/80% focus stops
 * and every other zoom path share the exact same range (see cameraFraming.ts).
 */
export const MAX_BOARD_ZOOM = 2.7;

export interface FitMapZoomOptions {
  screenWidth: number;
  screenHeight: number;
  mapWidth: number;
  mapHeight: number;
  tileSize: number;
  minZoom: number;
  /** The board's regular default zoom; small maps must not start closer. */
  maxZoom: number;
  /** Fraction of the viewport the fitted world may occupy (6% breathing room). */
  margin?: number;
}

/**
 * Opening zoom for a preset map: the whole world fits inside the viewport
 * with a small margin and is centred on the map's geometric centre.
 *
 * Clamped to [minZoom, maxZoom]: below MIN_BOARD_ZOOM the rest of the board's
 * selection/label math would desync, and above the normal default zoom a tiny
 * map would open absurdly close-up. A map larger than the viewport at the
 * floor (e.g. 128×128) therefore shows the largest allowed centred region.
 */
export function fitMapZoom(options: FitMapZoomOptions): number {
  const {
    screenWidth, screenHeight, mapWidth, mapHeight, tileSize, minZoom, maxZoom,
  } = options;
  if (mapWidth <= 0 || mapHeight <= 0) return maxZoom;
  const margin = options.margin ?? 0.94;
  const fit = Math.min(
    screenWidth / (mapWidth * tileSize),
    screenHeight / (mapHeight * tileSize),
  ) * margin;
  const upper = Math.max(minZoom, maxZoom);
  return Math.min(Math.max(fit, minZoom), upper);
}

/**
 * Absolute safety net for the dynamic floor. It sits far below every supported
 * 128×128 desktop combination, so the 1.5× coverage contract is preserved in
 * practice; it exists only to keep the zoom range finite and positive on
 * degenerate/extreme inputs.
 */
export const ABSOLUTE_MIN_BOARD_ZOOM = 0.001;

/**
 * How much world the widest view must be able to show: the viewport may always
 * be zoomed out until it spans at least 1.5× the map on BOTH axes.
 */
export const WIDE_VIEW_MAP_FACTOR = 1.5;

export interface BoardMinZoomOptions {
  screenWidth: number;
  screenHeight: number;
  mapWidth: number;
  mapHeight: number;
  tileSize: number;
  /** The regular default floor (MIN_BOARD_ZOOM); small maps keep exactly this. */
  floor?: number;
  absoluteMin?: number;
  wideFactor?: number;
}

/**
 * Dynamic lowest zoom for the current map and viewport.
 *
 * The normal default view keeps the shared 0.38 floor, but a large map may be
 * zoomed out further so the viewport can always span at least `wideFactor`
 * (1.5×) the whole map horizontally AND vertically:
 *
 *   minZoom = min(floor, screenW / (1.5·mapW·TILE), screenH / (1.5·mapH·TILE))
 *
 * Because the returned zoom never exceeds either per-axis ratio, the visible
 * world width and height are both >= 1.5 × the map extent. 128×128 on
 * 1440×900 therefore bottoms out at ≈0.098, while a small map stays at 0.38.
 * Non-positive / non-finite inputs fall back to the plain floor.
 */
export function boardMinZoom(options: BoardMinZoomOptions): number {
  const floor = options.floor ?? MIN_BOARD_ZOOM;
  const absoluteMin = options.absoluteMin ?? ABSOLUTE_MIN_BOARD_ZOOM;
  const wideFactor = options.wideFactor ?? WIDE_VIEW_MAP_FACTOR;
  const {
    screenWidth, screenHeight, mapWidth, mapHeight, tileSize,
  } = options;
  const positive = (value: number) => Number.isFinite(value) && value > 0;
  if (
    !positive(screenWidth) || !positive(screenHeight)
    || !positive(mapWidth) || !positive(mapHeight) || !positive(tileSize)
    || !positive(wideFactor)
  ) {
    return floor;
  }
  const wide = Math.min(
    screenWidth / (wideFactor * mapWidth * tileSize),
    screenHeight / (wideFactor * mapHeight * tileSize),
  );
  if (!Number.isFinite(wide)) return floor;
  return Math.max(absoluteMin, Math.min(floor, wide));
}

/** Alias kept for call sites that think in terms of "the map's minimum zoom". */
export const minZoomForMap = boardMinZoom;
