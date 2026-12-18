import { BASE_COLOR_COUNT } from '@generals/game-core';
import {
  EditorTile,
  MAP_LIMITS,
  createEmptyDraft,
  isValidDimension,
  type EditorTileCode,
  type MapDraft,
} from './mapEditor.js';

export interface MapTransferDocument {
  format: 'generals-map';
  version: 1;
  name: string;
  width: number;
  height: number;
  legend: Record<string, string>;
  rows: string[];
  armies: Array<{ x: number; y: number; army: number }>;
  baseColors: Array<{ x: number; y: number; color: number }>;
}

const LEGEND: Record<string, string> = {
  '.': '空地',
  '^': '山',
  C: '城',
  B: '王城候选',
  '~': '海洋',
  N: '中立兵力',
};

const SYMBOL_TILES: Record<string, EditorTileCode> = {
  '.': EditorTile.Empty,
  '^': EditorTile.Mountain,
  C: EditorTile.City,
  B: EditorTile.Base,
  '~': EditorTile.Ocean,
  N: EditorTile.Neutral,
};

const TILE_SYMBOLS: Record<number, string> = {
  [EditorTile.Empty]: '.',
  [EditorTile.Mountain]: '^',
  [EditorTile.City]: 'C',
  [EditorTile.Base]: 'B',
  [EditorTile.Ocean]: '~',
  [EditorTile.Neutral]: 'N',
};

const LEGEND_KEYS = Object.keys(LEGEND);

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function fail(error: string): { ok: false; error: string } {
  return { ok: false, error };
}

export function exportMapDocument(name: string, draft: MapDraft): string {
  const rows: string[] = [];
  for (let y = 0; y < draft.height; y += 1) {
    let row = '';
    const offset = y * draft.width;
    for (let x = 0; x < draft.width; x += 1) {
      row += TILE_SYMBOLS[draft.tiles[offset + x]] ?? '.';
    }
    rows.push(row);
  }

  const armies: Array<{ x: number; y: number; army: number }> = [];
  for (let y = 0; y < draft.height; y += 1) {
    const offset = y * draft.width;
    for (let x = 0; x < draft.width; x += 1) {
      const idx = offset + x;
      const tile = draft.tiles[idx];
      if (tile === EditorTile.City || tile === EditorTile.Neutral) {
        armies.push({ x, y, army: draft.cityArmies[idx] });
      }
    }
  }

  const baseColors: Array<{ x: number; y: number; color: number }> = [];
  for (let y = 0; y < draft.height; y += 1) {
    const offset = y * draft.width;
    for (let x = 0; x < draft.width; x += 1) {
      const idx = offset + x;
      if (draft.tiles[idx] === EditorTile.Base && (draft.baseColors[idx] ?? 0) !== 0) {
        baseColors.push({ x, y, color: draft.baseColors[idx]! });
      }
    }
  }

  const document: MapTransferDocument = {
    format: 'generals-map',
    version: 1,
    name,
    width: draft.width,
    height: draft.height,
    legend: { ...LEGEND },
    rows,
    armies,
    baseColors,
  };
  return JSON.stringify(document, null, 2);
}

