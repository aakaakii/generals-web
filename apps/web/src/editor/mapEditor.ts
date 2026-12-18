import {
  decodeCityArmies,
  decodeTileGrid,
  encodeCityArmies,
  encodeTileGrid,
} from '@generals/protocol';

/**
 * Editor tile codes, kept in lockstep with game-core `TileType`:
 * Empty 1, Mountain 2, Base 3, City 4, Ocean 5.
 */
export const EditorTile = {
  Empty: 1,
  Mountain: 2,
  Base: 3,
  City: 4,
  Ocean: 5,
} as const;

export type EditorTileCode = (typeof EditorTile)[keyof typeof EditorTile];

export const MAP_LIMITS = {
  minDim: 4,
  maxDim: 128,
  maxCells: 128 * 128,
  maxName: 32,
  minStandable: 2,
  minCityArmy: 1,
  maxCityArmy: 9999,
  defaultCityArmy: 45,
  defaultWidth: 32,
  defaultHeight: 24,
} as const;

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

export type EditorBrush = 'empty' | 'mountain' | 'city' | 'base' | 'ocean';

export interface BrushInfo {
  id: EditorBrush;
  label: string;
  hint: string;
  tile: EditorTileCode;
}

/** Palette order is intentional: block, relief, settlements, erase. */
export const EDITOR_BRUSHES: readonly BrushInfo[] = [
  { id: 'empty', label: '空地', hint: '可通行、可占领；也用于擦除。', tile: EditorTile.Empty },
  { id: 'mountain', label: '山', hint: '不可通行、不可占领。', tile: EditorTile.Mountain },
  { id: 'city', label: '城', hint: '中立城，开局按下方“初始兵力”驻守；可被攻占。', tile: EditorTile.City },
  {
    id: 'base',
    label: '王城',
    hint: '候选王城按人数随机选取；多余候选变空地，不足时从空地随机补位。',
    tile: EditorTile.Base,
  },
  { id: 'ocean', label: '海洋', hint: '自定义水域：不可通行、不可占领、无收入。', tile: EditorTile.Ocean },
];

export interface MapDraft {
  width: number;
  height: number;
  /** Terrain per cell, row-major. */
  tiles: Uint8Array;
  /** City starting army per cell (0 for non-city cells). */
  cityArmies: Int32Array;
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
}

export type BuildPublishResult =
  | { ok: true; payload: PublishMapPayload }
  | { ok: false; error: string };

export interface MapDetailLike {
  width: number;
  height: number;
  tiles: string;
  cityArmies?: string;
}

export function isValidDimension(value: number): boolean {
  return Number.isInteger(value) && value >= MAP_LIMITS.minDim && value <= MAP_LIMITS.maxDim;
}

export function clampDimension(value: number, fallback: number): number {
  if (!Number.isFinite(value)) return fallback;
  return Math.min(MAP_LIMITS.maxDim, Math.max(MAP_LIMITS.minDim, Math.round(value)));
}

export function effectiveCityArmy(value: number): number {
  if (!Number.isFinite(value)) return MAP_LIMITS.defaultCityArmy;
  return Math.min(MAP_LIMITS.maxCityArmy, Math.max(MAP_LIMITS.minCityArmy, Math.round(value)));
}

