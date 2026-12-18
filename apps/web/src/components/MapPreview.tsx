import { useEffect, useMemo, useRef, useState } from 'react';
import { decodeCityArmies, decodeTileGrid, type MapDetail } from '@generals/protocol';
import { EditorTile, type MapDraft } from '../editor/mapEditor.js';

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
}

export interface DecodedMapPreview {
  width: number;
  height: number;
  tiles: Uint8Array;
  armies?: Int32Array;
  stats: MapPreviewStats;
}

export type MapPreviewProjection = 'public' | 'library';

interface MapPreviewProps {
  detail?: MapDetail | null;
  draft?: MapDraft | null;
  projection?: MapPreviewProjection;
  showArmyLabels?: boolean;
  className?: string;
  emptyLabel?: string;
  ariaLabel?: string;
}

const COLORS = {
  backdrop: '#dfe4e7',
  empty: '#efede6',
  mountain: '#98a2af',
  city: '#e4a15c',
  base: '#f1cf69',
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
  };
  const cityLabels = new Map<string, number>();
  const neutralLabels = new Map<string, number>();

  for (let i = 0; i < tiles.length; i += 1) {
    const tile = tiles[i]!;
    if (tile === EditorTile.Mountain) stats.mountain += 1;
    else if (tile === EditorTile.City) {
      stats.city += 1;
      const label = cityArmyLabel(tile, armies?.[i]);
      if (label) cityLabels.set(label, (cityLabels.get(label) ?? 0) + 1);
    } else if (tile === EditorTile.Base) stats.base += 1;
    else if (tile === EditorTile.Ocean) stats.ocean += 1;
    else if (tile === EditorTile.Neutral) {
      stats.neutral += 1;
      const label = cityArmyLabel(tile, armies?.[i] ?? 0);
      if (label) neutralLabels.set(label, (neutralLabels.get(label) ?? 0) + 1);
    } else stats.empty += 1;
  }

  stats.cityArmies = [...cityLabels.entries()].map(([label, count]) => ({ label, count }));
  stats.neutralArmies = [...neutralLabels.entries()].map(([label, count]) => ({ label, count }));
  return stats;
}

export function decodeMapPreview(
  detail: Pick<MapDetail, 'width' | 'height' | 'tiles' | 'cityArmies'>,
): DecodedMapPreview | null {
  const { width, height } = detail;
  if (!Number.isInteger(width) || !Number.isInteger(height) || width <= 0 || height <= 0) return null;
  const cells = width * height;
  if (cells > 128 * 128) return null;
  try {
    const tiles = Uint8Array.from(decodeTileGrid(detail.tiles, cells));
    const armies = decodeCityArmies(detail.cityArmies, cells);
    return { width, height, tiles, armies, stats: summarize(tiles, armies) };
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
  if (draft.tiles.length !== cells || draft.cityArmies.length !== cells) return null;
  const tiles = Uint8Array.from(draft.tiles);
  const armies = Int32Array.from(draft.cityArmies);
  return { width: draft.width, height: draft.height, tiles, armies, stats: summarize(tiles, armies) };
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
  const cx = x * cell + cell / 2;
  const top = y * cell + cell * 0.18;
  const bottom = y * cell + cell * 0.72;
  ctx.strokeStyle = 'rgba(89, 61, 6, 0.92)';
  ctx.lineWidth = Math.max(1, cell * 0.09);
  ctx.lineJoin = 'round';
  ctx.beginPath();
  ctx.moveTo(cx - cell * 0.26, bottom);
  ctx.lineTo(cx - cell * 0.32, top + cell * 0.16);
  ctx.lineTo(cx - cell * 0.1, top + cell * 0.3);
  ctx.lineTo(cx, top);
  ctx.lineTo(cx + cell * 0.1, top + cell * 0.3);
  ctx.lineTo(cx + cell * 0.32, top + cell * 0.16);
  ctx.lineTo(cx + cell * 0.26, bottom);
  ctx.closePath();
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

  const { width, height, tiles, armies } = decoded;
  const cell = Math.min(cssWidth / width, cssHeight / height);
  const mapWidth = cell * width;
  const mapHeight = cell * height;
  const offsetX = (cssWidth - mapWidth) / 2;
  const offsetY = (cssHeight - mapHeight) / 2;

  ctx.save();
  ctx.translate(offsetX, offsetY);
  ctx.fillStyle = COLORS.empty;
  ctx.fillRect(0, 0, mapWidth, mapHeight);

  const revealBases = projection === 'library';
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      const index = y * width + x;
      const rawTile = tiles[index] ?? EditorTile.Empty;
      const tile = !revealBases && rawTile === EditorTile.Base ? EditorTile.Empty : rawTile;
      if (tile !== EditorTile.Empty) {
        const color =
          tile === EditorTile.Mountain
            ? COLORS.mountain
            : tile === EditorTile.City
              ? COLORS.city
              : tile === EditorTile.Base
                ? COLORS.base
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

export function MapPreview({
  detail,
  draft,
  projection = 'public',
  showArmyLabels = false,
  className = '',
  emptyLabel = '地图预览加载中…',
  ariaLabel,
}: MapPreviewProps) {
  const wrapperRef = useRef<HTMLDivElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const [size, setSize] = useState({ width: 0, height: 0 });

  const decoded = useMemo(() => {
    if (detail) return decodeMapPreview(detail);
    if (draft) return decodeDraftPreview(draft);
    return null;
  }, [detail, draft]);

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
    const canvas = canvasRef.current;
    if (!canvas || !decoded) return;
    drawPreview(canvas, decoded, projection, showArmyLabels);
  }, [decoded, projection, showArmyLabels, size.width, size.height]);

  const summaryLabel = useMemo(() => {
    if (ariaLabel) return ariaLabel;
    if (!decoded) return emptyLabel;
    const { width, height, stats } = decoded;
    const parts = [`${width}×${height}`, `山 ${stats.mountain}`, `城 ${stats.city}`];
    if (projection === 'library') parts.push(`王城候选 ${stats.base}`);
    parts.push(`海洋 ${stats.ocean}`, `中立 ${stats.neutral}`);
    return `地图预览：${parts.join('，')}`;
  }, [ariaLabel, decoded, emptyLabel, projection]);

  return (
    <div
      ref={wrapperRef}
      className={`map-preview ${className}`.trim()}
      role="img"
      aria-label={summaryLabel}
    >
      {decoded ? (
        <canvas ref={canvasRef} className="map-preview-canvas" aria-hidden="true" />
      ) : (
        <div className="map-preview-empty">{emptyLabel}</div>
      )}
    </div>
  );
}