import {
  useEffect,
  useMemo,
  useRef,
  useState,
  type PointerEvent as ReactPointerEvent,
} from 'react';
import { BASE_COLOR_COUNT } from '@generals/game-core';
import { decodeCityArmies, decodeTileGrid, type MapDetail } from '@generals/protocol';
import { EditorTile, type MapDraft } from '../editor/mapEditor.js';
import { baseColorHex } from '../editor/baseColors.js';
import {
  FIT_PREVIEW_VIEW,
  MAP_PREVIEW_ZOOM,
  clampPreviewPan,
  fitPreviewMap,
  previewZoomByStep,
  previewZoomByWheel,
  previewZoomPercent,
  zoomPreviewAtPoint,
  type PreviewViewState,
} from './mapPreviewView.js';

export interface MapPreviewArmySummary {
  label: string;
  count: number;
}

export interface MapPreviewStats {
  empty: number;
  mountain: number;
  city: number;
  base: number;
  ocean: number;
  neutral: number;
  cityArmies: MapPreviewArmySummary[];
  neutralArmies: MapPreviewArmySummary[];
  /** Number of Base candidates left ungrouped (legacy yellow). */
  baseUncolored: number;
  /** Present colored Base groups, sorted by color id. */
  baseGroups: Array<{ color: number; count: number }>;
}

export interface DecodedMapPreview {
  width: number;
  height: number;
  tiles: Uint8Array;
  armies?: Int32Array;
  baseColors: Uint8Array;
  stats: MapPreviewStats;
}

export type MapPreviewProjection = 'public' | 'library';

/**
 * Public previews must not reveal candidate Base positions or their group
 * colors. Library/editor previews keep the real tile. Kept as a pure helper
 * so the projection contract is testable without a canvas.
 */
export function projectPreviewTile(
  projection: MapPreviewProjection,
  tile: number,
): number {
  return projection === 'public' && tile === EditorTile.Base ? EditorTile.Empty : tile;
}

interface MapPreviewProps {
  detail?: MapDetail | null;
  draft?: MapDraft | null;
  projection?: MapPreviewProjection;
  showArmyLabels?: boolean;
  zoomable?: boolean;
  className?: string;
  emptyLabel?: string;
  ariaLabel?: string;
}

const COLORS = {
  backdrop: '#dfe4e7',
  empty: '#efede6',
  mountain: '#98a2af',
  city: '#e4a15c',
  ocean: '#7eacc8',
  neutral: '#8588b8',
  unknown: '#cfd3d9',
  ink: '#1b2028',
  white: 'rgba(255, 255, 255, 0.9)',
};

export function cityArmyLabel(tile: number, raw: number | undefined): string | null {
  if (tile === EditorTile.City) {
    return raw === undefined || raw === 0 ? '20–39' : `${raw}`;
  }
  if (tile === EditorTile.Neutral) {
    return `${raw ?? 0}`;
  }
  return null;
}

function summarize(
  tiles: Uint8Array,
  armies: Int32Array | undefined,
  baseColors: Uint8Array,
): MapPreviewStats {
  const stats: MapPreviewStats = {
    empty: 0,
    mountain: 0,
    city: 0,
    base: 0,
    ocean: 0,
    neutral: 0,
    cityArmies: [],
    neutralArmies: [],
    baseUncolored: 0,
    baseGroups: [],
  };
  const cityLabels = new Map<string, number>();
  const baseColorCounts = new Map<number, number>();
  const neutralLabels = new Map<string, number>();

  for (let i = 0; i < tiles.length; i += 1) {
    const tile = tiles[i]!;
    if (tile === EditorTile.Mountain) stats.mountain += 1;
    else if (tile === EditorTile.City) {
      stats.city += 1;
      const label = cityArmyLabel(tile, armies?.[i]);
      if (label) cityLabels.set(label, (cityLabels.get(label) ?? 0) + 1);
    } else if (tile === EditorTile.Base) {
      stats.base += 1;
      const color = baseColors[i] ?? 0;
      if (color === 0) stats.baseUncolored += 1;
      else baseColorCounts.set(color, (baseColorCounts.get(color) ?? 0) + 1);
    }
    else if (tile === EditorTile.Ocean) stats.ocean += 1;
    else if (tile === EditorTile.Neutral) {
      stats.neutral += 1;
      const label = cityArmyLabel(tile, armies?.[i] ?? 0);
      if (label) neutralLabels.set(label, (neutralLabels.get(label) ?? 0) + 1);
    } else stats.empty += 1;
  }

  stats.cityArmies = [...cityLabels.entries()].map(([label, count]) => ({ label, count }));
  stats.neutralArmies = [...neutralLabels.entries()].map(([label, count]) => ({ label, count }));
  stats.baseGroups = [...baseColorCounts.entries()]
    .sort((a, b) => a[0] - b[0])
    .map(([color, count]) => ({ color, count }));
  return stats;
}

