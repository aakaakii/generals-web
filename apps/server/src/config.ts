import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { DEFAULT_GAME_CONFIG, type GameConfig } from '@generals/game-core';

export const PLAYER_COLORS = [
  '#1cc8e8',
  '#6c4cff',
  '#38d39f',
  '#ff6b8b',
  '#ffb84d',
  '#4d8dff',
  '#e45cff',
  '#2dd4bf',
  // Seats 9..16 (rooms support up to 16 players). Keep 0..7 in their old
  // order for existing data/UI expectations; these are hue/value-distinct
  // additions checked by config tests.
  '#ff4d4f',
  '#bae637',
  '#ffd23f',
  '#ff7ad9',
  '#7fd1ff',
  '#b197fc',
  '#c49a6c',
  '#f2f4f7',
];

export const DEFAULT_READY_COUNTDOWN_MS = 5000;

export interface ServerConfig {
  host: string;
  port: number;
  webDistDir: string | null;
  disconnectGraceMs: number;
  /** JSON file backing published maps; `MAP_STORE_FILE` or `<cwd>/data/maps.json`. */
  mapStoreFile: string;
  /** SQLite file backing users, sessions, invites and match history. */
  databaseFile: string;
  /** Pre-game ready countdown; omitted configs fall back to the 5s default. */
  readyCountdownMs?: number;
  game: GameConfig;
}

const MODULE_DIR = path.dirname(fileURLToPath(import.meta.url));
const DEFAULT_WEB_DIST_DIR = path.resolve(MODULE_DIR, '../../web/dist');

function readIntegerEnv(name: string, fallback: number, min: number, max: number): number {
  const raw = process.env[name];
  if (raw === undefined || raw.trim() === '') return fallback;
  const value = Number(raw);
  if (!Number.isInteger(value) || value < min || value > max) {
    throw new Error(`${name} 必须是 ${min} 到 ${max} 之间的整数，当前值：${raw}`);
  }
  return value;
}

export function loadServerConfig(): ServerConfig {
  const port = readIntegerEnv('PORT', 8080, 0, 65535);
  const width = readIntegerEnv('MAP_WIDTH', 50, 3, 256);
  const height = readIntegerEnv('MAP_HEIGHT', 50, 3, 256);
  // 500 ms is this server's 1× base tick; room speeds are relative to it.
  const tickMs = readIntegerEnv('TICK_MS', 500, 20, 10000);
  const maxPlayers = readIntegerEnv('MAX_PLAYERS', DEFAULT_GAME_CONFIG.maxPlayers, 2, PLAYER_COLORS.length);
  const disconnectGraceMs = readIntegerEnv('DISCONNECT_GRACE_MS', 30000, 0, 3_600_000);
  const readyCountdownMs = readIntegerEnv(
    'READY_COUNTDOWN_MS',
    DEFAULT_READY_COUNTDOWN_MS,
    0,
    60_000,
  );
  const webDistDir = process.env.WEB_DIST_DIR ?? DEFAULT_WEB_DIST_DIR;
  const mapStoreFile =
    process.env.MAP_STORE_FILE?.trim() || path.resolve(process.cwd(), 'data/maps.json');
  const databaseFile =
    process.env.DATABASE_FILE?.trim() || path.resolve(process.cwd(), 'data/generals.db');

  return {
    host: process.env.HOST?.trim() || '0.0.0.0',
    port,
    webDistDir,
    disconnectGraceMs,
    mapStoreFile,
    databaseFile,
    readyCountdownMs,
    game: {
      ...DEFAULT_GAME_CONFIG,
      width,
      height,
      tickMs,
      maxPlayers,
    },
  };
}
