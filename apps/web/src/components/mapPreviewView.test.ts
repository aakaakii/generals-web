import { describe, expect, it } from 'vitest';
import {
  FIT_PREVIEW_VIEW,
  clampPreviewPan,
  fitPreviewMap,
  previewZoomByStep,
  previewZoomByWheel,
  previewZoomPercent,
  zoomPreviewAtPoint,
} from './mapPreviewView.js';

describe('map preview zoom geometry', () => {
  it('fits the whole map inside the viewport and keeps aspect ratio', () => {
    expect(fitPreviewMap(880, 550, 16, 10)).toEqual({ width: 880, height: 550, cell: 55 });
    expect(fitPreviewMap(880, 550, 128, 128).width).toBe(550);
  });

  it('clamps zoom steps and wheel input to the supported range', () => {
    expect(previewZoomByStep(1, -1)).toBe(1);
    expect(previewZoomByStep(1, 1)).toBeCloseTo(1.25);
    expect(previewZoomByStep(8, 1)).toBe(8);
    expect(previewZoomByWheel(1, 100000)).toBe(1);
    expect(previewZoomByWheel(1, -100000)).toBe(2);
    expect(previewZoomByWheel(previewZoomByWheel(1, -100000), -100000)).toBe(4);
    expect(previewZoomByWheel(2, 0)).toBe(2);
    expect(previewZoomPercent(1.25)).toBe(125);
  });

  it('clamps pan so the map never drifts completely out of view', () => {
    // 2x map of 880x550 inside 880x550 viewport: 880px horizontal slack, 550px vertical.
    expect(clampPreviewPan(9999, -9999, 880, 550, 880, 550, 2)).toEqual({
      panX: 440,
      panY: -275,
    });
    expect(clampPreviewPan(123, 45, 880, 550, 880, 500, 1)).toEqual({ panX: 0, panY: 0 });
  });

  it('keeps the pointer-anchored map point fixed while zooming in', () => {
    const next = zoomPreviewAtPoint(FIT_PREVIEW_VIEW, 2, 800, 600, 800, 600, 600, 150);
    // point is 75% / 25% across the map; after zoom those map coordinates remain under the pointer
    const offsetX = (800 - 800 * 2) / 2 + next.panX;
    const offsetY = (600 - 600 * 2) / 2 + next.panY;
    expect((600 - offsetX) / 2).toBeCloseTo(600);
    expect((150 - offsetY) / 2).toBeCloseTo(150);
    expect(next.zoom).toBe(2);
  });

  it('returns to the centered fit when zooming back to 1', () => {
    const zoomed = { zoom: 2, panX: 300, panY: -120 };
    expect(zoomPreviewAtPoint(zoomed, 1, 800, 600, 800, 600, 800, 0)).toEqual({
      zoom: 1,
      panX: 0,
      panY: 0,
    });
  });
});