/** Strict parser for the army input: digits only, 1..9999, otherwise null. */
export function parseCityArmyInput(text: string): number | null {
  const trimmed = text.trim();
  if (!/^\d+$/.test(trimmed)) return null;
  const value = Number(trimmed);
  if (!Number.isInteger(value) || value < MAP_LIMITS.minCityArmy || value > MAP_LIMITS.maxCityArmy) return null;
  return value;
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
  const copyW = Math.min(w, draft.width);
  const copyH = Math.min(h, draft.height);
  for (let y = 0; y < copyH; y += 1) {
    const from = y * draft.width;
    const to = y * w;
    tiles.set(draft.tiles.subarray(from, from + copyW), to);
    cityArmies.set(draft.cityArmies.subarray(from, from + copyW), to);
  }
  return { width: w, height: h, tiles, cityArmies };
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

function nextCellValues(brush: EditorBrush, cityArmy: number): { tile: number; army: number } {
  const tile = tileForBrush(brush);
  return {
    tile,
    army: tile === EditorTile.City ? effectiveCityArmy(cityArmy) : 0,
  };
}

export function paintCell(
  draft: MapDraft,
  x: number,
  y: number,
  brush: EditorBrush,
  cityArmy: number = MAP_LIMITS.defaultCityArmy,
): MapDraft {
  if (!Number.isInteger(x) || !Number.isInteger(y) || x < 0 || y < 0 || x >= draft.width || y >= draft.height) {
    return draft;
  }
  const idx = y * draft.width + x;
  const next = nextCellValues(brush, cityArmy);
  if (draft.tiles[idx] === next.tile && draft.cityArmies[idx] === next.army) return draft;
  const tiles = draft.tiles.slice();
  const cityArmies = draft.cityArmies.slice();
  tiles[idx] = next.tile;
  cityArmies[idx] = next.army;
  return { ...draft, tiles, cityArmies };
}

/** Paint every cell on the Bresenham segment in one copy-on-write pass. */
export function paintLine(
  draft: MapDraft,
  from: GridPoint,
  to: GridPoint,
  brush: EditorBrush,
  cityArmy: number = MAP_LIMITS.defaultCityArmy,
): MapDraft {
  const next = nextCellValues(brush, cityArmy);
  const points = rasterizeLine(from, to);
  let tiles: Uint8Array | null = null;
  let cityArmies: Int32Array | null = null;
  for (const point of points) {
    if (point.x < 0 || point.y < 0 || point.x >= draft.width || point.y >= draft.height) continue;
    const idx = point.y * draft.width + point.x;
    if (draft.tiles[idx] === next.tile && draft.cityArmies[idx] === next.army) continue;
    if (!tiles || !cityArmies) {
      tiles = draft.tiles.slice();
      cityArmies = draft.cityArmies.slice();
    }
    tiles[idx] = next.tile;
    cityArmies[idx] = next.army;
  }
  return tiles && cityArmies ? { ...draft, tiles, cityArmies } : draft;
}

export function clearDraft(draft: MapDraft): MapDraft {
  const tiles = new Uint8Array(draft.width * draft.height).fill(EditorTile.Empty);
  const cityArmies = new Int32Array(draft.width * draft.height);
  return { width: draft.width, height: draft.height, tiles, cityArmies };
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
  if (draft.tiles.length !== cells || draft.cityArmies.length !== cells) return '地图数据与宽高不一致';
  let standable = 0;
  for (let i = 0; i < cells; i += 1) {
    const tile = draft.tiles[i];
    if (tile === EditorTile.Empty || tile === EditorTile.Base) standable += 1;
    if (tile === EditorTile.City) {
      const army = draft.cityArmies[i];
      if (!Number.isInteger(army) || army < MAP_LIMITS.minCityArmy || army > MAP_LIMITS.maxCityArmy) {
        return `城的初始兵力需为 ${MAP_LIMITS.minCityArmy}–${MAP_LIMITS.maxCityArmy} 的整数`;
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
  const cities = new Int32Array(draft.width * draft.height);
  let hasCity = false;
  for (let i = 0; i < draft.tiles.length; i += 1) {
    if (draft.tiles[i] === EditorTile.City) {
      hasCity = true;
      cities[i] = effectiveCityArmy(draft.cityArmies[i]);
    }
  }
  const payload: PublishMapPayload = {
    name: name.trim(),
    width: draft.width,
    height: draft.height,
    tiles: encodeTileGrid(draft.tiles),
  };
  if (hasCity) payload.cityArmies = encodeCityArmies(cities);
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
      if (tile !== EditorTile.Empty && tile !== EditorTile.Mountain && tile !== EditorTile.Base && tile !== EditorTile.City && tile !== EditorTile.Ocean) {
        return null;
      }
    }
    const decodedArmies = decodeCityArmies(detail.cityArmies, cells);
    const cityArmies = new Int32Array(cells);
    for (let i = 0; i < cells; i += 1) {
      if (tiles[i] === EditorTile.City) {
        const army = decodedArmies && decodedArmies[i] > 0 ? decodedArmies[i] : MAP_LIMITS.defaultCityArmy;
        cityArmies[i] = effectiveCityArmy(army);
      }
    }
    return { width: detail.width, height: detail.height, tiles, cityArmies };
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
