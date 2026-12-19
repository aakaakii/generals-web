import { describe, expect, it } from 'vitest';
import { WebSocket } from 'ws';
import {
  DEFAULT_GAME_CONFIG,
  TileType,
  applyDiffs,
  createFullView,
  createViews,
  getBasePosition,
  tileIndex,
  type GameConfig,
  type GameState,
  type Position,
  type ViewState,
} from '@generals/game-core';
import {
  ROOM_SPEED_OPTIONS,
  encodeCityArmies,
  encodeTileGrid,
  type RoomSettings,
  type ServerToClientMessage,
} from '@generals/protocol';
import { MapStore } from './mapStore.js';
import { PLAYER_COLORS } from './config.js';
import { RoomError, type Room } from './room.js';
import { RoomManager } from './roomManager.js';
import type { Session } from './session.js';

const BASE_CONFIG: GameConfig = {
  ...DEFAULT_GAME_CONFIG,
  width: 8,
  height: 8,
  tickMs: 60_000,
  maxPlayers: 4,
  mountainRatio: 0,
  cityRatio: 0,
};

let sessionCounter = 0;

function fakeSession(
  socket: WebSocket,
  username: string,
  rating = 0,
  userId?: number,
): Session {
  sessionCounter += 1;
  return {
    id: `session-${sessionCounter}`,
    user: {
      id: userId ?? sessionCounter,
      username,
      role: 'user',
      rating,
      createdAt: 1,
    },
    socket,
    roomId: null,
    playerId: null,
  };
}

function captureSocket(sent: ServerToClientMessage[]): WebSocket {
  return {
    readyState: WebSocket.OPEN,
    send(raw: unknown) {
      sent.push(JSON.parse(String(raw)) as ServerToClientMessage);
    },
    close() {},
    terminate() {},
  } as unknown as WebSocket;
}

interface Harness {
  manager: RoomManager;
  room: Room;
  config: GameConfig;
  sessions: Session[];
  sent: ServerToClientMessage[][];
}

function harness(
  count = 2,
  options: { config?: Partial<GameConfig>; mapStore?: MapStore; countdownMs?: number } = {},
): Harness {
  const config = { ...BASE_CONFIG, ...options.config };
  const manager = new RoomManager(
    config,
    1000,
    options.mapStore ?? new MapStore(null),
    undefined,
    options.countdownMs ?? 0,
  );
  const sessions: Session[] = [];
  const sent: ServerToClientMessage[][] = [];
  const room = manager.createRoom();
  for (let i = 0; i < count; i += 1) {
    const outgoing: ServerToClientMessage[] = [];
    sent.push(outgoing);
    const session = fakeSession(captureSocket(outgoing), `P${i + 1}`);
    sessions.push(session);
    manager.joinRoom(room.id, session);
  }
  return { manager, room, config, sessions, sent };
}

function expectRoomError(fn: () => unknown, code: string): RoomError {
  let caught: unknown;
  try {
    fn();
  } catch (error) {
    caught = error;
  }
  expect(caught).toBeInstanceOf(RoomError);
  expect((caught as RoomError).code).toBe(code);
  return caught as RoomError;
}

function getGame(room: Room): GameState {
  const game = (room as unknown as { game: GameState | null }).game;
  if (!game) throw new Error('room has no game');
  return game;
}

function getViews(room: Room): Map<number, ViewState> {
  return (room as unknown as { views: Map<number, ViewState> }).views;
}

function cloneView(view: ViewState): ViewState {
  return {
    width: view.width,
    height: view.height,
    terrain: Uint8Array.from(view.terrain),
    owner: Uint32Array.from(view.owner),
    army: Int32Array.from(view.army),
    visible: Uint8Array.from(view.visible),
  };
}

function tickMessages(messages: ServerToClientMessage[]) {
  return messages.filter(
    (message): message is Extract<ServerToClientMessage, { type: 'tick' }> =>
      message.type === 'tick',
  );
}

