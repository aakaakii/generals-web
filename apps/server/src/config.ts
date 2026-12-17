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
];

export interface ServerConfig {
  host: string;
  port: number;
  webDistDir: string | null;
  disconnectGraceMs: number;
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
  const tickMs = readIntegerEnv('TICK_MS', 200, 20, 10000);
  const maxPlayers = readIntegerEnv('MAX_PLAYERS', 8, 2, 32);
  const disconnectGraceMs = readIntegerEnv('DISCONNECT_GRACE_MS', 30000, 0, 3_600_000);
  const webDistDir = process.env.WEB_DIST_DIR ?? DEFAULT_WEB_DIST_DIR;

  return {
    host: process.env.HOST?.trim() || '0.0.0.0',
    port,
    webDistDir,
    disconnectGraceMs,
    game: {
      ...DEFAULT_GAME_CONFIG,
      width,
      height,
      tickMs,
      maxPlayers,
    },
  };
}