export function decodeMapPreview(
  detail: Pick<MapDetail, 'width' | 'height' | 'tiles' | 'cityArmies' | 'baseColors'>,
): DecodedMapPreview | null {
  const { width, height } = detail;
  if (!Number.isInteger(width) || !Number.isInteger(height) || width <= 0 || height <= 0) return null;
  const cells = width * height;
  if (cells > 128 * 128) return null;
  try {
    const tiles = Uint8Array.from(decodeTileGrid(detail.tiles, cells));
    const armies = decodeCityArmies(detail.cityArmies, cells);
    const baseColors =
      detail.baseColors === undefined
        ? new Uint8Array(cells)
        : Uint8Array.from(decodeTileGrid(detail.baseColors, cells));
    for (let i = 0; i < cells; i += 1) {
      const color = baseColors[i]!;
      if (color > BASE_COLOR_COUNT) return null;
      if (color !== 0 && tiles[i] !== EditorTile.Base) return null;
    }
    return { width, height, tiles, armies, baseColors, stats: summarize(tiles, armies, baseColors) };
  } catch {
    return null;
  }
}

export function decodeDraftPreview(draft: MapDraft): DecodedMapPreview | null {
  if (
    !Number.isInteger(draft.width) ||
    !Number.isInteger(draft.height) ||
    draft.width <= 0 ||
    draft.height <= 0
  ) {
    return null;
  }
  const cells = draft.width * draft.height;
  if (
    draft.tiles.length !== cells ||
    draft.cityArmies.length !== cells ||
    draft.baseColors.length !== cells
  ) {
    return null;
  }
  const tiles = Uint8Array.from(draft.tiles);
  const armies = Int32Array.from(draft.cityArmies);
  const baseColors = Uint8Array.from(draft.baseColors);
  for (let i = 0; i < cells; i += 1) {
    const color = baseColors[i]!;
    if (color > BASE_COLOR_COUNT) return null;
    if (color !== 0 && tiles[i] !== EditorTile.Base) return null;
  }
  return {
    width: draft.width,
    height: draft.height,
    tiles,
    armies,
    baseColors,
    stats: summarize(tiles, armies, baseColors),
  };
}

function fillCell(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  cell: number,
  color: string,
): void {
  const left = x * cell;
  const top = y * cell;
  ctx.fillStyle = color;
  ctx.fillRect(left, top, Math.max(0.8, cell + 0.35), Math.max(0.8, cell + 0.35));
}

function drawMountain(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  cell: number,
): void {
  if (cell < 6) return;
  const cx = x * cell + cell / 2;
  ctx.fillStyle = 'rgba(45, 54, 67, 0.8)';
  ctx.beginPath();
  ctx.moveTo(cx, y * cell + cell * 0.22);
  ctx.lineTo(x * cell + cell * 0.82, y * cell + cell * 0.78);
  ctx.lineTo(x * cell + cell * 0.18, y * cell + cell * 0.78);
  ctx.closePath();
  ctx.fill();
}

function drawCity(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  cell: number,
): void {
  if (cell < 6) return;
  const left = x * cell + cell * 0.27;
  const top = y * cell + cell * 0.2;
  const width = cell * 0.46;
  const height = cell * 0.42;
  ctx.fillStyle = 'rgba(83, 48, 10, 0.88)';
  ctx.fillRect(left, top + height * 0.3, width, height * 0.7);
  ctx.fillRect(left + width * 0.12, top, width * 0.22, height * 0.4);
  ctx.fillRect(left + width * 0.66, top, width * 0.22, height * 0.4);
}

