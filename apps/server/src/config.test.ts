import { afterEach, describe, expect, it } from 'vitest';
import { loadServerConfig } from './config.js';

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
});
