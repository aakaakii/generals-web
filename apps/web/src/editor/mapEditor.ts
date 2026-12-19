import { BASE_COLOR_COUNT } from '@generals/game-core';
import {
  decodeCityArmies,
  decodeTileGrid,
  encodeCityArmies,
  encodeTileGrid,
} from '@generals/protocol';

/**
 * Editor tile codes, kept in lockstep with game-core `TileType`:
 * Empty 1, Mountain 2, Base 3, City 4, Ocean 5, Neutral 6.
 */
export const EditorTile = {
  Empty: 1,
  Mountain: 2,
  Base: 3,
  City: 4,
  Ocean: 5,
  /** Ordinary land with a fixed neutral garrison (not a city, never grows, no income). */
  Neutral: 6,
} as const;

export type EditorTileCode = (typeof EditorTile)[keyof typeof EditorTile];

export const MAP_LIMITS = {
  minDim: 4,
  maxDim: 128,
  maxCells: 128 * 128,
  maxName: 32,
  minStandable: 2,
  /** City and neutral starting armies are signed: -9999..9999. */
  minArmy: -9999,
  maxArmy: 9999,
  defaultCityArmy: 45,
  defaultNeutralArmy: 10,
  defaultWidth: 32,
  defaultHeight: 24,
} as const;

/**
 * Canvas zoom is relative to the fit-to-stage size (1 = 100% = the default
 * fit). It deliberately goes well past the 72 px fit cap: a 12×9 map fits at
 * 72 px cells and can still be zoomed in towards 8×; 128×128 maps fit at 8 px
 * cells and zoom to 64 px cells per tile. The backing store is capped
 * separately by `canvasBackingScale`.
 */
export const EDITOR_ZOOM = {
  min: 0.25,
  max: 8,
  step: 1.25,
  /** exp(-deltaY * wheelRate); one 100 px wheel notch ≈ 0.852×. */
  wheelRate: 0.0016,
} as const;

export function clampZoom(value: number): number {
  if (!Number.isFinite(value)) return 1;
  return Math.min(EDITOR_ZOOM.max, Math.max(EDITOR_ZOOM.min, value));
}

/** Wheel zoom: scroll up (negative deltaY) zooms in; one event is bounded to 0.5×–2×. */
export function zoomAfterWheel(current: number, deltaPixels: number): number {
  const base = clampZoom(current);
  if (!Number.isFinite(deltaPixels) || deltaPixels === 0) return base;
  const factor = Math.min(2, Math.max(0.5, Math.exp(-deltaPixels * EDITOR_ZOOM.wheelRate)));
  return clampZoom(base * factor);
}

export function zoomAfterStep(current: number, direction: 1 | -1): number {
  const base = clampZoom(current);
  return clampZoom(base * (direction > 0 ? EDITOR_ZOOM.step : 1 / EDITOR_ZOOM.step));
}

/**
 * Backing-store cap: normal maps stay at the display DPR (≤2), but very large
 * zoomed canvases are rendered at a lower device-pixel scale so the bitmap
 * never exceeds 4096 px a side or 12 megapixels (~48 MB RGBA).
 */
export const EDITOR_CANVAS_LIMITS = {
  maxDpr: 2,
  maxBackingSide: 4096,
  maxBackingPixels: 12_000_000,
} as const;

export function canvasBackingScale(
  cssWidth: number,
  cssHeight: number,
  devicePixelRatio: number = 1,
): number {
  const width = Math.max(1, cssWidth);
  const height = Math.max(1, cssHeight);
  const dpr = Number.isFinite(devicePixelRatio) ? Math.max(1, devicePixelRatio) : 1;
  const bySide = EDITOR_CANVAS_LIMITS.maxBackingSide / Math.max(width, height);
  const byArea = Math.sqrt(EDITOR_CANVAS_LIMITS.maxBackingPixels / (width * height));
  return Math.max(0.02, Math.min(EDITOR_CANVAS_LIMITS.maxDpr, dpr, bySide, byArea));
}

/**
 * Desktop workbench canvas sizing: small maps grow to fill the central stage
 * in both directions (up to 72 px cells), while dense maps keep an 8 px floor
 * and scroll. `stageChrome` reserves the stage's 12 px padding on each side,
 * the 10 px world-frame overhang on each side and a little breathing room.
 */
