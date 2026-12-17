import { describe, expect, it } from 'vitest';
import { isAllowedWebSocketOrigin } from './wsServer.js';

describe('websocket origin checks', () => {
  it('allows same-origin browsers and non-browser clients without an Origin header', () => {
    expect(isAllowedWebSocketOrigin('http://localhost:5173', 'localhost:5173')).toBe(true);
    expect(isAllowedWebSocketOrigin('https://play.example.com', 'play.example.com')).toBe(true);
    expect(isAllowedWebSocketOrigin(undefined, 'localhost:8080')).toBe(true);
  });

  it('rejects cross-origin and malformed Origin headers', () => {
    expect(isAllowedWebSocketOrigin('https://evil.example', 'play.example.com')).toBe(false);
    expect(isAllowedWebSocketOrigin('null', 'play.example.com')).toBe(false);
    expect(isAllowedWebSocketOrigin('http://play.example.com', undefined)).toBe(false);
  });
});
