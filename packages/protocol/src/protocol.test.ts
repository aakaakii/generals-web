import { describe, expect, it } from 'vitest';
import {
  PROTOCOL_VERSION,
  ROOM_SPEED_OPTIONS,
  decodeCityArmies,
  decodeTileGrid,
  encodeCityArmies,
  encodeTileGrid,
  parseClientMessage,
  safeParseClientMessage,
  type RoomState,
  type ServerToClientMessage,
} from './index.js';

describe('protocol', () => {
  it('exports protocol version 3 and the official-style speed steps', () => {
    expect(PROTOCOL_VERSION).toBe(3);
    expect([...ROOM_SPEED_OPTIONS]).toEqual([0.25, 0.5, 0.75, 1, 1.5, 2, 3, 4]);
  });

  it('keeps the room base tick separate from the speed-adjusted effective tick', () => {
    const state: RoomState = {
      id: 'ABCD',
      name: '示例房间',
      phase: 'waiting',
      hostId: 1,
      maxPlayers: 16,
      tickMs: 67,
      baseTickMs: 200,
      settings: {
        speed: 3,
        width: 50,
        height: 50,
        mountainRatio: 0.1,
        cityRatio: 0.1,
      },
      mapId: null,
      mapName: null,
      players: [],
      votes: { voted: 0, total: 0 },
      canStart: false,
    };
    expect(state.tickMs).toBe(67);
    expect(state.baseTickMs).toBe(200);
    expect(state.settings.speed).toBe(3);
  });

  it('marks gameStarted with preset so preset-map clients can fit the whole board', () => {
    const random: Extract<ServerToClientMessage, { type: 'gameStarted' }> = {
      type: 'gameStarted',
      roomId: 'ABCD',
      tick: 0,
      width: 8,
      height: 8,
      preset: false,
      players: [],
    };
    const preset: Extract<ServerToClientMessage, { type: 'gameStarted' }> = {
      ...random,
      width: 12,
      height: 9,
      preset: true,
    };
    expect(random.preset).toBe(false);
    expect(preset.preset).toBe(true);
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

  it('parses optional split moves and deleteMap requests', () => {
    const splitMove = parseClientMessage(
      JSON.stringify({
        type: 'move',
        routeId: 'route-split',
        seq: 1,
        from: { x: 1, y: 2 },
        to: { x: 2, y: 2 },
        split: true,
      }),
    );
    expect(splitMove).toMatchObject({ type: 'move', routeId: 'route-split', split: true });
    expect(
      safeParseClientMessage(
        JSON.stringify({
          type: 'move',
          routeId: 'route-bad-split',
          seq: 1,
          from: { x: 0, y: 0 },
          to: { x: 1, y: 0 },
          split: 'yes',
        }),
      ).success,
    ).toBe(false);

    expect(parseClientMessage(JSON.stringify({ type: 'deleteMap', id: ' MABCDEF ' }))).toEqual({
      type: 'deleteMap',
      id: 'MABCDEF',
    });
    expect(safeParseClientMessage(JSON.stringify({ type: 'deleteMap', id: '' })).success).toBe(false);
    expect(safeParseClientMessage(JSON.stringify({ type: 'deleteMap' })).success).toBe(false);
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

  it('validates map publication limits and message shapes', () => {
    const valid = {
      type: 'publishMap',
      name: '  四角王城  ',
      width: 128,
      height: 128,
      tiles: 'A'.repeat(30_000),
      cityArmies: 'B'.repeat(60_000),
      baseColors: 'C'.repeat(30_000),
    };
    const parsed = parseClientMessage(JSON.stringify(valid));
    expect(parsed.type).toBe('publishMap');
    if (parsed.type === 'publishMap') expect(parsed.name).toBe('四角王城');

    const rejects = [
      { ...valid, name: '   ' },
      { ...valid, name: 'x'.repeat(33) },
      { ...valid, width: 3 },
      { ...valid, width: 129 },
      { ...valid, width: 4.5 },
      { ...valid, height: 3 },
      { ...valid, tiles: '' },
      { ...valid, tiles: 'A'.repeat(30_001) },
      { ...valid, cityArmies: 'B'.repeat(60_001) },
      { ...valid, baseColors: 'C'.repeat(30_001) },
    ];
    for (const candidate of rejects) {
      expect(safeParseClientMessage(JSON.stringify(candidate)).success).toBe(false);
    }
    expect(
      safeParseClientMessage(
        JSON.stringify({ type: 'publishMap', name: 'ok', width: 4, height: 4, tiles: 'AAAA' }),
      ).success,
    ).toBe(true);

    expect(safeParseClientMessage(JSON.stringify({ type: 'listMaps' })).success).toBe(true);
    expect(safeParseClientMessage(JSON.stringify({ type: 'getMap', id: 'MABCDEF' })).success).toBe(true);
    expect(safeParseClientMessage(JSON.stringify({ type: 'getMap', id: '' })).success).toBe(false);
    expect(safeParseClientMessage(JSON.stringify({ type: 'setRoomMap', mapId: null })).success).toBe(
      true,
    );
    expect(
      safeParseClientMessage(JSON.stringify({ type: 'setRoomMap', mapId: 'MABCDEF' })).success,
    ).toBe(true);
    expect(safeParseClientMessage(JSON.stringify({ type: 'setRoomMap' })).success).toBe(false);
    const update = safeParseClientMessage(
      JSON.stringify({
        type: 'updateRoomSettings',
        settings: { speed: 0.25, width: 4, height: 128, mountainRatio: 0.4 },
      }),
    );
    expect(update.success).toBe(true);
    // Range/whitelist checks belong to Room.updateSettings (INVALID_SETTING);
    // removed settings such as maxPlayers and other unknown keys must survive
    // parsing so the room can reject them instead of silently dropping them.
    const withUnknown = safeParseClientMessage(
      JSON.stringify({ type: 'updateRoomSettings', settings: { speed: 3, maxPlayers: 16, hack: 1 } }),
    );
    expect(withUnknown.success).toBe(true);
    if (withUnknown.success) {
      expect((withUnknown.data as { settings: Record<string, unknown> }).settings).toMatchObject({
        speed: 3,
        maxPlayers: 16,
        hack: 1,
      });
    }
    expect(
      safeParseClientMessage(
        JSON.stringify({ type: 'updateRoomSettings', settings: { speed: 'fast' } }),
      ).success,
    ).toBe(false);
  });
});

describe('map grid codecs', () => {
  it('packs two 4-bit tiles per byte with the even cell in the low nibble', () => {
    const tiles = new Uint8Array([1, 2, 3, 4, 5]);
    expect(encodeTileGrid(tiles)).toBe('IUMF');
    expect(Array.from(decodeTileGrid('IUMF', 5))).toEqual([1, 2, 3, 4, 5]);
    expect(Array.from(decodeTileGrid('AQ==', 1))).toEqual([1]);
  });

  it('round-trips a full 128x128 map within protocol limits', () => {
    const cells = 128 * 128;
    const terrain = new Uint8Array(cells);
    for (let i = 0; i < cells; i += 1) terrain[i] = (i % 5) + 1;
    const encoded = encodeTileGrid(terrain);
    expect(encoded.length).toBeLessThanOrEqual(30_000);
    expect(encoded.length).toBe(10_924);
    const decoded = decodeTileGrid(encoded, cells);
    expect(decoded).toBeInstanceOf(Uint8Array);
    expect(Array.from(decoded)).toEqual(Array.from(terrain));
  });

  it('rejects malformed tile payloads', () => {
    expect(() => decodeTileGrid('!!!', 5)).toThrow();
    expect(() => decodeTileGrid('AAAAAAAA', 5)).toThrow(/长度不符/);
    expect(() => decodeTileGrid('AQA', 1)).toThrow(/base64/);
    expect(() => encodeTileGrid(new Uint8Array([16]))).toThrow(/4 位/);
  });

  it('encodes initial armies as little-endian signed int16 and treats all-zero as empty', () => {
    expect(encodeCityArmies(new Int32Array([1]))).toBe('AQA=');
    expect(encodeCityArmies(new Int32Array([9999]))).toBe('Dyc=');
    expect(encodeCityArmies(new Int32Array([258]))).toBe('AgE=');
    // Negative values use two's complement little-endian int16.
    expect(encodeCityArmies(new Int32Array([-1]))).toBe('//8=');
    expect(encodeCityArmies(new Int32Array([-258]))).toBe('/v4=');
    expect(encodeCityArmies(new Int32Array([-9999]))).toBe('8dg=');
    expect(Array.from(decodeCityArmies('AQA=', 1)!)).toEqual([1]);
    expect(Array.from(decodeCityArmies('Dyc=', 1)!)).toEqual([9999]);
    expect(Array.from(decodeCityArmies('AgE=', 1)!)).toEqual([258]);
    expect(Array.from(decodeCityArmies('//8=', 1)!)).toEqual([-1]);
    expect(Array.from(decodeCityArmies('/v4=', 1)!)).toEqual([-258]);
    expect(Array.from(decodeCityArmies('8dg=', 1)!)).toEqual([-9999]);
    expect(Array.from(decodeCityArmies(encodeCityArmies(new Int32Array([-9999, -3, 0, 7, 9999])), 5)!)).toEqual([
      -9999, -3, 0, 7, 9999,
    ]);
    // Legacy uint16 payloads only held 0..9999, so their decoding is unchanged.
    for (const legacy of [1, 258, 9999]) {
      expect(Array.from(decodeCityArmies(encodeCityArmies(new Int32Array([legacy])), 1)!)).toEqual([
        legacy,
      ]);
    }

    expect(encodeCityArmies(new Int32Array([0, 0, 0]))).toBe('');
    expect(decodeCityArmies('', 3)).toBeUndefined();
    expect(decodeCityArmies('   ', 3)).toBeUndefined();
    expect(decodeCityArmies(undefined, 3)).toBeUndefined();

    const cells = 128 * 128;
    const armies = new Int32Array(cells);
    for (let i = 0; i < cells; i += 1) {
      armies[i] = i % 7 === 0 ? 9999 : i % 11 === 0 ? -9999 : i % 97 - 48;
    }
    const encoded = encodeCityArmies(armies);
    expect(encoded.length).toBe(43_692);
    expect(encoded.length).toBeLessThanOrEqual(60_000);
    expect(Array.from(decodeCityArmies(encoded, cells)!)).toEqual(Array.from(armies));
  });

  it('rejects out-of-range or malformed initial army data', () => {
    expect(() => encodeCityArmies(new Int32Array([-10_000]))).toThrow(/-9999/);
    expect(() => encodeCityArmies(new Int32Array([10_000]))).toThrow(/-9999/);
    expect(() => encodeCityArmies(new Int32Array([65_535]))).toThrow(/-9999/);
    // encode accepts the inclusive bounds.
    expect(Array.from(decodeCityArmies(encodeCityArmies(new Int32Array([-9999])), 1)!)).toEqual([-9999]);
    expect(Array.from(decodeCityArmies(encodeCityArmies(new Int32Array([9999])), 1)!)).toEqual([9999]);
    // Decode sign-extends raw int16 values; values outside the -9999..9999
    // contract are rejected even though they fit in an int16.
    expect(() => decodeCityArmies('ECc=', 1)).toThrow(/-9999/); // 10000
    expect(() => decodeCityArmies('8Ng=', 1)).toThrow(/-9999/); // -10000
    expect(() => decodeCityArmies('AQA=', 2)).toThrow(/长度不符/);
    expect(() => decodeCityArmies('@@@=', 1)).toThrow();
  });
});
