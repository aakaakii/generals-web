import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { PLAYER_COLORS, loadServerConfig } from './config.js';

const originalEnv = { ...process.env };

afterEach(() => {
  for (const key of Object.keys(process.env)) {
    if (!(key in originalEnv)) delete process.env[key];
  }
  Object.assign(process.env, originalEnv);
});

describe('server config validation', () => {
  it('rejects non-integer or out-of-range numeric settings', () => {
    process.env.MAP_WIDTH = '-1';
    expect(() => loadServerConfig()).toThrow(/MAP_WIDTH/);
    process.env.MAP_WIDTH = '50.5';
    expect(() => loadServerConfig()).toThrow(/MAP_WIDTH/);
    process.env.MAP_WIDTH = '50';
    process.env.TICK_MS = '0';
    expect(() => loadServerConfig()).toThrow(/TICK_MS/);
    process.env.TICK_MS = '200';
    process.env.MAX_PLAYERS = '1';
    expect(() => loadServerConfig()).toThrow(/MAX_PLAYERS/);
    process.env.MAX_PLAYERS = '17';
    expect(() => loadServerConfig()).toThrow(/MAX_PLAYERS/);
  });

  it('accepts valid settings', () => {
    process.env.PORT = '9090';
    process.env.MAP_WIDTH = '64';
    process.env.MAP_HEIGHT = '48';
    process.env.TICK_MS = '250';
    process.env.MAX_PLAYERS = '6';
    const config = loadServerConfig();
    expect(config.port).toBe(9090);
    expect(config.game).toMatchObject({ width: 64, height: 48, tickMs: 250, maxPlayers: 6 });
  });

  it('defaults maxPlayers to 16 when MAX_PLAYERS is unset or blank', () => {
    delete process.env.MAX_PLAYERS;
    expect(loadServerConfig().game.maxPlayers).toBe(16);
    process.env.MAX_PLAYERS = '';
    expect(loadServerConfig().game.maxPlayers).toBe(16);
  });

  it('defaults the base tick to 500 ms when TICK_MS is unset or blank', () => {
    delete process.env.TICK_MS;
    expect(loadServerConfig().game.tickMs).toBe(500);
    process.env.TICK_MS = '';
    expect(loadServerConfig().game.tickMs).toBe(500);
  });

  it('defaults the ready countdown to 5 seconds and accepts READY_COUNTDOWN_MS overrides', () => {
    delete process.env.READY_COUNTDOWN_MS;
    expect(loadServerConfig().readyCountdownMs).toBe(5000);
    process.env.READY_COUNTDOWN_MS = '750';
    expect(loadServerConfig().readyCountdownMs).toBe(750);
    process.env.READY_COUNTDOWN_MS = '-1';
    expect(() => loadServerConfig()).toThrow(/READY_COUNTDOWN_MS/);
  });

  it('resolves the map store file from MAP_STORE_FILE or <cwd>/data/maps.json', () => {
    delete process.env.MAP_STORE_FILE;
    expect(loadServerConfig().mapStoreFile).toBe(path.resolve(process.cwd(), 'data/maps.json'));
    const custom = path.resolve(process.cwd(), 'custom-maps.json');
    process.env.MAP_STORE_FILE = custom;
    expect(loadServerConfig().mapStoreFile).toBe(custom);
  });

  it('provides 16 distinct player colors in their stable seat order', () => {
    expect(PLAYER_COLORS).toHaveLength(16);
    expect(new Set(PLAYER_COLORS).size).toBe(16);
    for (const color of PLAYER_COLORS) expect(color).toMatch(/^#[0-9a-f]{6}$/);
    expect(PLAYER_COLORS).toEqual([
      '#1cc8e8',
      '#6c4cff',
      '#38d39f',
      '#ff6b8b',
      '#ffb84d',
      '#4d8dff',
      '#e45cff',
      '#2dd4bf',
      '#ff4d4f',
      '#bae637',
      '#ffd23f',
      '#ff7ad9',
      '#7fd1ff',
      '#b197fc',
      '#c49a6c',
      '#f2f4f7',
    ]);
  });
});