export function parseMapDocument(
  text: string,
): { ok: true; name: string; draft: MapDraft } | { ok: false; error: string } {
  let value: unknown;
  try {
    value = JSON.parse(text);
  } catch {
    return fail('JSON 格式无效');
  }
  if (!isRecord(value)) return fail('根节点需为 JSON 对象');
  if (value.format !== 'generals-map') return fail('format 必须为 "generals-map"');
  if (value.version !== 1) return fail('version 必须为 1');
  if (typeof value.name !== 'string') return fail('name 必须为字符串');

  const width = value.width;
  const height = value.height;
  if (
    typeof width !== 'number' ||
    typeof height !== 'number' ||
    !isValidDimension(width) ||
    !isValidDimension(height)
  ) {
    return fail(`width 和 height 需为 ${MAP_LIMITS.minDim} 到 ${MAP_LIMITS.maxDim} 的整数`);
  }

  const legend = value.legend;
  if (!isRecord(legend)) return fail('缺少 legend 图例');
  const legendKeys = Object.keys(legend);
  if (legendKeys.length !== LEGEND_KEYS.length || LEGEND_KEYS.some((key) => !(key in legend))) {
    return fail('legend 必须且只能包含 .、^、C、B、~、N 六个符号');
  }
  for (const key of LEGEND_KEYS) {
    const description = legend[key];
    if (typeof description !== 'string' || description.trim().length === 0) {
      return fail(`legend 中符号 ${key} 的说明不能为空`);
    }
  }

  const rows = value.rows;
  if (!Array.isArray(rows) || rows.length !== height) {
    return fail(`rows 需为长度为 ${height} 的数组`);
  }

  const cells = width * height;
  const tiles = new Uint8Array(cells);
  const cityArmies = new Int32Array(cells);
  const baseColors = new Uint8Array(cells);
  let standable = 0;

  for (let y = 0; y < height; y += 1) {
    const row = rows[y];
    if (typeof row !== 'string') return fail(`第 ${y + 1} 行 rows 需为字符串`);
    if (row.length !== width) return fail(`第 ${y + 1} 行长度需为 ${width}`);
    const offset = y * width;
    for (let x = 0; x < width; x += 1) {
      const symbol = row[x];
      const tile = SYMBOL_TILES[symbol];
      if (tile === undefined) return fail(`第 ${y + 1} 行第 ${x + 1} 列包含未知符号 "${symbol}"`);
      tiles[offset + x] = tile;
      if (tile === EditorTile.City) {
        cityArmies[offset + x] = MAP_LIMITS.defaultCityArmy;
      } else if (tile === EditorTile.Neutral) {
        cityArmies[offset + x] = 0;
      }
      if (tile === EditorTile.Empty || tile === EditorTile.Base) standable += 1;
    }
  }

  if (standable < MAP_LIMITS.minStandable) {
    return fail(`至少需要 ${MAP_LIMITS.minStandable} 个可站立格（空地或王城候选）`);
  }

  const rawBaseColors = value.baseColors;
  if (rawBaseColors !== undefined) {
    if (!Array.isArray(rawBaseColors)) return fail('baseColors 需为数组');
    const seen = new Set<number>();
    for (let i = 0; i < rawBaseColors.length; i += 1) {
      const entry = rawBaseColors[i];
      if (!isRecord(entry)) return fail(`baseColors[${i}] 需为对象`);
      const x = entry.x;
      const y = entry.y;
      const color = entry.color;
      if (
        typeof x !== 'number' ||
        typeof y !== 'number' ||
        !Number.isInteger(x) ||
        !Number.isInteger(y) ||
        x < 0 ||
        y < 0 ||
        x >= width ||
        y >= height
      ) {
        return fail(`baseColors[${i}] 的坐标需为地图范围内的整数`);
      }
      if (
        typeof color !== 'number' ||
        !Number.isInteger(color) ||
        color < 1 ||
        color > BASE_COLOR_COUNT
      ) {
        return fail(`baseColors[${i}].color 需为 1 到 ${BASE_COLOR_COUNT} 的整数`);
      }
      const idx = y * width + x;
      if (tiles[idx] !== EditorTile.Base) {
        return fail(`baseColors[${i}] 指向 (${x}, ${y})，但该格不是王城候选`);
      }
      if (seen.has(idx)) return fail(`baseColors 中坐标 (${x}, ${y}) 重复`);
      seen.add(idx);
      baseColors[idx] = color;
    }
  }

  const rawArmies = value.armies;
  if (rawArmies !== undefined) {
    if (!Array.isArray(rawArmies)) return fail('armies 需为数组');
    const seen = new Set<number>();
    for (let i = 0; i < rawArmies.length; i += 1) {
      const entry = rawArmies[i];
      if (!isRecord(entry)) return fail(`armies[${i}] 需为对象`);
      const x = entry.x;
      const y = entry.y;
      const army = entry.army;
      if (
        typeof x !== 'number' ||
        typeof y !== 'number' ||
        !Number.isInteger(x) ||
        !Number.isInteger(y) ||
        x < 0 ||
        y < 0 ||
        x >= width ||
        y >= height
      ) {
        return fail(`armies[${i}] 的坐标需为地图范围内的整数`);
      }
      if (
        typeof army !== 'number' ||
        !Number.isInteger(army) ||
        army < MAP_LIMITS.minArmy ||
        army > MAP_LIMITS.maxArmy
      ) {
        return fail(
          `armies[${i}] 的兵力需为 ${MAP_LIMITS.minArmy} 到 ${MAP_LIMITS.maxArmy} 的整数`,
        );
      }
      const idx = y * width + x;
      const tile = tiles[idx];
      if (tile !== EditorTile.City && tile !== EditorTile.Neutral) {
        return fail(`armies[${i}] 指向 (${x}, ${y})，但该格不是城或中立兵力`);
      }
      if (seen.has(idx)) return fail(`armies 中坐标 (${x}, ${y}) 重复`);
      if (tile === EditorTile.City && army === 0) {
        return fail(`城 (${x}, ${y}) 的初始兵力不能为 0`);
      }
      seen.add(idx);
      cityArmies[idx] = army;
    }
  }

  return {
    ok: true,
    name: value.name,
    draft: { width, height, tiles, cityArmies, baseColors },
  };
}

