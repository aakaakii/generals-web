import { describe, expect, it } from 'vitest';
import { SESSION_REPLACED_CLOSE_CODE, shouldAutoReconnect } from './connection.js';

describe('websocket reconnect policy', () => {
  it('stops automatic reconnecting when another connection replaced this session', () => {
    expect(shouldAutoReconnect(SESSION_REPLACED_CLOSE_CODE)).toBe(false);
  });

  it('keeps reconnecting after ordinary network closes', () => {
    expect(shouldAutoReconnect(1000)).toBe(true);
    expect(shouldAutoReconnect(1006)).toBe(true);
  });
});
