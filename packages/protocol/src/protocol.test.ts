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
  type RatingLeaderboardEntry,
  type RoomState,
  type ServerToClientMessage,
} from './index.js';

describe('protocol v4', () => {
  it('exports protocol version 4 and the official-style speed steps', () => {
    expect(PROTOCOL_VERSION).toBe(4);
    expect([...ROOM_SPEED_OPTIONS]).toEqual([0.25, 0.5, 0.75, 1, 1.5, 2, 3, 4]);
  });

  it('keeps room settings separate from identity and exposes the 70% vote threshold', () => {
    const state: RoomState = {
      id: 'ABCD',
      phase: 'waiting',
      rated: true,
      createdAt: 1_000,
      startedAt: null,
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
        hideMountainsCities: false,
      },
      mapId: null,
      mapName: null,
      players: [],
      votes: { voted: 0, required: 11, total: 16 },
      countdownRemainingMs: null,
      canStart: false,
    };
    expect('name' in state).toBe(false);
    expect(state.tickMs).toBe(67);
    expect(state.baseTickMs).toBe(200);
    expect(state.settings.speed).toBe(3);
    expect(state.settings.hideMountainsCities).toBe(false);
    expect(state.votes.required).toBe(11);
    expect(state.countdownRemainingMs).toBeNull();
    expect(state.rated).toBe(true);
  });

  it('types v4 match, ranking, replay timeline, and snapshot messages', () => {
    const started: Extract<ServerToClientMessage, { type: 'gameStarted' }> = {
      type: 'gameStarted',
      roomId: 'ABCD',
      tick: 0,
      width: 8,
      height: 8,
      preset: false,
      rated: true,
      players: [],
    };
    const ended: Extract<ServerToClientMessage, { type: 'gameEnded' }> = {
      type: 'gameEnded',
      winnerId: 1,
      winnerName: 'Alpha',
      tick: 42,
      reason: 'throneCaptured',
      rated: true,
      ranking: [
        {
          playerId: 1,
          userId: 10,
          username: 'Alpha',
          ratingBefore: 0,
          ratingAfter: 1,
          ratingDelta: 1,
          rank: 1,
          kills: 1,
          deathTick: null,
        },
      ],
    };
    const timeline: Extract<ServerToClientMessage, { type: 'replayTimeline' }> = {
      type: 'replayTimeline',
      entries: [
        {
          snapshotId: 'snap-1',
          tick: 42,
          kind: 'elimination',
          playerId: 2,
          killerId: 1,
          deathTick: 42,
          kills: 0,
          reason: 'throneCaptured',
        },
        { snapshotId: 'final', tick: 42, kind: 'final', playerId: 1, kills: 1 },
      ],
    };
    const snapshot: Extract<ServerToClientMessage, { type: 'replaySnapshot' }> = {
      type: 'replaySnapshot',
      snapshotId: 'snap-1',
      tick: 41,
      view: {
        width: 1,
        height: 1,
        terrain: [1],
        owner: [0],
        army: [0],
        visible: [1],
      },
    };
    expect(started.rated).toBe(true);
    expect(ended.ranking[0]?.ratingDelta).toBe(1);
    expect(timeline.entries[0]?.deathTick).toBe(42);
    expect(snapshot.tick).toBe(41);
  });

  it('types the public rating leaderboard entry', () => {
    const entry: RatingLeaderboardEntry = {
      rank: 1,
      userId: 7,
      username: 'Alpha',
      rating: 1.25,
      games: 3,
      wins: 2,
    };
    expect(entry).toMatchObject({
      rank: 1,
      userId: 7,
      username: 'Alpha',
      rating: 1.25,
      games: 3,
      wins: 2,
    });
    expect(Object.keys(entry).sort()).toEqual([
      'games',
      'rank',
      'rating',
      'userId',
      'username',
      'wins',
    ]);
  });

  it('parses room control messages without v3 identity fields', () => {
    expect(parseClientMessage(JSON.stringify({ type: 'createRoom' }))).toEqual({ type: 'createRoom' });
    expect(parseClientMessage(JSON.stringify({ type: 'joinRoom', roomId: 'ABCD' }))).toEqual({
      type: 'joinRoom',
      roomId: 'ABCD',
    });
    expect(parseClientMessage(JSON.stringify({ type: 'watchRoom', roomId: 'WXYZ' }))).toEqual({
      type: 'watchRoom',
      roomId: 'WXYZ',
    });
    expect(
      parseClientMessage(JSON.stringify({ type: 'transferHost', playerId: 2 })),
    ).toEqual({ type: 'transferHost', playerId: 2 });
    expect(parseClientMessage(JSON.stringify({ type: 'setRoomRated', rated: false }))).toEqual({
      type: 'setRoomRated',
      rated: false,
    });
    expect(
      parseClientMessage(JSON.stringify({ type: 'getReplaySnapshot', snapshotId: 'snap-1' })),
    ).toEqual({ type: 'getReplaySnapshot', snapshotId: 'snap-1' });
    expect(parseClientMessage(JSON.stringify({ type: 'focus', x: 4, y: 9 }))).toEqual({
      type: 'focus',
      x: 4,
      y: 9,
    });

    expect(
      safeParseClientMessage(JSON.stringify({ type: 'joinRoom', roomId: 'AB' })).success,
    ).toBe(false);
    expect(
      safeParseClientMessage(JSON.stringify({ type: 'watchRoom', roomId: 'AB' })).success,
    ).toBe(false);
    expect(
      safeParseClientMessage(JSON.stringify({ type: 'transferHost', playerId: 0 })).success,
    ).toBe(false);
    expect(
      safeParseClientMessage(JSON.stringify({ type: 'setRoomRated', rated: 'yes' })).success,
    ).toBe(false);
    expect(
      safeParseClientMessage(JSON.stringify({ type: 'getReplaySnapshot', snapshotId: '' })).success,
    ).toBe(false);
    expect(
      safeParseClientMessage(JSON.stringify({ type: 'focus', x: -1, y: 0 })).success,
    ).toBe(false);
    expect(
      safeParseClientMessage(JSON.stringify({ type: 'focus', x: 0, y: 1.5 })).success,
    ).toBe(false);
  });

  it('rejects retired v3 hello/startGame messages and room names at the protocol boundary', () => {
    expect(safeParseClientMessage(JSON.stringify({ type: 'hello', nickname: 'A' })).success).toBe(false);
    expect(safeParseClientMessage(JSON.stringify({ type: 'startGame' })).success).toBe(false);
    // Unknown keys are stripped; room identity is only the server-issued code.
    expect(parseClientMessage(JSON.stringify({ type: 'createRoom', name: 'ignored' }))).toEqual({
      type: 'createRoom',
    });
    expect(
      parseClientMessage(JSON.stringify({ type: 'joinRoom', roomId: 'ABCD', token: 'old-token' })),
    ).toEqual({ type: 'joinRoom', roomId: 'ABCD' });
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
    expect(safeParseClientMessage(JSON.stringify({ type: 'setRoomMap', mapId: null })).success).toBe(true);
    expect(
      safeParseClientMessage(JSON.stringify({ type: 'setRoomMap', mapId: 'MABCDEF' })).success,
    ).toBe(true);
    expect(safeParseClientMessage(JSON.stringify({ type: 'setRoomMap' })).success).toBe(false);
    const update = safeParseClientMessage(
      JSON.stringify({
        type: 'updateRoomSettings',
        settings: {
          speed: 0.25,
          width: 4,
          height: 128,
          mountainRatio: 0.4,
          hideMountainsCities: true,
        },
      }),
    );
    expect(update.success).toBe(true);
    if (update.success) {
      expect((update.data as { settings: { hideMountainsCities?: boolean } }).settings.hideMountainsCities).toBe(
        true,
      );
    }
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
    expect(
      safeParseClientMessage(
        JSON.stringify({
          type: 'updateRoomSettings',
          settings: { hideMountainsCities: 'yes' },
        }),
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