const BLANK_TEMPLATE = exportMapDocument('未命名地图', createEmptyDraft(16, 12));

const BLANK_AGENT_PROMPT = [
  '你是 Generals 地图编辑器助手。请根据需求生成地图，并且只输出一个合法 JSON 对象。',
  '不要输出 Markdown 代码块、注释、解释或 JSON 之外的任何文字。',
  '',
  'JSON 契约：',
  '1. format 固定为 "generals-map"，version 固定为 1，name 为地图名称字符串。',
  '2. width、height 为 4 到 128 的整数；rows 是长度等于 height 的字符串数组，每行长度等于 width。',
  '3. legend 必须包含以下固定图例：',
  '   "."：空地，可通行、可占领，也可作为王城补位。',
  '   "^"：山，不可通行、不可占领。',
  '   "C"：城，初始兵力必须为非零整数，可为负。',
  '   "B"：王城候选（出生点），按房间人数随机选取；多余候选会变成空地，不足时从空地随机补位。',
  '   "~"：海洋，是本作自定义地形而非官方地形；兵力可以通行，但每回合损失 1 兵力，减到 0 后恢复为未占领的海洋（不是普通空地）。',
  '   "N"：中立兵力，是固定中立守军；不会自然增长、不产兵或收入、无泛光，被攻占后变为普通空地。',
  '4. armies 列出全部 City 和 Neutral 的初始兵力，每个元素为 {"x":0,"y":0,"army":45} 这种对象，坐标从 0 开始、按行优先排列。',
  '5. 兵力范围是 -9999 到 9999 的整数，可为负数；City 不能为 0，Neutral 可以为 0；只有 City 和 Neutral 可以出现在 armies 中。',
  `6. baseColors 列出染色的王城候选，每个元素为 {"x":0,"y":0,"color":1}；color 为 1 到 ${BASE_COLOR_COUNT} 的整数。同色王城候选在随机开局时最多同时选中 1 个；未列出的候选不分组。只有 B 格可以出现在 baseColors 中。`,
  '7. 省略 armies 时，City 默认 45，Neutral 默认 0；导出时仍应列出全部 City 和 Neutral 的兵力；省略 baseColors 表示全部不分组。',
  '8. 至少需要 2 个可站立格（空地 "." 或王城候选 "B"）。',
  '9. 只输出合法 JSON，不要使用 Markdown 代码块，不要附加任何说明。',
  '',
  '空白模板（请替换内容，并输出完整合法 JSON）：',
  BLANK_TEMPLATE,
].join('\n');

export function buildMapAgentPrompt(): string {
  return BLANK_AGENT_PROMPT;
}