describe('room settings', () => {
  it('derives writable RoomSettings and exposes fixed capacity from server config', () => {
    const { room, manager } = harness(2, {
      config: { width: 10, height: 9, tickMs: 40, maxPlayers: 6, mountainRatio: 0.15, cityRatio: 0.25 },
    });
    try {
      const state = room.state();
      expect(state.settings).toEqual({
        speed: 1,
        width: 10,
        height: 9,
        mountainRatio: 0.15,
        cityRatio: 0.25,
        hideMountainsCities: false,
      });
      expect(state.countdownRemainingMs).toBeNull();
      expect(state.maxPlayers).toBe(6);
      expect(state.tickMs).toBe(40);
      expect(state.baseTickMs).toBe(40);
      expect(state.mapId).toBeNull();
      expect(state.mapName).toBeNull();
      expect(state.players.every((player) => player.spectating === false)).toBe(true);
      expect(room.summary()).toMatchObject({ maxPlayers: 6, mapName: null });
    } finally {
      manager.destroyAll();
    }
  });

  it('publishes nameless rooms with usernames and ratings in the lobby roster', () => {
    const manager = new RoomManager(BASE_CONFIG, 1000, undefined, undefined, 0);
    const first = fakeSession(captureSocket([]), 'Alpha', 3.25);
    const second = fakeSession(captureSocket([]), 'Beta', 0);
    const room = manager.createRoom();
    manager.joinRoom(room.id, first);
    manager.joinRoom(room.id, second);
    try {
      const summary = room.summary();
      const state = room.state();
      expect('name' in summary).toBe(false);
      expect('name' in state).toBe(false);
      expect(summary).toMatchObject({ id: room.id, phase: 'waiting', rated: true, playerCount: 2 });
      expect(summary.hostName).toBe('Alpha');
      expect(summary.players.map((player) => ({
        username: player.username,
        rating: player.rating,
        isHost: player.isHost,
      }))).toEqual([
        { username: 'Alpha', rating: 3.25, isHost: true },
        { username: 'Beta', rating: 0, isHost: false },
      ]);
      expect(manager.listRooms()[0]).toEqual(summary);
    } finally {
      manager.destroyAll();
    }
  });

  it('requires ceil(70%) votes and at least two players before auto-starting', () => {
    for (const count of [2, 3, 4, 5, 6, 10, 16]) {
      const { room, sessions, manager } = harness(count, {
        config: { maxPlayers: count, width: 16, height: 16 },
      });
      try {
        const required = Math.ceil(count * 0.7);
        expect(room.state().votes.required).toBe(required);
        for (const session of sessions.slice(0, required - 1)) {
          room.setVote(session.playerId!, true);
        }
        expect(room.phase).toBe('waiting');
        room.setVote(sessions[required - 1]!.playerId!, true);
        expect(room.phase).toBe('playing');
      } finally {
        manager.destroyAll();
      }
    }

    const solo = harness(1);
    try {
      solo.room.setVote(solo.sessions[0]!.playerId!, true);
      expect(solo.room.phase).toBe('waiting');
      expect(solo.room.state().votes).toMatchObject({ voted: 1, required: 1, total: 1 });
      expect(solo.room.state().canStart).toBe(false);
    } finally {
      solo.manager.destroyAll();
    }
  });

  it('allows only the host to transfer ownership or change rated status, clearing votes on rated changes', () => {
    const { room, sessions, manager } = harness(3);
    try {
      const hostId = sessions[0]!.playerId!;
      const guestId = sessions[1]!.playerId!;
      const thirdId = sessions[2]!.playerId!;

      room.setVote(hostId, true);
      room.setVote(guestId, true);
      expect(room.state().votes.voted).toBe(2);
      expectRoomError(() => room.setRated(guestId, false), 'NOT_HOST');
      expectRoomError(() => room.transferHost(guestId, thirdId), 'NOT_HOST');
      expectRoomError(() => room.transferHost(hostId, 99), 'PLAYER_NOT_FOUND');

      room.setRated(hostId, false);
      expect(room.state().rated).toBe(false);
      expect(room.state().votes.voted).toBe(0);

      room.setVote(hostId, true);
      room.transferHost(hostId, guestId);
      expect(room.state().hostId).toBe(guestId);
      expect(room.summary().hostName).toBe('P2');
      expect(room.state().players.find((player) => player.id === hostId)?.isHost).toBe(false);
      expect(room.state().players.find((player) => player.id === guestId)?.isHost).toBe(true);
      expectRoomError(() => room.transferHost(hostId, thirdId), 'NOT_HOST');

      room.setRated(guestId, true);
      expect(room.state().rated).toBe(true);
      expect(room.state().votes.voted).toBe(0);

      room.disconnect(thirdId, sessions[2]!.socket);
      expectRoomError(() => room.transferHost(guestId, thirdId), 'PLAYER_OFFLINE');
    } finally {
      manager.destroyAll();
    }
  });

  it('adds an in-progress watcher as a full-map spectator and rejects watching a waiting room', () => {
    const { room, sessions, sent, manager } = harness(2);
    try {
      const watcher = fakeSession(captureSocket([]), 'Watcher');
      expectRoomError(() => manager.watchRoom(room.id, watcher), 'ROOM_NOT_PLAYING');
      expect(watcher.roomId).toBeNull();

      room.setVote(sessions[0]!.playerId!, true);
      room.setVote(sessions[1]!.playerId!, true);
      expect(room.phase).toBe('playing');
      sent.forEach((outgoing) => outgoing.splice(0));

      const watcherSent: ServerToClientMessage[] = [];
      watcher.socket = captureSocket(watcherSent);
      manager.watchRoom(room.id, watcher);
      expect(watcher.roomId).toBe(room.id);
      expect(watcher.playerId).toBeNull();
      expect(watcherSent.find((message) => message.type === 'joined')).toMatchObject({
        type: 'joined',
        roomId: room.id,
        role: 'spectator',
        playerId: null,
      });
      const started = watcherSent.find((message) => message.type === 'gameStarted');
      expect(started?.type === 'gameStarted' && started.rated).toBe(true);
      const snapshot = watcherSent.find((message) => message.type === 'snapshot');
      if (!snapshot || snapshot.type !== 'snapshot') throw new Error('Missing spectator snapshot');
      expect(snapshot.view.visible.every((value) => value === 1)).toBe(true);
      expect(watcherSent.some((message) => message.type === 'replayTimeline')).toBe(true);

      // A spectate join is only a baseline; subsequent world changes must be
      // pushed to the non-seated watcher as sparse full-map diffs.
      const game = getGame(room);
      game.army[0] = game.army[0]! + 7;
      game.tick += 1;
      watcherSent.length = 0;
      const hidden = room as unknown as {
        buildViews(): Map<number, ViewState>;
        publishGameEvents(events: unknown[], views: Map<number, ViewState>): void;
      };
      hidden.publishGameEvents([], hidden.buildViews());
      const spectatorTicks = tickMessages(watcherSent);
      expect(spectatorTicks).toHaveLength(1);
      expect(spectatorTicks[0]!.tick).toBe(game.tick);
      expect(spectatorTicks[0]!.diffs.length).toBeGreaterThan(0);

      manager.leaveSession(watcher);
      expect(watcher.roomId).toBeNull();
      expect(room.isEmpty()).toBe(false);
    } finally {
      manager.destroyAll();
    }
  });

  it('assigns a distinct color to each of 16 seats when maxPlayers is 16', () => {
    const { room, sessions, manager } = harness(16, { config: { maxPlayers: 16 } });
    try {
      expect(PLAYER_COLORS).toHaveLength(16);
      expect(new Set(PLAYER_COLORS).size).toBe(16);
      expect(sessions.map((session) => session.playerId)).toEqual(
        Array.from({ length: 16 }, (_, index) => index + 1),
      );
      const colors = sessions.map((session) => room.players.get(session.playerId!)!.color);
      expect(colors).toEqual([...PLAYER_COLORS]);
      expect(new Set(colors).size).toBe(16);
      const summaries = room.state().players;
      expect(summaries).toHaveLength(16);
      expect(new Set(summaries.map((player) => player.color)).size).toBe(16);
      expect(room.state().maxPlayers).toBe(16);
      expectRoomError(
        () => manager.joinRoom(room.id, fakeSession(captureSocket([]), 'Seat17')),
        'ROOM_FULL',
      );
    } finally {
      manager.destroyAll();
    }
  });

  it('accepts only host changes while waiting, enforces ranges, and resets ready votes', () => {
    const { room, sessions, sent, manager } = harness();
    try {
      const hostId = sessions[0].playerId!;
      const guestId = sessions[1].playerId!;
      const original = room.state().settings;

      expectRoomError(() => room.updateSettings(guestId, { speed: 2 }), 'NOT_HOST');
      expect(room.state().settings).toEqual(original);

      const invalid: Array<Partial<RoomSettings>> = [
        { speed: 0 },
        { speed: 0.25 + 0.1 }, // 0.35 is not one of the eight steps
        { speed: 5 },
        { maxPlayers: 3 } as unknown as Partial<RoomSettings>,
        { width: 3 },
        { width: 129 },
        { width: 8.5 },
        { height: 3 },
        { height: 129 },
        { height: 8.5 },
        { mountainRatio: -0.01 },
        { mountainRatio: 0.41 },
        { cityRatio: -0.1 },
        { cityRatio: 0.41 },
        { mountainRatio: 0.4, cityRatio: 0.3 },
        { hideMountainsCities: 'yes' } as unknown as Partial<RoomSettings>,
        { startingArmy: 10 } as unknown as Partial<RoomSettings>,
        { oceanRatio: 0.1 } as unknown as Partial<RoomSettings>,
      ];
      for (const patch of invalid) {
        let failure: unknown;
        try {
          room.updateSettings(hostId, patch);
        } catch (error) {
          failure = error;
        }
        if (!(failure instanceof RoomError) || failure.code !== 'INVALID_SETTING') {
          throw new Error(`invalid patch was not rejected: ${JSON.stringify(patch)} (${String(failure)})`);
        }
        expect(room.state().settings).toEqual(original);
      }

      room.setVote(hostId, true);
      expect(room.state().votes.voted).toBe(1);
      sent[0].length = 0;
      sent[1].length = 0;
      room.updateSettings(hostId, {
        speed: 4,
        width: 4,
        height: 128,
        mountainRatio: 0.2,
        cityRatio: 0.3,
        hideMountainsCities: true,
      });
      const state = room.state();
      expect(state.settings).toEqual({
        speed: 4,
        width: 4,
        height: 128,
        mountainRatio: 0.2,
        cityRatio: 0.3,
        hideMountainsCities: true,
      });
      expect(state.tickMs).toBe(15_000);
      expect(state.baseTickMs).toBe(60_000);
      expect(state.maxPlayers).toBe(BASE_CONFIG.maxPlayers);
      expect(state.votes.voted).toBe(0);
      expect(state.players.every((player) => !player.voted)).toBe(true);
      expect(room.summary().maxPlayers).toBe(BASE_CONFIG.maxPlayers);
      for (const outgoing of sent) {
        const roomState = outgoing.find((message) => message.type === 'roomState');
        expect(roomState?.type).toBe('roomState');
        if (roomState?.type === 'roomState') {
          expect(roomState.room.settings.speed).toBe(4);
          expect(roomState.room.votes.voted).toBe(0);
        }
      }
      // Validating the combined state: 0.4 + 0.4 > 0.6 is rejected even
      // though each field alone is in range.
      expectRoomError(
        () => room.updateSettings(hostId, { mountainRatio: 0.4, cityRatio: 0.4 }),
        'INVALID_SETTING',
      );
    } finally {
      manager.destroyAll();
    }
  });

  it('maps all eight official-style speed steps to effective tickMs and the 20ms floor', () => {
    const { room, sessions, manager } = harness(2, { config: { tickMs: 40 } });
    try {
      const hostId = sessions[0].playerId!;
      const expected: Record<string, number> = {
        '0.25': 160,
        '0.5': 80,
        '0.75': 53,
        '1': 40,
        '1.5': 27,
        '2': 20,
        '3': 20,
        '4': 20,
      };
      expect(Object.keys(expected).map(Number).sort((a, b) => a - b)).toEqual([
        ...ROOM_SPEED_OPTIONS,
      ]);
      for (const speed of ROOM_SPEED_OPTIONS) {
        room.updateSettings(hostId, { speed });
        expect(room.state().tickMs).toBe(expected[String(speed)]);
        expect(room.state().baseTickMs).toBe(40);
        expect(room.state().settings.speed).toBe(speed);
      }
    } finally {
      manager.destroyAll();
    }
  });

  it('derives the default 500 ms base speed table (round to nearest ms)', () => {
    const { room, sessions, manager } = harness(2, { config: { tickMs: 500 } });
    try {
      const hostId = sessions[0].playerId!;
      const expected: Record<string, number> = {
        '0.25': 2000,
        '0.5': 1000,
        '0.75': 667,
        '1': 500,
        '1.5': 333,
        '2': 250,
        '3': 167,
        '4': 125,
      };
      expect(Object.keys(expected).map(Number).sort((a, b) => a - b)).toEqual([
        ...ROOM_SPEED_OPTIONS,
      ]);
      for (const speed of ROOM_SPEED_OPTIONS) {
        room.updateSettings(hostId, { speed });
        expect(room.state().tickMs).toBe(expected[String(speed)]);
        expect(room.state().baseTickMs).toBe(500);
        expect(room.state().settings.speed).toBe(speed);
      }
    } finally {
      manager.destroyAll();
    }
  });

  it('uses fixed server capacity for joins and rejects host attempts to change it', () => {
    const { room, sessions, manager } = harness(2, { config: { maxPlayers: 3 } });
    try {
      const hostId = sessions[0].playerId!;
      expect(room.state().maxPlayers).toBe(3);
      expect(room.summary().maxPlayers).toBe(3);
      expect(room.isOpenForJoin()).toBe(true);

      expectRoomError(
        () => room.updateSettings(hostId, { maxPlayers: 4 } as unknown as Partial<RoomSettings>),
        'INVALID_SETTING',
      );
      expect(room.state().maxPlayers).toBe(3);
      expect(room.state().settings).not.toHaveProperty('maxPlayers');

      const extra = fakeSession(captureSocket([]), 'Extra');
      manager.joinRoom(room.id, extra);
      expect(extra.playerId).toBe(3);
      expect(room.state().maxPlayers).toBe(3);
      expect(room.summary().maxPlayers).toBe(3);
      expect(room.isOpenForJoin()).toBe(false);
      expectRoomError(
        () => manager.joinRoom(room.id, fakeSession(captureSocket([]), 'Overflow')),
        'ROOM_FULL',
      );
    } finally {
      manager.destroyAll();
    }
  });

  it('starts random maps with the chosen size/speed and locks settings during play', () => {
    const { room, sessions, sent, manager } = harness();
    try {
      const hostId = sessions[0].playerId!;
      const guestId = sessions[1].playerId!;
      room.updateSettings(hostId, {
        speed: 2,
        width: 10,
        height: 9,
        mountainRatio: 0.05,
        cityRatio: 0.15,
      });
      sent.forEach((outgoing) => outgoing.splice(0));
      room.setVote(hostId, true);
      room.setVote(guestId, true);
      expect(room.phase).toBe('playing');
      const game = getGame(room);
      expect(game.width).toBe(10);
      expect(game.height).toBe(9);
      expect(game.config.tickMs).toBe(30_000);
      expect(game.config.mountainRatio).toBe(0.05);
      expect(game.config.cityRatio).toBe(0.15);
      expect(game.config.maxPlayers).toBe(BASE_CONFIG.maxPlayers);
      expect(room.state().tickMs).toBe(30_000);
      expect(room.state().baseTickMs).toBe(60_000);
      const started = sent[0].find((message) => message.type === 'gameStarted');
      expect(started?.type === 'gameStarted' && started.width).toBe(10);
      expect(started?.type === 'gameStarted' && started.height).toBe(9);
      expect(started?.type === 'gameStarted' && started.preset).toBe(false);
      const startedGuest = sent[1].find((message) => message.type === 'gameStarted');
      expect(startedGuest?.type === 'gameStarted' && startedGuest.preset).toBe(false);
      const snapshot = sent[0].find((message) => message.type === 'snapshot');
      expect(snapshot?.type === 'snapshot' && snapshot.view.terrain).toHaveLength(90);

      expectRoomError(() => room.updateSettings(hostId, { speed: 4 }), 'ROOM_NOT_WAITING');
      expectRoomError(() => room.setMap(hostId, null), 'ROOM_NOT_WAITING');
    } finally {
      manager.destroyAll();
    }
  });
});

