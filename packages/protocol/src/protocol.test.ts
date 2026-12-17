import { describe, expect, it } from 'vitest';
import { PROTOCOL_VERSION, parseClientMessage, safeParseClientMessage } from './index.js';

describe('protocol', () => {
  it('exports a protocol version', () => {
    expect(PROTOCOL_VERSION).toBe(2);
  });

  it('parses a valid move message', () => {
    const message = parseClientMessage(
      JSON.stringify({
        type: 'move',
        routeId: 'route-a',
        seq: 2,
        from: { x: 1, y: 2 },
        to: { x: 2, y: 2 },
      }),
    );
    expect(message).toEqual({
      type: 'move',
      routeId: 'route-a',
      seq: 2,
      from: { x: 1, y: 2 },
      to: { x: 2, y: 2 },
    });
  });

  it('parses a queue cancellation request', () => {
    expect(parseClientMessage(JSON.stringify({ type: 'cancelMoves' }))).toEqual({ type: 'cancelMoves' });
  });

  it('rejects malformed messages', () => {
    expect(safeParseClientMessage('not json').success).toBe(false);
    expect(safeParseClientMessage(JSON.stringify({ type: 'move', routeId: 'r', seq: 1, from: { x: -1, y: 0 }, to: { x: 0, y: 0 } })).success).toBe(false);
    expect(safeParseClientMessage(JSON.stringify({ type: 'move', from: { x: 0, y: 0 }, to: { x: 1, y: 0 } })).success).toBe(false);
    expect(safeParseClientMessage(JSON.stringify({ type: 'move', routeId: 'r', seq: 0, from: { x: 0, y: 0 }, to: { x: 1, y: 0 } })).success).toBe(false);
    expect(safeParseClientMessage(JSON.stringify({ type: 'chat', text: '' })).success).toBe(false);
  });
});
