export interface PreviewViewState {
  /** 1 = fit whole map; >1 = zoomed in. */
  zoom: number;
  /** Pan offsets in CSS pixels relative to the fitted center. */
  panX: number;
  panY: number;
}

export const FIT_PREVIEW_VIEW: PreviewViewState = { zoom: 1, panX: 0, panY: 0 };

export const MAP_PREVIEW_ZOOM = {
  min: 1,
  max: 8,
  step: 1.25,
  wheelRate: 0.0016,
} as const;

export function clampPreviewZoom(value: number): number {
  if (!Number.isFinite(value)) return MAP_PREVIEW_ZOOM.min;
  return Math.min(MAP_PREVIEW_ZOOM.max, Math.max(MAP_PREVIEW_ZOOM.min, value));
}

export function previewZoomByStep(current: number, direction: 1 | -1): number {
  const base = clampPreviewZoom(current);
  return clampPreviewZoom(base * (direction > 0 ? MAP_PREVIEW_ZOOM.step : 1 / MAP_PREVIEW_ZOOM.step));
}

export function previewZoomByWheel(current: number, deltaPixels: number): number {
  const base = clampPreviewZoom(current);
  if (!Number.isFinite(deltaPixels) || deltaPixels === 0) return base;
  const factor = Math.min(2, Math.max(0.5, Math.exp(-deltaPixels * MAP_PREVIEW_ZOOM.wheelRate)));
  return clampPreviewZoom(base * factor);
}

export function fitPreviewMap(
  viewportWidth: number,
  viewportHeight: number,
  mapWidth: number,
  mapHeight: number,
): { width: number; height: number; cell: number } {
  const vw = Math.max(1, viewportWidth);
  const vh = Math.max(1, viewportHeight);
  const mw = Math.max(1, mapWidth);
  const mh = Math.max(1, mapHeight);
  const cell = Math.min(vw / mw, vh / mh);
  return { width: cell * mw, height: cell * mh, cell };
}

export function clampPreviewPan(
  panX: number,
  panY: number,
  viewportWidth: number,
  viewportHeight: number,
  fitWidth: number,
  fitHeight: number,
  zoom: number,
): { panX: number; panY: number } {
  const z = clampPreviewZoom(zoom);
  const maxPanX = Math.max(0, (fitWidth * z - Math.max(1, viewportWidth)) / 2);
  const maxPanY = Math.max(0, (fitHeight * z - Math.max(1, viewportHeight)) / 2);
  const x = Number.isFinite(panX) ? Math.min(maxPanX, Math.max(-maxPanX, panX)) : 0;
  const y = Number.isFinite(panY) ? Math.min(maxPanY, Math.max(-maxPanY, panY)) : 0;
  return { panX: x === 0 ? 0 : x, panY: y === 0 ? 0 : y };
}

/**
 * Zoom while keeping the map point beneath (pointX, pointY) stationary.
 * Inputs are CSS pixels relative to the preview's content box.
 */
export function zoomPreviewAtPoint(
  state: PreviewViewState,
  nextZoom: number,
  viewportWidth: number,
  viewportHeight: number,
  fitWidth: number,
  fitHeight: number,
  pointX: number,
  pointY: number,
): PreviewViewState {
  const zoom = clampPreviewZoom(nextZoom);
  const oldZoom = clampPreviewZoom(state.zoom);
  const vw = Math.max(1, viewportWidth);
  const vh = Math.max(1, viewportHeight);
  const oldOffsetX = (vw - fitWidth * oldZoom) / 2 + state.panX;
  const oldOffsetY = (vh - fitHeight * oldZoom) / 2 + state.panY;
  // Map coordinates in fit-size pixels (zoom = 1).
  const anchorX = (pointX - oldOffsetX) / oldZoom;
  const anchorY = (pointY - oldOffsetY) / oldZoom;
  const rawPanX = pointX - anchorX * zoom - (vw - fitWidth * zoom) / 2;
  const rawPanY = pointY - anchorY * zoom - (vh - fitHeight * zoom) / 2;
  const clamped = clampPreviewPan(rawPanX, rawPanY, vw, vh, fitWidth, fitHeight, zoom);
  return { zoom, ...clamped };
}

export function previewZoomPercent(zoom: number): number {
  return Math.round(clampPreviewZoom(zoom) * 100);
}