describe('room map selection', () => {
  function simpleMap(store: MapStore, name = '预设测试图') {
    const terrain = new Uint8Array(4 * 4).fill(TileType.Empty);
    terrain[0] = TileType.Base;
    terrain[1] = TileType.Base;
    return store.publish({ name, width: 4, height: 4, tiles: encodeTileGrid(terrain) });
  }

  it('allows only the host to pick an existing map and resets ready votes', () => {
    const mapStore = new MapStore(null);
    const map = simpleMap(mapStore);
    const { room, sessions, manager } = harness(2, { mapStore });
    try {
      const hostId = sessions[0].playerId!;
      const guestId = sessions[1].playerId!;

      expectRoomError(() => room.setMap(guestId, map.id), 'NOT_HOST');
      expect(room.state().mapId).toBeNull();
      room.setMap(hostId, map.id);
      expect(room.state()).toMatchObject({ mapId: map.id, mapName: map.name });
      expect(room.mapId).toBe(map.id);
      expect(room.mapName).toBe(map.name);
      expect(room.summary().mapName).toBe(map.name);
      expect(room.phase).toBe('waiting');

      expectRoomError(() => room.setMap(hostId, 'MZZZZZZ'), 'MAP_NOT_FOUND');
      expect(room.state().mapId).toBe(map.id);

      room.setVote(hostId, true);
      expect(room.state().votes.voted).toBe(1);
      room.setMap(hostId, map.id);
      expect(room.state().votes.voted).toBe(0);
      expect(room.players.get(hostId)?.voted).toBe(false);
      expect(room.players.get(guestId)?.voted).toBe(false);

      room.setMap(hostId, null);
      expect(room.state().mapId).toBeNull();
      expect(room.state().mapName).toBeNull();
      expect(room.summary().mapName).toBeNull();
    } finally {
      manager.destroyAll();
    }
  });

  it('starts a preset map with its dimensions, armies, initial intel, and matching move bounds', () => {
    const mapStore = new MapStore(null);
    const width = 6;
    const height = 5;
    const terrain = new Uint8Array(width * height).fill(TileType.Empty);
    const armies = new Int32Array(width * height);
    const candidates: Position[] = [
      { x: 0, y: 0 },
      { x: 5, y: 0 },
      { x: 0, y: 4 },
      { x: 5, y: 4 },
    ];
    for (const candidate of candidates) {
      terrain[tileIndex(candidate.x, candidate.y, width)] = TileType.Base;
    }
    const cityIdx = tileIndex(2, 2, width);
    const oceanIdx = tileIndex(3, 2, width);
    terrain[cityIdx] = TileType.City;
    armies[cityIdx] = 55;
    terrain[oceanIdx] = TileType.Ocean;
    terrain[tileIndex(1, 3, width)] = TileType.Mountain;
    const map = mapStore.publish({
      name: '六乘五',
      width,
      height,
      tiles: encodeTileGrid(terrain),
      cityArmies: encodeCityArmies(armies),
    });
    const { room, sessions, sent, manager } = harness(2, { mapStore });
    try {
      const host = sessions[0];
      const guest = sessions[1];
      room.setMap(host.playerId!, map.id);
      sent.forEach((outgoing) => outgoing.splice(0));
      room.setVote(host.playerId!, true);
      room.setVote(guest.playerId!, true);
      expect(room.phase).toBe('playing');
      const game = getGame(room);
      expect(game.width).toBe(width);
      expect(game.height).toBe(height);
      expect(game.terrain).toHaveLength(30);
      expect(Array.from(game.terrain).filter((tile) => tile === TileType.Base)).toHaveLength(2);
      expect(game.owner[cityIdx]).toBe(0);
      expect(game.army[cityIdx]).toBe(55);
      expect(game.presetIntel?.cityArmy[cityIdx]).toBe(55);
      const started = sent[0].find((message) => message.type === 'gameStarted');
      expect(started?.type === 'gameStarted' && started.width).toBe(6);
      expect(started?.type === 'gameStarted' && started.height).toBe(5);
      expect(started?.type === 'gameStarted' && started.preset).toBe(true);
      const startedGuest = sent[1].find((message) => message.type === 'gameStarted');
      expect(startedGuest?.type === 'gameStarted' && startedGuest.preset).toBe(true);
      expect(tickMessages(sent[0])).toHaveLength(0);

      // A token reconnect while playing goes through sendGameStateToPlayer and
      // must carry the same preset flag so the client keeps its full-map fit.
      const guestSession = sessions[1];
      room.disconnect(guestSession.playerId!, guestSession.socket);
      const replacementSent: ServerToClientMessage[] = [];
      const replacement = fakeSession(captureSocket(replacementSent), 'P2 回归', 0, guestSession.user.id);
      manager.joinRoom(room.id, replacement);
      const reconnectStarted = replacementSent.find((message) => message.type === 'gameStarted');
      expect(reconnectStarted?.type === 'gameStarted' && reconnectStarted.preset).toBe(true);
      expect(reconnectStarted?.type === 'gameStarted' && reconnectStarted.width).toBe(6);
      expect(reconnectStarted?.type === 'gameStarted' && reconnectStarted.height).toBe(5);

      for (let i = 0; i < 2; i += 1) {
        const playerId = sessions[i].playerId!;
        const snapshot = sent[i].find((message) => message.type === 'snapshot');
        expect(snapshot?.type).toBe('snapshot');
        if (snapshot?.type !== 'snapshot') continue;
        const view = snapshot.view;
        expect(view.width).toBe(6);
        expect(view.height).toBe(5);
        expect(view.terrain).toHaveLength(30);
        const ownBase = getBasePosition(game, playerId)!;
        expect(view.terrain[cityIdx]).toBe(TileType.City);
        expect(view.army[cityIdx]).toBe(55);
        expect(view.owner[cityIdx]).toBe(0);
        expect(view.visible[cityIdx]).toBe(0);
        expect(view.terrain[oceanIdx]).toBe(TileType.Ocean);
        expect(view.visible[oceanIdx]).toBe(0);
        for (const candidate of candidates) {
          const idx = tileIndex(candidate.x, candidate.y, width);
          if (candidate.x === ownBase.x && candidate.y === ownBase.y) {
            expect(view.terrain[idx]).toBe(TileType.Base);
            expect(view.owner[idx]).toBe(playerId);
            expect(view.army[idx]).toBe(game.config.startingArmy);
            expect(view.visible[idx]).toBe(1);
          } else {
            // Both the opponent's capital and removed candidates look like land.
            expect(view.terrain[idx]).toBe(TileType.Empty);
            expect(view.owner[idx]).toBe(0);
            expect(view.army[idx]).toBe(0);
            expect(view.visible[idx]).toBe(0);
          }
        }
      }

      const hostId = host.playerId!;
      const hostBase = getBasePosition(game, hostId)!;
      sent[0].length = 0;
      // x === game.width (6) was inside config width (8), so this only fails
      // when handleMove uses the actual game bounds.
      room.handleMove(hostId, hostBase, { x: 6, y: hostBase.y }, 'old-config-range', 1);
      const rejected = sent[0].find((message) => message.type === 'commandResult');
      expect(rejected).toMatchObject({
        routeId: 'old-config-range',
        seq: 1,
        status: 'blocked',
        reason: 'invalid',
      });
      expect(room.players.get(hostId)?.pendingMoves).toEqual([]);

      const neighbor = [
        { x: hostBase.x + 1, y: hostBase.y },
        { x: hostBase.x - 1, y: hostBase.y },
        { x: hostBase.x, y: hostBase.y + 1 },
        { x: hostBase.x, y: hostBase.y - 1 },
      ].find((point) => point.x >= 0 && point.y >= 0 && point.x < width && point.y < height)!;
      room.handleMove(hostId, hostBase, neighbor, 'new-bounds-ok', 1);
      expect(room.players.get(hostId)?.pendingMoves).toMatchObject([
        { routeId: 'new-bounds-ok', seq: 1, from: hostBase, to: neighbor },
      ]);
    } finally {
      manager.destroyAll();
    }
  });

  it('passes spawn color groups to the engine and selects at most one per color', () => {
    const mapStore = new MapStore(null);
    const width = 5;
    const height = 5;
    const terrain = new Uint8Array(width * height).fill(TileType.Empty);
    const candidates: Position[] = [
      { x: 0, y: 0 },
      { x: 1, y: 0 },
      { x: 3, y: 4 },
      { x: 4, y: 4 },
    ];
    const colors = new Uint8Array(width * height);
    for (const [index, candidate] of candidates.entries()) {
      const idx = tileIndex(candidate.x, candidate.y, width);
      terrain[idx] = TileType.Base;
      colors[idx] = index < 2 ? 1 : 2;
    }
    const map = mapStore.publish({
      name: '染色出生点',
      width,
      height,
      tiles: encodeTileGrid(terrain),
      baseColors: encodeTileGrid(colors),
    });
    const { room, sessions, manager } = harness(2, { mapStore });
    try {
      room.setMap(sessions[0].playerId!, map.id);
      room.setVote(sessions[0].playerId!, true);
      room.setVote(sessions[1].playerId!, true);
      expect(room.phase).toBe('playing');
      const game = getGame(room);
      const selected: number[] = [];
      for (let idx = 0; idx < game.terrain.length; idx += 1) {
        if (game.terrain[idx] === TileType.Base) selected.push(idx);
      }
      expect(selected).toHaveLength(2);
      expect(selected.map((idx) => colors[idx]).sort((a, b) => a - b)).toEqual([1, 2]);
      const candidateIndices = candidates.map((candidate) => tileIndex(candidate.x, candidate.y, width));
      for (const idx of candidateIndices) {
        if (!selected.includes(idx)) expect(game.terrain[idx]).toBe(TileType.Empty);
      }
    } finally {
      manager.destroyAll();
    }
  });

  it('starts a preset map with Neutral garrisons and signed initial City armies', () => {
    const mapStore = new MapStore(null);
    const width = 6;
    const height = 5;
    const terrain = new Uint8Array(width * height).fill(TileType.Empty);
    const armies = new Int32Array(width * height);
    terrain[tileIndex(0, 0, width)] = TileType.Base;
    terrain[tileIndex(5, 4, width)] = TileType.Base;
    const neutralNeg = tileIndex(2, 1, width);
    const neutralZero = tileIndex(3, 1, width);
    const neutralPos = tileIndex(2, 2, width);
    const cityNeg = tileIndex(3, 2, width);
    const ocean = tileIndex(2, 3, width);
    terrain[neutralNeg] = TileType.Neutral;
    armies[neutralNeg] = -4;
    terrain[neutralZero] = TileType.Neutral;
    terrain[neutralPos] = TileType.Neutral;
    armies[neutralPos] = 5;
    terrain[cityNeg] = TileType.City;
    armies[cityNeg] = -6;
    terrain[ocean] = TileType.Ocean;
    const map = mapStore.publish({
      name: '中立与负兵',
      width,
      height,
      tiles: encodeTileGrid(terrain),
      cityArmies: encodeCityArmies(armies),
    });
    const { room, sessions, sent, manager } = harness(2, { mapStore });
    try {
      room.setMap(sessions[0].playerId!, map.id);
      room.setVote(sessions[0].playerId!, true);
      sent.forEach((outgoing) => outgoing.splice(0));
      room.setVote(sessions[1].playerId!, true);
      expect(room.phase).toBe('playing');
      const game = getGame(room);
      expect(game.terrain[neutralNeg]).toBe(TileType.Neutral);
      expect(game.owner[neutralNeg]).toBe(0);
      expect(game.army[neutralNeg]).toBe(-4);
      expect(game.army[neutralZero]).toBe(0);
      expect(game.army[neutralPos]).toBe(5);
      expect(game.terrain[cityNeg]).toBe(TileType.City);
      expect(game.army[cityNeg]).toBe(-6);
      expect(game.presetIntel?.cityArmy[neutralNeg]).toBe(-4);
      expect(game.presetIntel?.cityArmy[neutralZero]).toBe(0);
      expect(game.presetIntel?.cityArmy[neutralPos]).toBe(5);
      expect(game.presetIntel?.cityArmy[cityNeg]).toBe(-6);
      expect(game.presetIntel?.terrain[neutralNeg]).toBe(TileType.Neutral);
      expect(game.presetIntel?.terrain[cityNeg]).toBe(TileType.City);
      expect(game.presetIntel?.terrain[ocean]).toBe(TileType.Ocean);

      // Both players start with the static Neutral/City garrisons (including
      // negatives) on explored-but-unseen tiles, and never an owner there.
      for (let i = 0; i < 2; i += 1) {
        const snapshot = sent[i].find((message) => message.type === 'snapshot');
        expect(snapshot?.type).toBe('snapshot');
        if (snapshot?.type !== 'snapshot') continue;
        const view = snapshot.view;
        expect(view.terrain[neutralNeg]).toBe(TileType.Neutral);
        expect(view.owner[neutralNeg]).toBe(0);
        expect(view.army[neutralNeg]).toBe(-4);
        expect(view.visible[neutralNeg]).toBe(0);
        expect(view.terrain[neutralZero]).toBe(TileType.Neutral);
        expect(view.army[neutralZero]).toBe(0);
        expect(view.terrain[neutralPos]).toBe(TileType.Neutral);
        expect(view.army[neutralPos]).toBe(5);
        expect(view.terrain[cityNeg]).toBe(TileType.City);
        expect(view.army[cityNeg]).toBe(-6);
        expect(view.owner[cityNeg]).toBe(0);
        expect(view.terrain[ocean]).toBe(TileType.Ocean);
      }
    } finally {
      manager.destroyAll();
    }
  });

  it('hides all preset terrain and garrison intel when hideMountainsCities is enabled', () => {
    const mapStore = new MapStore(null);
    const width = 8;
    const height = 6;
    const terrain = new Uint8Array(width * height).fill(TileType.Empty);
    const armies = new Int32Array(width * height);
    terrain[tileIndex(0, 0, width)] = TileType.Base;
    terrain[tileIndex(7, 5, width)] = TileType.Base;
    const hiddenTiles = [
      tileIndex(4, 1, width),
      tileIndex(4, 2, width),
      tileIndex(4, 3, width),
      tileIndex(4, 4, width),
      tileIndex(3, 2, width),
    ];
    terrain[hiddenTiles[0]] = TileType.Mountain;
    terrain[hiddenTiles[1]] = TileType.City;
    armies[hiddenTiles[1]] = 47;
    terrain[hiddenTiles[2]] = TileType.Neutral;
    armies[hiddenTiles[2]] = -9;
    terrain[hiddenTiles[3]] = TileType.Ocean;
    const map = mapStore.publish({
      name: '全隐藏地情',
      width,
      height,
      tiles: encodeTileGrid(terrain),
      cityArmies: encodeCityArmies(armies),
    });
    const { room, sessions, sent, manager } = harness(2, { mapStore });
    try {
      const host = sessions[0];
      const guest = sessions[1];
      room.setMap(host.playerId!, map.id);
      room.updateSettings(host.playerId!, { hideMountainsCities: true });
      sent.forEach((outgoing) => outgoing.splice(0));
      room.setVote(host.playerId!, true);
      room.setVote(guest.playerId!, true);
      expect(room.phase).toBe('playing');
      for (let i = 0; i < 2; i += 1) {
        const snapshot = sent[i].find((message) => message.type === 'snapshot');
        expect(snapshot?.type).toBe('snapshot');
        if (snapshot?.type !== 'snapshot') continue;
        for (const idx of hiddenTiles) {
          expect(snapshot.view.terrain[idx]).toBe(TileType.Unknown);
          expect(snapshot.view.owner[idx]).toBe(0);
          expect(snapshot.view.army[idx]).toBe(0);
          expect(snapshot.view.visible[idx]).toBe(0);
        }
      }
    } finally {
      manager.destroyAll();
    }
  });

  it('rolls back to waiting with RoomError when the selected map disappears', () => {
    const mapStore = new MapStore(null);
    const map = simpleMap(mapStore);
    const { room, sessions, manager } = harness(2, { mapStore });
    try {
      const hostId = sessions[0].playerId!;
      room.setMap(hostId, map.id);
      (mapStore as unknown as { maps: Map<string, unknown> }).maps.delete(map.id);
      room.setVote(hostId, true);
      expectRoomError(() => room.setVote(sessions[1].playerId!, true), 'MAP_NOT_FOUND');
      expect(room.phase).toBe('waiting');
      expect((room as unknown as { game: unknown }).game).toBeNull();
      expect((room as unknown as { timer: unknown }).timer).toBeNull();
      expect(room.state().settings.speed).toBe(1);
      expect(room.state().players.every((player) => !player.eliminated && !player.spectating)).toBe(
        true,
      );
      // The host can still clear the bad selection and try again.
      room.setMap(hostId, null);
      expect(room.state().mapId).toBeNull();
    } finally {
      manager.destroyAll();
    }
  });

  it('rolls back to waiting with MAP_TOO_SMALL when the preset map cannot seat all players', () => {
    const mapStore = new MapStore(null);
    const terrain = new Uint8Array(16).fill(TileType.Mountain);
    terrain[0] = TileType.Base;
    terrain[1] = TileType.Empty;
    const map = mapStore.publish({
      name: '只有两个可站立格',
      width: 4,
      height: 4,
      tiles: encodeTileGrid(terrain),
    });
    const { room, sessions, sent, manager } = harness(3, { mapStore });
    try {
      sent.forEach((outgoing) => outgoing.splice(0));
      room.setMap(sessions[0].playerId!, map.id);
      room.setVote(sessions[0].playerId!, true);
      room.setVote(sessions[1].playerId!, true);
      sent.forEach((outgoing) => outgoing.splice(0));
      const error = expectRoomError(
        () => room.setVote(sessions[2].playerId!, true),
        'MAP_TOO_SMALL',
      );
      expect(error.message).toMatch(/可站立格不足/);
      expect(room.phase).toBe('waiting');
      expect((room as unknown as { game: unknown }).game).toBeNull();
      expect((room as unknown as { timer: unknown }).timer).toBeNull();
      expect(room.state().votes.voted).toBe(0);
      expect(room.state().players.every((player) => !player.eliminated && !player.spectating)).toBe(
        true,
      );
      // Auto-start failure is a room-wide event: every connected player gets
      // the reason and the rolled-back (votes=0, waiting) state.
      for (const outgoing of sent) {
        const errors = outgoing.filter(
          (message): message is Extract<ServerToClientMessage, { type: 'error' }> =>
            message.type === 'error',
        );
        expect(errors).toHaveLength(1);
        expect(errors[0]).toMatchObject({ code: 'MAP_TOO_SMALL' });
        expect(errors[0]!.message).toMatch(/可站立格不足/);
        const lastState = [...outgoing]
          .reverse()
          .find((message) => message.type === 'roomState');
        expect(lastState?.type).toBe('roomState');
        if (lastState?.type === 'roomState') {
          expect(lastState.room.phase).toBe('waiting');
          expect(lastState.room.votes.voted).toBe(0);
          expect(lastState.room.canStart).toBe(false);
        }
      }

      // The room is usable again: change settings, clear the bad map, re-vote.
      const hostId = sessions[0].playerId!;
      room.updateSettings(hostId, { width: 6, height: 6, mountainRatio: 0, cityRatio: 0 });
      room.setMap(hostId, null);
      expect(room.state().mapId).toBeNull();
      for (const session of sessions) room.setVote(session.playerId!, true);
      expect(room.phase).toBe('playing');
      const game = getGame(room);
      expect(game.width).toBe(6);
      expect(game.height).toBe(6);
      for (const session of sessions) expect(getBasePosition(game, session.playerId!)).not.toBeNull();
    } finally {
      manager.destroyAll();
    }
  });
});