function drawBase(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  cell: number,
): void {
  if (cell < 6) return;
  if (cell >= 8) {
    // Fixed neutral "stamp" frame shared by every candidate color: candidates
    // are map annotations, not player/tower ownership. The dark hairline plus
    // ivory keyline stays readable on all nine muted fills without any glow.
    const inset = Math.max(1, cell * 0.08);
    const frameLeft = x * cell + inset;
    const frameTop = y * cell + inset;
    const frameSize = cell - inset * 2;
    ctx.save();
    ctx.strokeStyle = 'rgba(24, 21, 16, 0.55)';
    ctx.lineWidth = Math.max(1.2, cell * 0.09);
    ctx.strokeRect(frameLeft, frameTop, frameSize, frameSize);
    ctx.strokeStyle = 'rgba(255, 246, 224, 0.86)';
    ctx.lineWidth = Math.max(0.8, cell * 0.045);
    ctx.strokeRect(frameLeft, frameTop, frameSize, frameSize);
    ctx.restore();
  }
  const cx = x * cell + cell / 2;
  const top = y * cell + cell * 0.18;
  const bottom = y * cell + cell * 0.72;
  const trace = () => {
    ctx.beginPath();
    ctx.moveTo(cx - cell * 0.26, bottom);
    ctx.lineTo(cx - cell * 0.32, top + cell * 0.16);
    ctx.lineTo(cx - cell * 0.1, top + cell * 0.3);
    ctx.lineTo(cx, top);
    ctx.lineTo(cx + cell * 0.1, top + cell * 0.3);
    ctx.lineTo(cx + cell * 0.32, top + cell * 0.16);
    ctx.lineTo(cx + cell * 0.26, bottom);
    ctx.closePath();
  };
  ctx.lineJoin = 'round';
  // Solid ivory crown with a dark keyline: all nine candidate fills are dark
  // mineral tones, so a thin dark outline alone would disappear at small cell
  // sizes. The filled silhouette stays legible without any glow.
  trace();
  ctx.fillStyle = 'rgba(255, 246, 224, 0.97)';
  ctx.fill();
  ctx.strokeStyle = 'rgba(24, 21, 16, 0.92)';
  ctx.lineWidth = Math.max(1, cell * 0.075);
  ctx.stroke();
}
function drawOcean(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  cell: number,
): void {
  if (cell < 8) return;
  ctx.strokeStyle = 'rgba(241, 250, 255, 0.8)';
  ctx.lineWidth = Math.max(0.8, cell * 0.06);
  const yy = y * cell + cell * 0.55;
  ctx.beginPath();
  ctx.moveTo(x * cell + cell * 0.18, yy);
  ctx.quadraticCurveTo(x * cell + cell * 0.34, yy - cell * 0.12, x * cell + cell * 0.5, yy);
  ctx.quadraticCurveTo(x * cell + cell * 0.66, yy + cell * 0.12, x * cell + cell * 0.82, yy);
  ctx.stroke();
}

function drawNeutral(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  cell: number,
): void {
  if (cell < 6) return;
  const poleX = x * cell + cell * 0.38;
  const top = y * cell + cell * 0.22;
  const bottom = y * cell + cell * 0.62;
  ctx.strokeStyle = 'rgba(29, 33, 55, 0.9)';
  ctx.lineWidth = Math.max(0.8, cell * 0.07);
  ctx.beginPath();
  ctx.moveTo(poleX, top);
  ctx.lineTo(poleX, bottom);
  ctx.stroke();
  ctx.fillStyle = 'rgba(247, 246, 255, 0.95)';
  ctx.beginPath();
  ctx.moveTo(poleX, top);
  ctx.lineTo(poleX + cell * 0.3, top + cell * 0.1);
  ctx.lineTo(poleX, top + cell * 0.2);
  ctx.closePath();
  ctx.fill();
}

function drawArmyText(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  cell: number,
  label: string,
): void {
  if (cell < 12) return;
  let fontSize = Math.min(11, Math.max(6.5, cell * 0.34));
  ctx.font = `700 ${fontSize.toFixed(1)}px "Segoe UI", "Microsoft YaHei", system-ui, sans-serif`;
  const measured = ctx.measureText(label).width;
  if (measured > cell * 1.08) {
    fontSize *= (cell * 1.08) / measured;
    if (fontSize < 5.8) return;
    ctx.font = `700 ${fontSize.toFixed(1)}px "Segoe UI", "Microsoft YaHei", system-ui, sans-serif`;
  }
  const cx = x * cell + cell / 2;
  const cy = y * cell + cell * 0.83;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.lineJoin = 'round';
  ctx.strokeStyle = COLORS.white;
  ctx.lineWidth = Math.max(1.4, fontSize * 0.24);
  ctx.strokeText(label, cx, cy);
  ctx.fillStyle = COLORS.ink;
  ctx.fillText(label, cx, cy);
}

