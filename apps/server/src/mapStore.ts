import fs from 'node:fs';
import path from 'node:path';
import { randomBytes } from 'node:crypto';
import { BASE_COLOR_COUNT, TileType } from '@generals/game-core';
import {
  decodeCityArmies,
  decodeTileGrid,
  encodeCityArmies,
  encodeTileGrid,
  type MapDetail,
  type MapSummary,
} from '@generals/protocol';

export class MapStoreError extends Error {
  constructor(
    public readonly code: string,
    message: string,
  ) {
    super(message);
    this.name = 'MapStoreError';
  }
}

export interface PublishMapPayload {
  name: string;
  width: number;
  height: number;
  tiles: string;
  cityArmies?: string;
  baseColors?: string;
}

export const MAP_STORE_LIMIT = 200;
const MAP_ID_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
const MIN_DIMENSION = 4;
const MAX_DIMENSION = 128;
const MAX_TILES_TEXT = 30_000;
const MAX_ARMIES_TEXT = 60_000;
const MAX_COLORS_TEXT = 30_000;
const MAX_INITIAL_ARMY = 9999;

type ValidatedMap = Omit<MapDetail, 'id' | 'updatedAt' | 'ownerId'>;

function copySummary(map: MapDetail): MapSummary {
  return {
    id: map.id,
    name: map.name,
    width: map.width,
    height: map.height,
    ownerId: map.ownerId,
    updatedAt: map.updatedAt,
  };
}

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

/**
 * Validated, optionally file-backed store of player-published maps.
 * Passing `null` keeps everything in memory (used by isolated tests and
 * RoomManager defaults). Writes are temp-file + rename, and corrupted files
 * are tolerated: unreadable entries are skipped rather than crashing startup.
 */
export class MapStore {
  private readonly maps = new Map<string, MapDetail>();
  private readonly deleteListeners = new Set<(id: string) => void>();

  constructor(private readonly filePath: string | null = null) {
    this.loadFromDisk();
  }

  publish(payload: PublishMapPayload, ownerId: number | null = null): MapSummary {
    const draft = this.validate(payload);
    // There is no update/replace operation yet: a second publication with the
    // same trimmed name would create two maps the lobby cannot tell apart.
    for (const existing of this.maps.values()) {
      if (existing.name === draft.name) {
        throw new MapStoreError('MAP_NAME_TAKEN', '已有同名地图，请换个名称后再发布');
      }
    }
    if (this.maps.size >= MAP_STORE_LIMIT) {
      throw new MapStoreError('MAP_LIMIT', `地图数量已达上限（${MAP_STORE_LIMIT}），无法继续发布`);
    }
    const id = this.generateId();
    const map: MapDetail = { id, ...draft, ownerId, updatedAt: Date.now() };
    this.maps.set(id, map);
    this.persist();
    return copySummary(map);
  }

  list(): MapSummary[] {
    return [...this.maps.values()]
      .map((map, index) => ({ map, index }))
      .sort((a, b) => b.map.updatedAt - a.map.updatedAt || b.index - a.index)
      .map(({ map }) => copySummary(map));
  }

  get(id: string): MapDetail | undefined {
    const map = this.maps.get(id);
    return map ? { ...map } : undefined;
  }

  onDelete(listener: (id: string) => void): () => void {
    this.deleteListeners.add(listener);
    return () => {
      this.deleteListeners.delete(listener);
    };
  }

  delete(id: string, actor?: { id: number; role: 'user' | 'admin' }): void {
    const map = this.maps.get(id);
    if (!map) {
      throw new MapStoreError('MAP_NOT_FOUND', '地图不存在或已失效');
    }
    if (actor && actor.role !== 'admin' && map.ownerId !== actor.id) {
      throw new MapStoreError('MAP_FORBIDDEN', '只有地图创建者或管理员可以删除这张地图');
    }
    this.maps.delete(id);
    this.persist();
    for (const listener of [...this.deleteListeners]) listener(id);
  }