export const EDITOR_CELL_LIMITS = {
  min: 8,
  max: 72,
  stageChrome: 48,
} as const;

export function editorCellSize(
  stageWidth: number,
  stageHeight: number,
  draftWidth: number,
  draftHeight: number,
): number {
  const columns = Math.max(1, draftWidth);
  const rows = Math.max(1, draftHeight);
  const fitByWidth = Math.floor(Math.max(240, stageWidth - EDITOR_CELL_LIMITS.stageChrome) / columns);
  const fitByHeight = Math.floor(Math.max(240, stageHeight - EDITOR_CELL_LIMITS.stageChrome) / rows);
  return Math.max(EDITOR_CELL_LIMITS.min, Math.min(EDITOR_CELL_LIMITS.max, fitByWidth, fitByHeight));
}

export type EditorBrush = 'empty' | 'mountain' | 'city' | 'base' | 'ocean' | 'neutral';

export interface BrushInfo {
  id: EditorBrush;
  /** Digit key `1`–`6` that selects this brush outside text fields. */
  key: '1' | '2' | '3' | '4' | '5' | '6';
  label: string;
  hint: string;
  tile: EditorTileCode;
}

/** Palette order is also the digit-key order: 1 empty … 6 neutral garrison. */
export const EDITOR_BRUSHES: readonly BrushInfo[] = [
  { id: 'empty', key: '1', label: '空地', hint: '可通行、可占领；也用于擦除。', tile: EditorTile.Empty },
  { id: 'mountain', key: '2', label: '山', hint: '不可通行、不可占领。', tile: EditorTile.Mountain },
  {
    id: 'city',
    key: '3',
    label: '城',
    hint: '中立城，开局按下方“初始兵力”驻守（可为负）；可被攻占。',
    tile: EditorTile.City,
  },
  {
    id: 'base',
    key: '4',
    label: '王城',
    hint: '候选王城按人数随机选取；染色的同色候选最多同时选中 1 个，多余候选变空地，不足时从空地随机补位。',
    tile: EditorTile.Base,
  },
  {
    id: 'ocean',
    key: '5',
    label: '海洋',
    hint: '自定义水域：兵力可通行，但每回合损失 1 兵力；减到 0 后变为未被占领的土地。',
    tile: EditorTile.Ocean,
  },
  {
    id: 'neutral',
    key: '6',
    label: '中立兵力',
    hint: '普通土地上的固定中立守军：不自然增长、不产兵或收入、无泛光；被攻占后变为普通空地。',
    tile: EditorTile.Neutral,
  },
];

/** Maps a digit key (`1`–`6`) to its brush; anything else is null. */
export function brushForKey(key: string): EditorBrush | null {
  return EDITOR_BRUSHES.find((entry) => entry.key === key)?.id ?? null;
}

export interface MapDraft {
  width: number;
  height: number;
  /** Terrain per cell, row-major. */
  tiles: Uint8Array;
  /** City starting army per cell (0 for non-city cells). */
  cityArmies: Int32Array;
  /** Spawn color group per Base cell (0 = ungrouped/legacy yellow). */
  baseColors: Uint8Array;
}

export interface GridPoint {
  x: number;
  y: number;
}

export interface MapTileStats {
  empty: number;
  mountain: number;
  city: number;
  base: number;
  ocean: number;
  neutral: number;
  /** Empty + Base: cells a starting capital may occupy. */
  standable: number;
  total: number;
}

export interface PublishMapPayload {
  name: string;
  width: number;
  height: number;
  tiles: string;
  cityArmies?: string;
  baseColors?: string;
}

export type BuildPublishResult =
  | { ok: true; payload: PublishMapPayload }
  | { ok: false; error: string };

export interface MapDetailLike {
  width: number;
  height: number;
  tiles: string;
  cityArmies?: string;
  baseColors?: string;
}

export function isValidDimension(value: number): boolean {
  return Number.isInteger(value) && value >= MAP_LIMITS.minDim && value <= MAP_LIMITS.maxDim;
}

export function clampDimension(value: number, fallback: number): number {
  if (!Number.isFinite(value)) return fallback;
  return Math.min(MAP_LIMITS.maxDim, Math.max(MAP_LIMITS.minDim, Math.round(value)));
}