function drawPreview(
  canvas: HTMLCanvasElement,
  decoded: DecodedMapPreview,
  projection: MapPreviewProjection,
  showArmyLabels: boolean,
  view: PreviewViewState,
): void {
  const cssWidth = Math.max(1, canvas.clientWidth);
  const cssHeight = Math.max(1, canvas.clientHeight);
  const dpr = Math.min(2, typeof window === 'undefined' ? 1 : window.devicePixelRatio || 1);
  const backingWidth = Math.max(1, Math.round(cssWidth * dpr));
  const backingHeight = Math.max(1, Math.round(cssHeight * dpr));
  if (canvas.width !== backingWidth) canvas.width = backingWidth;
  if (canvas.height !== backingHeight) canvas.height = backingHeight;

  const ctx = canvas.getContext('2d');
  if (!ctx) return;
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  ctx.imageSmoothingEnabled = false;
  ctx.clearRect(0, 0, cssWidth, cssHeight);
  ctx.fillStyle = COLORS.backdrop;
  ctx.fillRect(0, 0, cssWidth, cssHeight);

  const { width, height, tiles, armies, baseColors } = decoded;
  const fit = fitPreviewMap(cssWidth, cssHeight, width, height);
  const cell = fit.cell * view.zoom;
  const mapWidth = cell * width;
  const mapHeight = cell * height;
  const offsetX = (cssWidth - mapWidth) / 2 + view.panX;
  const offsetY = (cssHeight - mapHeight) / 2 + view.panY;

  ctx.save();
  ctx.beginPath();
  ctx.rect(0, 0, cssWidth, cssHeight);
  ctx.clip();
  ctx.translate(offsetX, offsetY);
  ctx.fillStyle = COLORS.empty;
  ctx.fillRect(0, 0, mapWidth, mapHeight);

  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      const index = y * width + x;
      const rawTile = tiles[index] ?? EditorTile.Empty;
      const tile = projectPreviewTile(projection, rawTile);
      if (tile !== EditorTile.Empty) {
        const color =
          tile === EditorTile.Mountain
            ? COLORS.mountain
            : tile === EditorTile.City
              ? COLORS.city
              : tile === EditorTile.Base
                ? baseColorHex(baseColors[index] ?? 0)
                : tile === EditorTile.Ocean
                  ? COLORS.ocean
                  : tile === EditorTile.Neutral
                    ? COLORS.neutral
                    : COLORS.unknown;
        fillCell(ctx, x, y, cell, color);
      }

      if (tile === EditorTile.Mountain) drawMountain(ctx, x, y, cell);
      else if (tile === EditorTile.City) drawCity(ctx, x, y, cell);
      else if (tile === EditorTile.Base) drawBase(ctx, x, y, cell);
      else if (tile === EditorTile.Ocean) drawOcean(ctx, x, y, cell);
      else if (tile === EditorTile.Neutral) drawNeutral(ctx, x, y, cell);

      if (showArmyLabels && (tile === EditorTile.City || tile === EditorTile.Neutral)) {
        const rawArmy = armies?.[index] ?? (tile === EditorTile.Neutral ? 0 : undefined);
        const label = cityArmyLabel(tile, rawArmy);
        if (label) drawArmyText(ctx, x, y, cell, label);
      }
    }
  }

  if (cell >= 8) {
    ctx.strokeStyle = 'rgba(21, 23, 28, 0.14)';
    ctx.lineWidth = 1;
    ctx.beginPath();
    for (let x = 0; x <= width; x += 1) {
      const px = Math.min(mapWidth - 0.5, x * cell + 0.5);
      ctx.moveTo(px, 0);
      ctx.lineTo(px, mapHeight);
    }
    for (let y = 0; y <= height; y += 1) {
      const py = Math.min(mapHeight - 0.5, y * cell + 0.5);
      ctx.moveTo(0, py);
      ctx.lineTo(mapWidth, py);
    }
    ctx.stroke();
  }

  ctx.strokeStyle = 'rgba(21, 23, 28, 0.34)';
  ctx.lineWidth = 1;
  ctx.strokeRect(0.5, 0.5, Math.max(1, mapWidth - 1), Math.max(1, mapHeight - 1));
  ctx.restore();
}

interface PanState {
  pointerId: number;
  startX: number;
  startY: number;
  panX: number;
  panY: number;
  zoom: number;
}