  private validate(payload: PublishMapPayload): ValidatedMap {
    if (!payload || typeof payload !== 'object') {
      throw new MapStoreError('MAP_INVALID', '地图数据格式无效');
    }
    if (typeof payload.name !== 'string') {
      throw new MapStoreError('MAP_INVALID', '地图名称不能为空');
    }
    const name = payload.name.trim();
    if (name.length < 1 || name.length > 32) {
      throw new MapStoreError('MAP_INVALID', '地图名称长度必须在 1 到 32 个字符之间');
    }
    const { width, height } = payload;
    if (
      !Number.isInteger(width) ||
      !Number.isInteger(height) ||
      width < MIN_DIMENSION ||
      width > MAX_DIMENSION ||
      height < MIN_DIMENSION ||
      height > MAX_DIMENSION
    ) {
      throw new MapStoreError('MAP_INVALID', '地图宽高必须是 4 到 128 之间的整数');
    }
    if (typeof payload.tiles !== 'string' || payload.tiles.length === 0) {
      throw new MapStoreError('MAP_INVALID', '缺少地图地形数据');
    }
    if (payload.tiles.length > MAX_TILES_TEXT) {
      throw new MapStoreError('MAP_INVALID', '地图地形数据过长');
    }

    const cells = width * height;
    let terrain: Uint8Array;
    try {
      terrain = decodeTileGrid(payload.tiles, cells);
    } catch (error) {
      throw new MapStoreError('MAP_INVALID', `地图地形数据无效：${errorMessage(error)}`);
    }

    let standable = 0;
    for (let idx = 0; idx < cells; idx += 1) {
      const tile = terrain[idx]!;
      if (tile < TileType.Empty || tile > TileType.Neutral) {
        throw new MapStoreError('MAP_INVALID', `地形值无效（第 ${idx} 格）：只允许 1 到 6`);
      }
      // Neutral garrisons are not throne candidates and cannot fill a missing
      // capital; only Empty land and editor-placed Base candidates count.
      if (tile === TileType.Empty || tile === TileType.Base) standable += 1;
    }
    if (standable < 2) {
      throw new MapStoreError('MAP_INVALID', '地图至少需要 2 个可站立格（空地或王城候选）');
    }

    let baseColorsText: string | undefined;
    if (payload.baseColors !== undefined) {
      if (typeof payload.baseColors !== 'string') {
        throw new MapStoreError('MAP_INVALID', '出生点颜色数据格式无效');
      }
      if (payload.baseColors.length > MAX_COLORS_TEXT) {
        throw new MapStoreError('MAP_INVALID', '出生点颜色数据过长');
      }
      let colors: Uint8Array;
      try {
        colors = decodeTileGrid(payload.baseColors, cells);
      } catch (error) {
        throw new MapStoreError('MAP_INVALID', `出生点颜色数据无效：${errorMessage(error)}`);
      }
      let hasColor = false;
      for (let idx = 0; idx < cells; idx += 1) {
        const color = colors[idx]!;
        if (color > BASE_COLOR_COUNT) {
          throw new MapStoreError(
            'MAP_INVALID',
            `出生点颜色组无效（第 ${idx} 格）：只允许 0 到 ${BASE_COLOR_COUNT}`,
          );
        }
        if (color !== 0) {
          if (terrain[idx] !== TileType.Base) {
            throw new MapStoreError('MAP_INVALID', `第 ${idx} 格不是王城候选，不能设置出生点颜色`);
          }
          hasColor = true;
        }
      }
      if (hasColor) baseColorsText = encodeTileGrid(colors);
    }

    let cityArmiesText: string | undefined;
    if (payload.cityArmies !== undefined) {
      if (typeof payload.cityArmies !== 'string') {
        throw new MapStoreError('MAP_INVALID', '城初始兵力数据格式无效');
      }
      if (payload.cityArmies.length > MAX_ARMIES_TEXT) {
        throw new MapStoreError('MAP_INVALID', '城初始兵力数据过长');
      }
      let armies: Int32Array | undefined;
      try {
        armies = decodeCityArmies(payload.cityArmies, cells);
      } catch (error) {
        throw new MapStoreError('MAP_INVALID', `城初始兵力数据无效：${errorMessage(error)}`);
      }
      if (armies) {
        for (let idx = 0; idx < cells; idx += 1) {
          const value = armies[idx]!;
          if (value === 0) continue;
          if (terrain[idx] !== TileType.City && terrain[idx] !== TileType.Neutral) {
            throw new MapStoreError(
              'MAP_INVALID',
              `第 ${idx} 格不是城市或中立兵力格，不能设置初始兵力`,
            );
          }
          // Negative garrisons are valid for both City and Neutral; zero was
          // skipped above (City default / Neutral empty garrison).
          if (value < -MAX_INITIAL_ARMY || value > MAX_INITIAL_ARMY) {
            throw new MapStoreError(
              'MAP_INVALID',
              `初始兵力必须在 -${MAX_INITIAL_ARMY} 到 ${MAX_INITIAL_ARMY} 之间`,
            );
          }
        }
        try {
          const normalized = encodeCityArmies(armies);
          if (normalized.length > 0) cityArmiesText = normalized;
        } catch (error) {
          throw new MapStoreError('MAP_INVALID', `城初始兵力数据无效：${errorMessage(error)}`);
        }
      }
    }

    return {
      name,
      width,
      height,
      tiles: encodeTileGrid(terrain),
      ...(cityArmiesText !== undefined ? { cityArmies: cityArmiesText } : {}),
      ...(baseColorsText !== undefined ? { baseColors: baseColorsText } : {}),
    };
  }