function normalizeArmy(value: number, fallback: number, zeroFallsBack: boolean): number {
  if (!Number.isFinite(value)) return fallback;
  const rounded = Math.min(MAP_LIMITS.maxArmy, Math.max(MAP_LIMITS.minArmy, Math.round(value)));
  if (zeroFallsBack && rounded === 0) return fallback;
  return rounded === 0 ? 0 : rounded;
}

/** City armies: -9999..9999 signed; 0 means "use the default" in storage, so it normalizes to 45. */
export function effectiveCityArmy(value: number): number {
  return normalizeArmy(value, MAP_LIMITS.defaultCityArmy, true);
}

export function clampBaseColor(value: number): number {
  if (!Number.isFinite(value)) return 0;
  return Math.max(0, Math.min(BASE_COLOR_COUNT, Math.trunc(value)));
}

/** Neutral garrisons: -9999..9999 signed; 0 is a real value (no defenders). */
export function effectiveNeutralArmy(value: number): number {
  return normalizeArmy(value, MAP_LIMITS.defaultNeutralArmy, false);
}

const ARMY_INPUT_RE = /^[+-]?\d+$/;

export interface ParseArmyOptions {
  /** Neutral garrisons may be 0; city armies use 0 as "default" and may not. */
  allowZero?: boolean;
}

/** Strict signed-integer parser for army inputs: -9999..9999, otherwise null. */
export function parseArmyInput(text: string, options: ParseArmyOptions = {}): number | null {
  const trimmed = text.trim();
  if (!ARMY_INPUT_RE.test(trimmed)) return null;
  const value = Number(trimmed);
  if (!Number.isInteger(value)) return null;
  if (value < MAP_LIMITS.minArmy || value > MAP_LIMITS.maxArmy) return null;
  if (value === 0 && !options.allowZero) return null;
  return value === 0 ? 0 : value;
}

/** City army text: signed, -9999..9999, 0 rejected. */
export function parseCityArmyInput(text: string): number | null {
  return parseArmyInput(text);
}

/** Neutral garrison text: signed, -9999..9999, 0 allowed. */
export function parseNeutralArmyInput(text: string): number | null {
  return parseArmyInput(text, { allowZero: true });
}

/** Short user-facing reason text is not a valid army, or null when it is. */
export function armyInputError(text: string, options: ParseArmyOptions = {}): string | null {
  if (parseArmyInput(text, options) !== null) return null;
  const trimmed = text.trim();
  if (trimmed === '') return '请输入兵力';
  if (!ARMY_INPUT_RE.test(trimmed)) return '需为整数';
  const value = Number(trimmed);
  if (value === 0 && !options.allowZero) {
    return '不能为 0：0 在存档里代表使用默认兵力';
  }
  return `需为 ${MAP_LIMITS.minArmy} 到 ${MAP_LIMITS.maxArmy} 之间的整数`;
}

export function createEmptyDraft(
  width: number = MAP_LIMITS.defaultWidth,
  height: number = MAP_LIMITS.defaultHeight,
): MapDraft {
  const w = clampDimension(width, MAP_LIMITS.defaultWidth);
  const h = clampDimension(height, MAP_LIMITS.defaultHeight);
  return {
    width: w,
    height: h,
    tiles: new Uint8Array(w * h).fill(EditorTile.Empty),
    cityArmies: new Int32Array(w * h),
    baseColors: new Uint8Array(w * h),
  };
}

/**
 * Resize while keeping the overlapping top-left region (terrain and city
 * armies). Newly revealed cells start as empty land.
 */
export function resizeDraft(draft: MapDraft, width: number, height: number): MapDraft {
  const w = clampDimension(width, draft.width);
  const h = clampDimension(height, draft.height);
  if (w === draft.width && h === draft.height) return draft;
  const tiles = new Uint8Array(w * h).fill(EditorTile.Empty);
  const cityArmies = new Int32Array(w * h);
  const baseColors = new Uint8Array(w * h);
  const copyW = Math.min(w, draft.width);
  const copyH = Math.min(h, draft.height);
  for (let y = 0; y < copyH; y += 1) {
    const from = y * draft.width;
    const to = y * w;
    tiles.set(draft.tiles.subarray(from, from + copyW), to);
    cityArmies.set(draft.cityArmies.subarray(from, from + copyW), to);
    baseColors.set(draft.baseColors.subarray(from, from + copyW), to);
  }
  return { width: w, height: h, tiles, cityArmies, baseColors };
}