describe('start failure feedback', () => {
  it('broadcasts MAP_TOO_SMALL to all 16 players when a dense 4x4 random map cannot seat them, then recovers', () => {
    const { room, sessions, sent, manager } = harness(16, {
      config: { width: 4, height: 4, maxPlayers: 16, mountainRatio: 0.4, cityRatio: 0.2 },
    });
    try {
      expect(room.state().maxPlayers).toBe(16);
      expect(room.state().votes.required).toBe(12);
      const trigger = sessions[11]!;
      for (const session of sessions.slice(0, 11)) room.setVote(session.playerId!, true);
      expect(room.phase).toBe('waiting');
      sent.forEach((outgoing) => outgoing.splice(0));
      const error = expectRoomError(() => room.setVote(trigger.playerId!, true), 'MAP_TOO_SMALL');
      expect(error.message).toMatch(/地图空位不足/);
      expect(error.message).toMatch(/需要 16 个王城/);
      expect(room.phase).toBe('waiting');
      expect((room as unknown as { game: unknown }).game).toBeNull();
      expect((room as unknown as { timer: unknown }).timer).toBeNull();
      expect(room.state().votes.voted).toBe(0);
      expect(room.state().players.every((player) => !player.eliminated && !player.spectating)).toBe(
        true,
      );

      for (const outgoing of sent) {
        const errors = outgoing.filter(
          (message): message is Extract<ServerToClientMessage, { type: 'error' }> =>
            message.type === 'error',
        );
        expect(errors).toHaveLength(1);
        expect(errors[0]).toMatchObject({ code: 'MAP_TOO_SMALL' });
        expect(errors[0]!.message).toMatch(/地图空位不足/);
        const lastState = [...outgoing]
          .reverse()
          .find((message) => message.type === 'roomState');
        expect(lastState?.type).toBe('roomState');
        if (lastState?.type === 'roomState') {
          expect(lastState.room.phase).toBe('waiting');
          expect(lastState.room.votes.voted).toBe(0);
          expect(lastState.room.canStart).toBe(false);
        }
      }

      // After changing to a map size that can seat everybody, voting again works.
      const hostId = sessions[0].playerId!;
      room.updateSettings(hostId, { width: 30, height: 30, mountainRatio: 0, cityRatio: 0 });
      while (room.phase === 'waiting') {
        const next = sessions.find((session) => {
          const summary = room.state().players.find((player) => player.id === session.playerId);
          return !summary?.voted;
        });
        if (!next) throw new Error('No remaining voter');
        room.setVote(next.playerId!, true);
      }
      expect(room.phase).toBe('playing');
      const game = getGame(room);
      expect(game.width).toBe(30);
      expect(game.height).toBe(30);
      for (const session of sessions) {
        expect(getBasePosition(game, session.playerId!)).not.toBeNull();
      }
      expect(new Set(sessions.map((session) => room.players.get(session.playerId!)!.color)).size).toBe(
        16,
      );
    } finally {
      manager.destroyAll();
    }
  });
});