  private generateId(): string {
    for (let attempt = 0; attempt < 1000; attempt += 1) {
      const bytes = randomBytes(6);
      let suffix = '';
      for (let i = 0; i < 6; i += 1) {
        suffix += MAP_ID_ALPHABET[bytes[i]! % MAP_ID_ALPHABET.length];
      }
      const id = `M${suffix}`;
      if (!this.maps.has(id)) return id;
    }
    throw new MapStoreError('MAP_LIMIT', '无法生成唯一的地图编号，请稍后重试');
  }

  private loadFromDisk(): void {
    if (!this.filePath) return;
    let raw: string;
    try {
      raw = fs.readFileSync(this.filePath, 'utf8');
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'ENOENT') {
        console.error('[mapStore] 读取地图文件失败，已忽略：', errorMessage(error));
      }
      return;
    }
    if (raw.trim().length === 0) return;

    let parsed: unknown;
    try {
      parsed = JSON.parse(raw);
    } catch {
      console.warn('[mapStore] 地图文件已损坏，忽略其中内容');
      return;
    }
    const items = Array.isArray(parsed)
      ? parsed
      : parsed && typeof parsed === 'object' && Array.isArray((parsed as { maps?: unknown }).maps)
        ? (parsed as { maps: unknown[] }).maps
        : null;
    if (!items) {
      console.warn('[mapStore] 地图文件格式无法识别，忽略其中内容');
      return;
    }

    for (const item of items) {
      if (this.maps.size >= MAP_STORE_LIMIT) break;
      try {
        if (!item || typeof item !== 'object') continue;
        const record = item as Partial<MapDetail>;
        if (typeof record.id !== 'string' || !/^M[A-Z0-9]{6}$/.test(record.id)) continue;
        const draft = this.validate({
          name: record.name as string,
          width: record.width as number,
          height: record.height as number,
          tiles: record.tiles as string,
          cityArmies: typeof record.cityArmies === 'string' ? record.cityArmies : undefined,
          baseColors: typeof record.baseColors === 'string' ? record.baseColors : undefined,
        });
        const updatedAt =
          typeof record.updatedAt === 'number' && Number.isFinite(record.updatedAt)
            ? record.updatedAt
            : Date.now();
        const ownerId =
          typeof record.ownerId === 'number' && Number.isInteger(record.ownerId) ? record.ownerId : null;
        this.maps.set(record.id, { id: record.id, ...draft, ownerId, updatedAt });
      } catch {
        // One corrupt entry must never poison the rest of the library.
      }
    }
  }

  private persist(): void {
    if (!this.filePath) return;
    const tempPath = `${this.filePath}.${process.pid}.${Date.now()}.${randomBytes(3).toString('hex')}.tmp`;
    try {
      fs.mkdirSync(path.dirname(this.filePath), { recursive: true });
      fs.writeFileSync(
        tempPath,
        JSON.stringify({ version: 1, maps: [...this.maps.values()] }),
        'utf8',
      );
      fs.renameSync(tempPath, this.filePath);
    } catch (error) {
      console.error('[mapStore] 地图持久化失败：', errorMessage(error));
      try {
        if (fs.existsSync(tempPath)) fs.unlinkSync(tempPath);
      } catch {
        // Best-effort cleanup; the in-memory library stays usable.
      }
    }
  }
}