export function tileForBrush(brush: EditorBrush): EditorTileCode {
  return EDITOR_BRUSHES.find((entry) => entry.id === brush)?.tile ?? EditorTile.Empty;
}

/** Standard Bresenham line, both endpoints inclusive. */
export function rasterizeLine(from: GridPoint, to: GridPoint): GridPoint[] {
  let x0 = Math.round(from.x);
  let y0 = Math.round(from.y);
  const x1 = Math.round(to.x);
  const y1 = Math.round(to.y);
  const dx = Math.abs(x1 - x0);
  const dy = -Math.abs(y1 - y0);
  const sx = x0 < x1 ? 1 : -1;
  const sy = y0 < y1 ? 1 : -1;
  let err = dx + dy;
  const points: GridPoint[] = [];
  for (;;) {
    points.push({ x: x0, y: y0 });
    if (x0 === x1 && y0 === y1) break;
    const e2 = 2 * err;
    if (e2 >= dy) {
      err += dy;
      x0 += sx;
    }
    if (e2 <= dx) {
      err += dx;
      y0 += sy;
    }
  }
  return points;
}

function nextCellValues(
  brush: EditorBrush,
  army: number | undefined,
  baseColor: number,
): { tile: number; army: number; baseColor: number } {
  const tile = tileForBrush(brush);
  if (tile === EditorTile.City) {
    return { tile, army: effectiveCityArmy(army ?? MAP_LIMITS.defaultCityArmy), baseColor: 0 };
  }
  if (tile === EditorTile.Neutral) {
    return { tile, army: effectiveNeutralArmy(army ?? MAP_LIMITS.defaultNeutralArmy), baseColor: 0 };
  }
  if (tile === EditorTile.Base) {
    return { tile, army: 0, baseColor: clampBaseColor(baseColor) };
  }
  return { tile, army: 0, baseColor: 0 };
}

export function paintCell(
  draft: MapDraft,
  x: number,
  y: number,
  brush: EditorBrush,
  army?: number,
  baseColor: number = 0,
): MapDraft {
  if (!Number.isInteger(x) || !Number.isInteger(y) || x < 0 || y < 0 || x >= draft.width || y >= draft.height) {
    return draft;
  }
  const idx = y * draft.width + x;
  const next = nextCellValues(brush, army, baseColor);
  if (
    draft.tiles[idx] === next.tile &&
    draft.cityArmies[idx] === next.army &&
    draft.baseColors[idx] === next.baseColor
  ) {
    return draft;
  }
  const tiles = draft.tiles.slice();
  const cityArmies = draft.cityArmies.slice();
  const baseColors = draft.baseColors.slice();
  tiles[idx] = next.tile;
  cityArmies[idx] = next.army;
  baseColors[idx] = next.baseColor;
  return { ...draft, tiles, cityArmies, baseColors };
}

/** Paint every cell on the Bresenham segment in one copy-on-write pass. */
export function paintLine(
  draft: MapDraft,
  from: GridPoint,
  to: GridPoint,
  brush: EditorBrush,
  army?: number,
  baseColor: number = 0,
): MapDraft {
  const next = nextCellValues(brush, army, baseColor);
  const points = rasterizeLine(from, to);
  let tiles: Uint8Array | null = null;
  let cityArmies: Int32Array | null = null;
  let baseColors: Uint8Array | null = null;
  for (const point of points) {
    if (point.x < 0 || point.y < 0 || point.x >= draft.width || point.y >= draft.height) continue;
    const idx = point.y * draft.width + point.x;
    if (
      draft.tiles[idx] === next.tile &&
      draft.cityArmies[idx] === next.army &&
      draft.baseColors[idx] === next.baseColor
    ) {
      continue;
    }
    if (!tiles || !cityArmies || !baseColors) {
      tiles = draft.tiles.slice();
      cityArmies = draft.cityArmies.slice();
      baseColors = draft.baseColors.slice();
    }
    tiles[idx] = next.tile;
    cityArmies[idx] = next.army;
    baseColors[idx] = next.baseColor;
  }
  return tiles && cityArmies && baseColors ? { ...draft, tiles, cityArmies, baseColors } : draft;
}

