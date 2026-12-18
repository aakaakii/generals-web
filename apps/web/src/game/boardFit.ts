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