describe('spectating after elimination and game end', () => {
  it('turns an eliminated player into a full-map spectator and reconnects with a full snapshot', () => {
    const { manager, room, sessions, sent } = harness(3);
    try {
      for (const session of sessions) room.setVote(session.playerId!, true);
      expect(room.phase).toBe('playing');
      const game = getGame(room);
      const eliminatedId = sessions[2].playerId!;
      const otherId = sessions[0].playerId!;
      const beforeView = cloneView(getViews(room).get(eliminatedId)!);
      expect(Array.from(beforeView.visible).some((value) => value === 0)).toBe(true);
      sent.forEach((outgoing) => outgoing.splice(0));

      (room as unknown as { eliminatePlayer(player: unknown): void }).eliminatePlayer(
        room.players.get(eliminatedId)!,
      );

      expect(room.phase).toBe('playing');
      expect(game.ended).toBe(false);
      const eliminatedPlayer = room.players.get(eliminatedId)!;
      expect(eliminatedPlayer.eliminated).toBe(true);
      expect(eliminatedPlayer.spectating).toBe(true);
      const eliminatedSummary = room.state().players.find((player) => player.id === eliminatedId);
      expect(eliminatedSummary).toMatchObject({ eliminated: true, spectating: true });
      expect(
        room.state().players.find((player) => player.id === otherId)?.spectating,
      ).toBe(false);

      const ticks = tickMessages(sent[2]);
      expect(ticks).toHaveLength(1);
      const tick = ticks[0]!;
      expect(tick.events.some((event) => event.type === 'playerEliminated' && event.playerId === eliminatedId)).toBe(true);
      const after = cloneView(beforeView);
      applyDiffs(after, tick.diffs);
      const full = createFullView(game);
      expect(Array.from(after.visible).every((value) => value === 1)).toBe(true);
      expect(Array.from(after.terrain)).toEqual(Array.from(full.terrain));
      expect(Array.from(after.owner)).toEqual(Array.from(full.owner));
      expect(Array.from(after.army)).toEqual(Array.from(full.army));
      // Other players still get only their fog views.
      const survivorView = getViews(room).get(otherId)!;
      expect(Array.from(survivorView.visible).some((value) => value === 0)).toBe(true);

      sent.forEach((outgoing) => outgoing.splice(0));
      // A pure income tick is locally predicted by every client, including
      // spectators, and must not send a tick packet.
      (room as unknown as { tick(): void }).tick();
      expect(tickMessages(sent[2])).toHaveLength(0);

      // A non-predictable change still produces a full-map diff from the last
      // delivered snapshot + local income replay.
      const changedIdx = game.owner.findIndex((owner) => owner === otherId);
      expect(changedIdx).toBeGreaterThanOrEqual(0);
      game.army[changedIdx] += 7;
      sent.forEach((outgoing) => outgoing.splice(0));
      (room as unknown as { tick(): void }).tick();
      const nextTicks = tickMessages(sent[2]);
      expect(nextTicks).toHaveLength(1);
      expect(nextTicks[0]!.diffs.every((diff) => diff.visible === 1)).toBe(true);
      expect(Array.from(getViews(room).get(eliminatedId)!.visible).every((value) => value === 1)).toBe(
        true,
      );
      const latestFull = createFullView(game);

      // Disconnect and reconnect with the existing token: the snapshot must
      // already be the fog-free spectator map.
      room.disconnect(eliminatedId, sessions[2].socket);
      expect(room.players.get(eliminatedId)?.connected).toBe(false);
      const replacementSent: ServerToClientMessage[] = [];
      const replacement = fakeSession(captureSocket(replacementSent), 'P3 回归', 0, sessions[2].user.id);
      manager.joinRoom(room.id, replacement);
      const joined = replacementSent.find((message) => message.type === 'joined');
      expect(joined?.type === 'joined' && joined.playerId).toBe(eliminatedId);
      const snapshot = replacementSent.find((message) => message.type === 'snapshot');
      expect(snapshot?.type).toBe('snapshot');
      if (snapshot?.type === 'snapshot') {
        expect(snapshot.view.visible.every((value) => value === 1)).toBe(true);
        expect(snapshot.view.terrain).toEqual(Array.from(latestFull.terrain));
        expect(snapshot.view.owner).toEqual(Array.from(latestFull.owner));
        expect(snapshot.view.army).toEqual(Array.from(latestFull.army));
      }
      const stateMessage = [...replacementSent]
        .reverse()
        .find((message) => message.type === 'roomState');
      expect(
        stateMessage?.type === 'roomState' &&
          stateMessage.room.players.find((player) => player.id === eliminatedId)?.spectating,
      ).toBe(true);
    } finally {
      manager.destroyAll();
    }
  });

  it('broadcasts a full-map diff tick before gameEnded and marks everyone spectating', () => {
    const { manager, room, sessions, sent } = harness(2);
    try {
      const first = sessions[0];
      const second = sessions[1];
      room.setVote(first.playerId!, true);
      room.setVote(second.playerId!, true);
      expect(room.phase).toBe('playing');
      const game = getGame(room);
      const p1 = first.playerId!;
      const p2 = second.playerId!;
      const setTile = (x: number, y: number, terrain: number, owner: number, army: number) => {
        const idx = tileIndex(x, y, game.width);
        game.terrain[idx] = terrain;
        game.owner[idx] = owner;
        game.army[idx] = army;
      };
      // Replace the generated board with a deterministic one and rebuild the
      // views/memory so the diff stream starts from a fogged position.
      (room as unknown as { terrainMemory: Map<number, Uint8Array> }).terrainMemory.clear();
      game.terrain.fill(TileType.Empty);
      game.owner.fill(0);
      game.army.fill(0);
      setTile(1, 1, TileType.Base, p1, 20);
      setTile(2, 1, TileType.Base, p2, 1);
      setTile(5, 5, TileType.City, p2, 7);
      setTile(6, 6, TileType.City, p2, 3);
      setTile(7, 0, TileType.Empty, p2, 2);
      const memory = (room as unknown as { terrainMemory: Map<number, Uint8Array> }).terrainMemory;
      (room as unknown as { views: Map<number, ViewState> }).views = createViews(game, memory);
      const before1 = cloneView(getViews(room).get(p1)!);
      const before2 = cloneView(getViews(room).get(p2)!);
      expect(Array.from(before1.visible).some((value) => value === 0)).toBe(true);
      sent.forEach((outgoing) => outgoing.splice(0));

      room.handleMove(p1, { x: 1, y: 1 }, { x: 2, y: 1 }, 'winning-route', 1);
      (room as unknown as { tick(): void }).tick();

      expect(game.ended).toBe(true);
      expect(game.winnerId).toBe(p1);
      expect(room.phase).toBe('ended');
      expect(room.state().players.every((player) => player.spectating)).toBe(true);
      expect(room.state().players.every((player) => player.eliminated || player.spectating)).toBe(
        true,
      );

      const full = createFullView(game);
      for (const [index, before] of [[0, before1], [1, before2]] as const) {
        const outgoing = sent[index]!;
        const ticks = tickMessages(outgoing);
        expect(ticks.length).toBeGreaterThanOrEqual(1);
        if (index === 1) expect(ticks).toHaveLength(1);
        const lastTick = ticks[ticks.length - 1]!;
        expect(lastTick.tick).toBe(game.tick);
        const lastTickIndex = outgoing.lastIndexOf(lastTick);
        const gameEndedIndex = outgoing.findIndex((message) => message.type === 'gameEnded');
        expect(gameEndedIndex).toBeGreaterThan(lastTickIndex);

        // The eliminated player's first tick already switches to the full
        // spectator view, so the redundant empty finish tick is skipped. The
        // winner still needs the final full-map tick from finishGame, whose
        // diffs alone are not enough because applying only the first tick
        // still leaves fog. All ticks together must reproduce createFullView.
        const onlyFirst = cloneView(before);
        applyDiffs(onlyFirst, ticks[0]!.diffs);
        if (index === 0) {
          expect(lastTick.events).toEqual([]);
          expect(Array.from(onlyFirst.visible).some((value) => value === 0)).toBe(true);
        }
        const progress = cloneView(before);
        for (const message of outgoing) {
          if (message.type === 'tick') applyDiffs(progress, message.diffs);
        }
        expect(Array.from(progress.visible).every((value) => value === 1)).toBe(true);
        expect(Array.from(progress.terrain)).toEqual(Array.from(full.terrain));
        expect(Array.from(progress.owner)).toEqual(Array.from(full.owner));
        expect(Array.from(progress.army)).toEqual(Array.from(full.army));
      }
      // The final full-view tick for the winner must carry non-empty diffs
      // that reveal at least one previously hidden tile.
      const winnerTicks = tickMessages(sent[0]);
      expect(
        winnerTicks[winnerTicks.length - 1]!.diffs.some(
          (diff) => diff.visible === 1 && before1.visible[tileIndex(diff.x, diff.y, 8)] === 0,
        ),
      ).toBe(true);
    } finally {
      manager.destroyAll();
    }
  });
});