/**
 * Four-connected flood fill over a region with the same terrain type and the
 * same starting army. The fill uses the active brush's tile, starting army and
 * spawn color. Recoloring a Base region is meaningful even though its terrain
 * type stays Base; filling with the same terrain, army and spawn color is a
 * no-op.
 */
export function floodFill(
  draft: MapDraft,
  x: number,
  y: number,
  brush: EditorBrush,
  army?: number,
  baseColor: number = 0,
): MapDraft {
  if (!Number.isInteger(x) || !Number.isInteger(y) || x < 0 || y < 0 || x >= draft.width || y >= draft.height) {
    return draft;
  }
  const next = nextCellValues(brush, army, baseColor);
  const cells = draft.width * draft.height;
  const start = y * draft.width + x;
  const sourceTile = draft.tiles[start];
  const sourceArmy = draft.cityArmies[start];
  if (
    sourceTile === next.tile &&
    sourceArmy === next.army &&
    (next.tile !== EditorTile.Base || draft.baseColors[start] === next.baseColor)
  ) {
    return draft;
  }

  const tiles = draft.tiles.slice();
  const cityArmies = draft.cityArmies.slice();
  const baseColors = draft.baseColors.slice();
  const visited = new Uint8Array(cells);
  const queue = new Int32Array(cells);
  let head = 0;
  let tail = 0;
  queue[tail++] = start;
  visited[start] = 1;

  const enqueue = (idx: number) => {
    if (
      visited[idx] ||
      draft.tiles[idx] !== sourceTile ||
      draft.cityArmies[idx] !== sourceArmy
    ) {
      return;
    }
    visited[idx] = 1;
    queue[tail++] = idx;
  };

  while (head < tail) {
    const idx = queue[head++];
    tiles[idx] = next.tile;
    cityArmies[idx] = next.army;
    baseColors[idx] = next.baseColor;
    const cx = idx % draft.width;
    if (cx > 0) enqueue(idx - 1);
    if (cx + 1 < draft.width) enqueue(idx + 1);
    if (idx >= draft.width) enqueue(idx - draft.width);
    if (idx + draft.width < cells) enqueue(idx + draft.width);
  }

  return { ...draft, tiles, cityArmies, baseColors };
}

export function clearDraft(draft: MapDraft): MapDraft {
  const tiles = new Uint8Array(draft.width * draft.height).fill(EditorTile.Empty);
  const cityArmies = new Int32Array(draft.width * draft.height);
  const baseColors = new Uint8Array(draft.width * draft.height);
  return { width: draft.width, height: draft.height, tiles, cityArmies, baseColors };
}

/** True when no terrain has been placed (all cells are plain empty land). */
export function isDraftEmpty(draft: MapDraft): boolean {
  for (let i = 0; i < draft.tiles.length; i += 1) {
    if (draft.tiles[i] !== EditorTile.Empty) return false;
  }
  return true;
}

/**
 * How many non-empty terrain cells a resize to width×height would drop.
 * Only the top-left overlap survives (same rule as `resizeDraft`).
 */
export function countDiscardedCells(draft: MapDraft, width: number, height: number): number {
  const w = clampDimension(width, draft.width);
  const h = clampDimension(height, draft.height);
  if (w >= draft.width && h >= draft.height) return 0;
  let discarded = 0;
  for (let y = 0; y < draft.height; y += 1) {
    for (let x = 0; x < draft.width; x += 1) {
      if (x < w && y < h) continue;
      if (draft.tiles[y * draft.width + x] !== EditorTile.Empty) discarded += 1;
    }
  }
  return discarded;
}

/**
 * Leaving the editor is only worth a confirm when there are unpublished edits
 * and actual terrain to lose. A clean (just published / just loaded) draft or
 * an empty draft must never nag the player.
 */
export function shouldConfirmLeave(draft: MapDraft, dirty: boolean): boolean {
  return dirty && !isDraftEmpty(draft);
}

/** Confirm a resize only when unpublished terrain would actually be cut away. */
export function shouldConfirmResize(draft: MapDraft, width: number, height: number, dirty: boolean): boolean {
  if (!dirty || isDraftEmpty(draft)) return false;
  if (!isValidDimension(width) || !isValidDimension(height)) return false;
  return countDiscardedCells(draft, width, height) > 0;
}