export function MapPreview({
  detail,
  draft,
  projection = 'public',
  showArmyLabels = false,
  zoomable = false,
  className = '',
  emptyLabel = '地图预览加载中…',
  ariaLabel,
}: MapPreviewProps) {
  const wrapperRef = useRef<HTMLDivElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const panRef = useRef<PanState | null>(null);
  const [size, setSize] = useState({ width: 0, height: 0 });
  const [view, setView] = useState<PreviewViewState>(FIT_PREVIEW_VIEW);
  const viewRef = useRef(view);
  viewRef.current = view;
  const [panning, setPanning] = useState(false);

  const decoded = useMemo(() => {
    if (detail) return decodeMapPreview(detail);
    if (draft) return decodeDraftPreview(draft);
    return null;
  }, [detail, draft]);

  // A different map (or a live editor draft) always starts at the fitted view.
  useEffect(() => {
    panRef.current = null;
    setPanning(false);
    setView(FIT_PREVIEW_VIEW);
  }, [detail?.id, detail?.tiles, detail?.cityArmies, detail?.baseColors, draft]);

  useEffect(() => {
    const element = wrapperRef.current;
    if (!element) return;
    const update = () => {
      const rect = element.getBoundingClientRect();
      setSize((previous) => {
        const width = Math.round(rect.width);
        const height = Math.round(rect.height);
        if (previous.width === width && previous.height === height) return previous;
        return { width, height };
      });
    };
    update();
    if (typeof ResizeObserver === 'undefined') return;
    const observer = new ResizeObserver(update);
    observer.observe(element);
    return () => observer.disconnect();
  }, []);

  useEffect(() => {
    if (!decoded || size.width <= 0 || size.height <= 0) return;
    const fit = fitPreviewMap(size.width, size.height, decoded.width, decoded.height);
    setView((previous) => {
      if (previous.zoom <= 1) {
        return previous.panX === 0 && previous.panY === 0 ? previous : FIT_PREVIEW_VIEW;
      }
      const clamped = clampPreviewPan(
        previous.panX,
        previous.panY,
        size.width,
        size.height,
        fit.width,
        fit.height,
        previous.zoom,
      );
      return clamped.panX === previous.panX && clamped.panY === previous.panY
        ? previous
        : { ...previous, ...clamped };
    });
  }, [decoded, size.width, size.height]);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas || !decoded) return;
    drawPreview(canvas, decoded, projection, showArmyLabels, view);
  }, [decoded, projection, showArmyLabels, size.width, size.height, view]);

  useEffect(() => {
    if (!zoomable || !decoded) return;
    const element = wrapperRef.current;
    if (!element) return;
    const handleWheel = (event: WheelEvent) => {
      const rect = element.getBoundingClientRect();
      if (rect.width <= 0 || rect.height <= 0) return;
      const perUnit = event.deltaMode === 1 ? 16 : event.deltaMode === 2 ? rect.height : 1;
      const delta = event.deltaY * perUnit;
      if (!Number.isFinite(delta) || delta === 0) return;
      const current = viewRef.current;
      const nextZoom = previewZoomByWheel(current.zoom, delta);
      // At 100% a downward wheel should scroll the page, not be swallowed.
      if (nextZoom === current.zoom) return;
      event.preventDefault();
      const fit = fitPreviewMap(rect.width, rect.height, decoded.width, decoded.height);
      setView(
        zoomPreviewAtPoint(
          current,
          nextZoom,
          rect.width,
          rect.height,
          fit.width,
          fit.height,
          event.clientX - rect.left,
          event.clientY - rect.top,
        ),
      );
    };
    element.addEventListener('wheel', handleWheel, { passive: false });
    return () => element.removeEventListener('wheel', handleWheel);
  }, [zoomable, decoded]);

  const stepZoom = (direction: 1 | -1) => {
    if (!decoded || size.width <= 0 || size.height <= 0) return;
    const fit = fitPreviewMap(size.width, size.height, decoded.width, decoded.height);
    setView((previous) =>
      zoomPreviewAtPoint(
        previous,
        previewZoomByStep(previous.zoom, direction),
        size.width,
        size.height,
        fit.width,
        fit.height,
        size.width / 2,
        size.height / 2,
      ),
    );
  };

  const resetView = () => {
    panRef.current = null;
    setPanning(false);
    setView(FIT_PREVIEW_VIEW);
  };

  const startPan = (event: ReactPointerEvent<HTMLDivElement>) => {
    if (!zoomable || event.button !== 0 || view.zoom <= 1 || !decoded) return;
    event.preventDefault();
    event.stopPropagation();
    panRef.current = {
      pointerId: event.pointerId,
      startX: event.clientX,
      startY: event.clientY,
      panX: view.panX,
      panY: view.panY,
      zoom: view.zoom,
    };
    setPanning(true);
    try {
      event.currentTarget.setPointerCapture(event.pointerId);
    } catch {
      // Synthetic pointer events may not support capture; dragging still works inside the box.
    }
  };

  const movePan = (event: ReactPointerEvent<HTMLDivElement>) => {
    const pan = panRef.current;
    const element = wrapperRef.current;
    if (!pan || pan.pointerId !== event.pointerId || !decoded || !element) return;
    event.preventDefault();
    const rect = element.getBoundingClientRect();
    const fit = fitPreviewMap(rect.width, rect.height, decoded.width, decoded.height);
    const clamped = clampPreviewPan(
      pan.panX + (event.clientX - pan.startX),
      pan.panY + (event.clientY - pan.startY),
      rect.width,
      rect.height,
      fit.width,
      fit.height,
      pan.zoom,
    );
    setView((previous) =>
      previous.panX === clamped.panX && previous.panY === clamped.panY
        ? previous
        : { ...previous, ...clamped },
    );
  };

  const endPan = (event: ReactPointerEvent<HTMLDivElement>) => {
    const pan = panRef.current;
    if (!pan || pan.pointerId !== event.pointerId) return;
    panRef.current = null;
    setPanning(false);
    try {
      event.currentTarget.releasePointerCapture(event.pointerId);
    } catch {
      // Ignore: capture may already be released.
    }
  };

  const summaryLabel = useMemo(() => {
    if (ariaLabel) return ariaLabel;
    if (!decoded) return emptyLabel;
    const { width, height, stats } = decoded;
    const parts = [`${width}×${height}`, `山 ${stats.mountain}`, `城 ${stats.city}`];
    if (projection === 'library') {
      parts.push(`王城候选 ${stats.base}`);
      if (stats.baseGroups.length > 0) parts.push(`候选分组 ${stats.baseGroups.length} 组`);
    }
    parts.push(`海洋 ${stats.ocean}`, `中立 ${stats.neutral}`);
    return `地图预览：${parts.join('，')}`;
  }, [ariaLabel, decoded, emptyLabel, projection]);

  const zoomableClass = zoomable ? ' is-zoomable' : '';
  const zoomedClass = zoomable && view.zoom > 1 ? ' is-zoomed' : '';
  const panningClass = panning ? ' is-panning' : '';

  return (
    <div
      ref={wrapperRef}
      className={`map-preview ${className}${zoomableClass}${zoomedClass}${panningClass}`.trim()}
      role={zoomable ? 'region' : 'img'}
      aria-label={summaryLabel}
      title={zoomable && decoded ? '滚轮缩放 · 放大后按住左键拖动平移 · 双击适应' : undefined}
      onPointerDown={zoomable ? startPan : undefined}
      onPointerMove={zoomable ? movePan : undefined}
      onPointerUp={zoomable ? endPan : undefined}
      onPointerCancel={zoomable ? endPan : undefined}
      onDoubleClick={zoomable ? resetView : undefined}
    >
      {decoded ? (
        <canvas ref={canvasRef} className="map-preview-canvas" aria-hidden="true" />
      ) : (
        <div className="map-preview-empty">{emptyLabel}</div>
      )}
      {zoomable && decoded && (
        <div
          className="map-preview-zoom"
          onPointerDown={(event) => event.stopPropagation()}
          onDoubleClick={(event) => event.stopPropagation()}
        >
          <button
            type="button"
            className="map-preview-zoom-button"
            aria-label="缩小地图预览"
            title="缩小"
            disabled={view.zoom <= MAP_PREVIEW_ZOOM.min}
            onClick={() => stepZoom(-1)}
          >
            −
          </button>
          <span className="map-preview-zoom-value" aria-live="polite">
            {previewZoomPercent(view.zoom)}%
          </span>
          <button
            type="button"
            className="map-preview-zoom-button"
            aria-label="放大地图预览"
            title="放大"
            disabled={view.zoom >= MAP_PREVIEW_ZOOM.max}
            onClick={() => stepZoom(1)}
          >
            +
          </button>
          <button
            type="button"
            className="map-preview-zoom-reset"
            onClick={resetView}
            disabled={view.zoom <= MAP_PREVIEW_ZOOM.min}
          >
            适应
          </button>
        </div>
      )}
    </div>
  );
}