/**
 * Name a loaded map as a copy: always ≤ maxName characters and never identical
 * to the source name (so publishing a copy cannot silently collide with the
 * original, including when the original is already at the 32-character cap).
 */
export function makeCopyName(original: string, maxLength: number = MAP_LIMITS.maxName): string {
  const source = original.trim();
  const base = source || '未命名地图';
  const limit = Math.max(2, Math.floor(maxLength));
  for (const suffix of [' 副本', ' 副本2', '·副本']) {
    if (suffix.length >= limit) continue;
    const prefix = base.length + suffix.length <= limit
      ? base
      : base.slice(0, limit - suffix.length).trimEnd();
    if (!prefix) continue;
    const candidate = `${prefix}${suffix}`;
    if (candidate !== source && candidate.length <= limit) return candidate;
  }
  // Extremely small limits: make a distinct name by replacing the tail.
  return `${base.slice(0, Math.max(1, limit - 1))}…`.slice(0, limit);
}

export function tileStats(draft: MapDraft): MapTileStats {
  const stats: MapTileStats = {
    empty: 0,
    mountain: 0,
    city: 0,
    base: 0,
    ocean: 0,
    neutral: 0,
    standable: 0,
    total: draft.width * draft.height,
  };
  for (let i = 0; i < draft.tiles.length; i += 1) {
    switch (draft.tiles[i]) {
      case EditorTile.Empty:
        stats.empty += 1;
        break;
      case EditorTile.Mountain:
        stats.mountain += 1;
        break;
      case EditorTile.City:
        stats.city += 1;
        break;
      case EditorTile.Base:
        stats.base += 1;
        break;
      case EditorTile.Ocean:
        stats.ocean += 1;
        break;
      case EditorTile.Neutral:
        stats.neutral += 1;
        break;
      default:
        break;
    }
  }
  stats.standable = stats.empty + stats.base;
  return stats;
}

export function validateDraftName(name: string): string | null {
  const length = name.trim().length;
  if (length === 0) return '请输入地图名称';
  if (length > MAP_LIMITS.maxName) return `地图名称最多 ${MAP_LIMITS.maxName} 个字符`;
  return null;
}

/** Returns the first blocking problem, or null when the draft can be published. */
export function validateDraft(name: string, draft: MapDraft): string | null {
  const nameError = validateDraftName(name);
  if (nameError) return nameError;
  if (!isValidDimension(draft.width) || !isValidDimension(draft.height)) {
    return `地图宽高需为 ${MAP_LIMITS.minDim}–${MAP_LIMITS.maxDim} 的整数`;
  }
  const cells = draft.width * draft.height;
  if (
    draft.tiles.length !== cells ||
    draft.cityArmies.length !== cells ||
    draft.baseColors.length !== cells
  ) {
    return '地图数据与宽高不一致';
  }
  let standable = 0;
  for (let i = 0; i < cells; i += 1) {
    const tile = draft.tiles[i];
    const baseColor = draft.baseColors[i];
    if (!Number.isInteger(baseColor) || baseColor < 0 || baseColor > BASE_COLOR_COUNT) {
      return `出生点颜色需为 0 到 ${BASE_COLOR_COUNT} 的整数`;
    }
    if (baseColor !== 0 && tile !== EditorTile.Base) {
      return '只有王城候选可以设置出生点颜色';
    }
    if (tile === EditorTile.Empty || tile === EditorTile.Base) standable += 1;
    if (tile === EditorTile.City) {
      const army = draft.cityArmies[i];
      if (!Number.isInteger(army) || army === 0 || army < MAP_LIMITS.minArmy || army > MAP_LIMITS.maxArmy) {
        return `城的初始兵力需为 ${MAP_LIMITS.minArmy} 到 ${MAP_LIMITS.maxArmy} 的非零整数`;
      }
    } else if (tile === EditorTile.Neutral) {
      const army = draft.cityArmies[i];
      if (!Number.isInteger(army) || army < MAP_LIMITS.minArmy || army > MAP_LIMITS.maxArmy) {
        return `中立兵力需为 ${MAP_LIMITS.minArmy} 到 ${MAP_LIMITS.maxArmy} 的整数`;
      }
    } else if (
      tile !== EditorTile.Empty &&
      tile !== EditorTile.Mountain &&
      tile !== EditorTile.Base &&
      tile !== EditorTile.Ocean
    ) {
      return '地图包含未知地形';
    }
  }
  if (standable < MAP_LIMITS.minStandable) {
    return `至少需要 ${MAP_LIMITS.minStandable} 个可站立格（空地或王城）`;
  }
  return null;
}

/** Validate, normalize and encode a publish request through the protocol codecs. */
export function buildPublishPayload(name: string, draft: MapDraft): BuildPublishResult {
  const error = validateDraft(name, draft);
  if (error) return { ok: false, error };
  const armies = new Int32Array(draft.width * draft.height);
  let hasForces = false;
  for (let i = 0; i < draft.tiles.length; i += 1) {
    if (draft.tiles[i] === EditorTile.City) {
      hasForces = true;
      armies[i] = effectiveCityArmy(draft.cityArmies[i]);
    } else if (draft.tiles[i] === EditorTile.Neutral) {
      hasForces = true;
      armies[i] = effectiveNeutralArmy(draft.cityArmies[i]);
    }
  }
  const payload: PublishMapPayload = {
    name: name.trim(),
    width: draft.width,
    height: draft.height,
    tiles: encodeTileGrid(draft.tiles),
  };
  if (draft.baseColors.some((color) => color !== 0)) {
    payload.baseColors = encodeTileGrid(draft.baseColors);
  }
  if (hasForces) {
    // All-zero armies encode to '' — omit the field rather than sending an empty string.
    const encoded = encodeCityArmies(armies);
    if (encoded.length > 0) payload.cityArmies = encoded;
  }
  return { ok: true, payload };
}

/** Decode a published map for reference/editing. Returns null on malformed data. */
export function draftFromDetail(detail: MapDetailLike): MapDraft | null {
  if (!isValidDimension(detail.width) || !isValidDimension(detail.height)) return null;
  const cells = detail.width * detail.height;
  try {
    const decodedTiles = decodeTileGrid(detail.tiles, cells);
    if (decodedTiles.length !== cells) return null;
    const tiles = Uint8Array.from(decodedTiles);
    for (const tile of tiles) {
      if (
        tile !== EditorTile.Empty &&
        tile !== EditorTile.Mountain &&
        tile !== EditorTile.Base &&
        tile !== EditorTile.City &&
        tile !== EditorTile.Ocean &&
        tile !== EditorTile.Neutral
      ) {
        return null;
      }
    }
    const baseColors = new Uint8Array(cells);
    if (detail.baseColors !== undefined) {
      const decodedColors = decodeTileGrid(detail.baseColors, cells);
      for (let i = 0; i < cells; i += 1) {
        const color = decodedColors[i]!;
        if (color > BASE_COLOR_COUNT) return null;
        if (color !== 0 && tiles[i] !== EditorTile.Base) return null;
        baseColors[i] = color;
      }
    }
    const decodedArmies = decodeCityArmies(detail.cityArmies, cells);
    const cityArmies = new Int32Array(cells);
    for (let i = 0; i < cells; i += 1) {
      if (tiles[i] === EditorTile.City) {
        // City 0/missing means "use the generator default"; the editor pins 45.
        const raw = decodedArmies?.[i];
        const army = raw !== undefined && raw !== 0 ? raw : MAP_LIMITS.defaultCityArmy;
        cityArmies[i] = effectiveCityArmy(army);
      } else if (tiles[i] === EditorTile.Neutral) {
        // Neutral 0 is a real garrison value (no defenders) and must not become 45/10.
        cityArmies[i] = effectiveNeutralArmy(decodedArmies?.[i] ?? 0);
      }
    }
    return { width: detail.width, height: detail.height, tiles, cityArmies, baseColors };
  } catch {
    return null;
  }
}

/** Canvas grid helpers shared by rendering and pointer mapping. */
export function cellFromPoint(point: GridPoint, width: number, height: number, cellPx: number): GridPoint {
  return {
    x: Math.max(0, Math.min(width - 1, Math.floor(point.x / cellPx))),
    y: Math.max(0, Math.min(height - 1, Math.floor(point.y / cellPx))),
  };
}

export function cellPixelSize(canvasWidth: number, canvasHeight: number, cellPx: number): GridPoint {
  return { x: canvasWidth * cellPx, y: canvasHeight * cellPx };
}
