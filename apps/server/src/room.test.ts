import { describe, expect, it } from 'vitest';
import { WebSocket } from 'ws';
import {
  DEFAULT_GAME_CONFIG,
  TileType,
  applyDiffs,
  createViews,
  tileIndex,
  type GameEvent,
  type GameState,
  type Position,
  type ViewState,
} from '@generals/game-core';
import {
  encodeTileGrid,
  type PlayerIncome,
  type PlayerStanding,
  type ServerToClientMessage,
} from '@generals/protocol';
import { MapStore } from './mapStore.js';
import { RoomError, eventVisibleToPlayer, type Room } from './room.js';
import { RoomManager } from './roomManager.js';
import type { Session } from './session.js';

const CONFIG = {
  ...DEFAULT_GAME_CONFIG,
  width: 8,
  height: 8,
  tickMs: 40,
  maxPlayers: 4,
  mountainRatio: 0,
  cityRatio: 0,
};

function fakeSocket(label: string): WebSocket {
  const socket = {
    label,
    readyState: WebSocket.OPEN,
    send() {},
    close() {},
    terminate() {},
  };
  return socket as unknown as WebSocket;
}

let sessionId = 0;
function fakeSession(
  socket: WebSocket,
  username: string,
  rating = 0,
  userId?: number,
): Session {
  sessionId += 1;
  return {
    id: `session-${sessionId}`,
    user: {
      id: userId ?? sessionId,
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
    bufferedAmount: 0,
    readyState: WebSocket.OPEN,
    send(raw: unknown) {
      sent.push(JSON.parse(String(raw)) as ServerToClientMessage);
    },
    close() {},
    terminate() {},
  } as unknown as WebSocket;
}

function startDirectMatch(tickMs = 60_000) {
  const manager = new RoomManager({ ...CONFIG, tickMs }, 1000, undefined, undefined, 0);
  const sentFirst: ServerToClientMessage[] = [];
  const sentSecond: ServerToClientMessage[] = [];
  const first = fakeSession(captureSocket(sentFirst), 'First');
  const second = fakeSession(captureSocket(sentSecond), 'Second');
  const room = manager.createRoom();
  manager.joinRoom(room.id, first);
  manager.joinRoom(room.id, second);
  room.setVote(first.playerId!, true);
  room.setVote(second.playerId!, true);
  if (room.phase !== 'playing') throw new Error('Direct match did not start');
  const game = (room as unknown as { game: GameState | null }).game;
  if (!game) throw new Error('Direct match has no game');
  return { manager, room, game, first, second, sentFirst, sentSecond };
}

function findBase(game: GameState, playerId: number): Position {
  for (let y = 0; y < game.height; y += 1) {
    for (let x = 0; x < game.width; x += 1) {
      const idx = y * game.width + x;
      if (game.terrain[idx] === TileType.Base && game.owner[idx] === playerId) return { x, y };
    }
  }
  throw new Error(`No base for player ${playerId}`);
}

function startThreePlayerMatch(tickMs = 60_000) {
  const manager = new RoomManager({ ...CONFIG, tickMs }, 1000, undefined, undefined, 0);
  const sessions = [0, 1, 2].map((index) => {
    const sent: ServerToClientMessage[] = [];
    return {
      session: fakeSession(captureSocket(sent), `P${index + 1}`),
      sent,
    };
  });
  const room = manager.createRoom();
  for (const entry of sessions) manager.joinRoom(room.id, entry.session);
  for (const entry of sessions) room.setVote(entry.session.playerId!, true);
  if (room.phase !== 'playing') throw new Error('Three-player match did not start');
  const game = (room as unknown as { game: GameState | null }).game;
  if (!game) throw new Error('Three-player match has no game');
  return { manager, room, game, sessions };
}

function neighboringPlain(game: GameState, at: Position): Position {
  for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
    const x = at.x + dx;
    const y = at.y + dy;
    if (x < 0 || y < 0 || x >= game.width || y >= game.height) continue;
    const terrain = game.terrain[y * game.width + x];
    if (terrain === TileType.Empty || terrain === undefined) return { x, y };
    if (terrain !== TileType.Base) return { x, y };
  }
  throw new Error('No neighboring plain tile');
}

function makeView(visibleTiles: Array<[number, number]>, size = 5): ViewState {
  const visible = new Uint8Array(size * size);
  for (const [x, y] of visibleTiles) visible[y * size + x] = 1;
  return {
    width: size,
    height: size,
    terrain: new Uint8Array(size * size),
    owner: new Uint32Array(size * size),
    army: new Int32Array(size * size),
    visible,
  };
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

function getViews(room: Room): Map<number, ViewState> {
  return (room as unknown as { views: Map<number, ViewState> }).views;
}

/**
 * Random maps can leave a start-of-match king-discovery notice pending for the
 * first tick. Tests that replace the board and assert exact tick packets are
 * about the replacement state, not that random opening event.
 */
function clearPendingGameEvents(room: Room): void {
  const players = (
    room as unknown as { players: Map<number, { pendingEvents: unknown[] }> }
  ).players;
  for (const player of players.values()) player.pendingEvents = [];
}

/** Rebuild the room's delivered baseline after a test replaces the board. */
function resetRoomEconomyBaseline(room: Room, game: GameState): void {
  const memory = (room as unknown as { terrainMemory: Map<number, Uint8Array> }).terrainMemory;
  memory.clear();
  const views = createViews(game, memory);
  (room as unknown as { views: Map<number, ViewState> }).views = views;
  const viewTicks = (room as unknown as { viewTicks: Map<number, number> }).viewTicks;
  viewTicks.clear();
  const summary = (
    room as unknown as {
      authoritativeSummary(): { standings: PlayerStanding[]; income: PlayerIncome[] };
    }
  ).authoritativeSummary();
  const standings = (
    room as unknown as { publishedStandings: Map<number, PlayerStanding[]> }
  ).publishedStandings;
  const income = (
    room as unknown as { publishedIncome: Map<number, PlayerIncome[]> }
  ).publishedIncome;
  standings.clear();
  income.clear();
  clearPendingGameEvents(room);
  for (const player of game.players) {
    viewTicks.set(player.id, game.tick);
    standings.set(player.id, summary.standings);
    income.set(player.id, summary.income);
  }
}

/** Mirror the client's visible-only income replay before applying a sparse diff. */
function applyLocalEconomyForTest(
  view: ViewState,
  fromTick: number,
  toTick: number,
  game: GameState,
): void {
  if (toTick <= fromTick) return;
  const span = toTick - fromTick;
  const globalTicks =
    Math.floor(toTick / game.config.globalIncomeEveryTicks) -
    Math.floor(fromTick / game.config.globalIncomeEveryTicks);
  for (let idx = 0; idx < view.army.length; idx += 1) {
    if (view.visible[idx] !== 1 || view.owner[idx] === 0) continue;
    const terrain = view.terrain[idx];
    if (terrain === TileType.Ocean || terrain === TileType.Neutral) continue;
    let delta = globalTicks;
    if (terrain === TileType.Base) delta += game.config.baseIncome * span;
    else if (terrain === TileType.City) delta += game.config.cityIncome * span;
    view.army[idx] += delta;
  }
}

describe('room lifecycle and visibility rules', () => {
  it('rejects stale sessions after a replacement connection takes the seat', () => {
    const manager = new RoomManager(CONFIG, 1000, undefined, undefined, 0);
    const anchor = fakeSession(fakeSocket('anchor'), 'Anchor');
    const oldSession = fakeSession(fakeSocket('old'), 'Old');
    const newSession = fakeSession(
      fakeSocket('new'),
      oldSession.user.username,
      0,
      oldSession.user.id,
    );
    const room = manager.createRoom();
    manager.joinRoom(room.id, anchor);
    manager.joinRoom(room.id, oldSession);

    manager.joinRoom(room.id, newSession);
    expect(room.players.get(2)?.nickname).toBe('Old');
    expect(room.players.get(2)?.socket).toBe(newSession.socket);

    manager.leaveSession(oldSession);
    expect(room.players.has(2)).toBe(true);
    expect(room.players.get(2)?.connected).toBe(true);
    expect(newSession.roomId).toBe(room.id);
  });

  it('reuses free player ids instead of growing without bound', () => {
    const manager = new RoomManager(CONFIG, 1000, undefined, undefined, 0);
    const anchor = fakeSession(fakeSocket('anchor'), 'Anchor');
    const room = manager.createRoom();
    manager.joinRoom(room.id, anchor);

    for (let i = 0; i < 260; i += 1) {
      const churn = fakeSession(fakeSocket(`churn-${i}`), `Churn${i}`);
      manager.joinRoom(room.id, churn);
      manager.leaveSession(churn);
    }
    const target = fakeSession(fakeSocket('target'), 'Target');
    manager.joinRoom(room.id, target);
    expect(target.playerId).toBe(2);
    expect(room.players.has(2)).toBe(true);
  });

  it('lists waiting and in-progress rooms so lobby clients can join or watch', () => {
    const manager = new RoomManager(CONFIG, 1000, undefined, undefined, 0);
    const first = fakeSession(fakeSocket('first'), 'First');
    const second = fakeSession(fakeSocket('second'), 'Second');
    const room = manager.createRoom();
    manager.joinRoom(room.id, first);
    expect(manager.listRooms()).toHaveLength(1);

    manager.joinRoom(room.id, second);
    room.setVote(first.playerId!, true);
    room.setVote(second.playerId!, true);
    expect(room.phase).toBe('playing');
    expect(manager.listRooms()).toHaveLength(1);
    expect(manager.listRooms()[0]).toMatchObject({ id: room.id, phase: 'playing' });
    expect('name' in manager.listRooms()[0]!).toBe(false);
    room.destroy();
  });

  it('does not send movement or capture events for hidden endpoints', () => {
    const move: GameEvent = {
      type: 'moveResolved',
      tick: 1,
      playerId: 2,
      from: { x: 1, y: 0 },
      to: { x: 2, y: 0 },
      result: 'moved',
      troopsMoved: 4,
      targetArmy: 4,
    };
    const sourceOnly = makeView([[1, 0]]);
    const bothEndpoints = makeView([[1, 0], [2, 0]]);
    expect(eventVisibleToPlayer(move, sourceOnly, sourceOnly)).toBe(false);
    expect(eventVisibleToPlayer(move, bothEndpoints, bothEndpoints)).toBe(true);
    expect(eventVisibleToPlayer(move, bothEndpoints, sourceOnly)).toBe(false);

    const capture: GameEvent = {
      type: 'tileCaptured',
      tick: 1,
      playerId: 1,
      x: 2,
      y: 0,
      terrain: 1,
      fromOwner: 0,
      army: 3,
    };
    expect(eventVisibleToPlayer(capture, bothEndpoints, sourceOnly)).toBe(false);
    expect(eventVisibleToPlayer(capture, sourceOnly, bothEndpoints)).toBe(true);
  });

  it('rolls back to waiting when game creation fails', () => {
    const manager = new RoomManager({ ...CONFIG, width: -1 }, 1000, undefined, undefined, 0);
    const first = fakeSession(fakeSocket('bad-1'), 'Bad1');
    const second = fakeSession(fakeSocket('bad-2'), 'Bad2');
    const room = manager.createRoom();
    manager.joinRoom(room.id, first);
    manager.joinRoom(room.id, second);
    room.setVote(1, true);

    expect(() => room.setVote(2, true)).toThrow(RangeError);
    expect(room.phase).toBe('waiting');
    expect((room as unknown as { game: unknown }).game).toBeNull();
    expect((room as unknown as { timer: unknown }).timer).toBeNull();
    room.destroy();
  });

  it('clears the rest of the route and sends one private repelled receipt', () => {
    const { room, game, first, second, sentFirst } = startDirectMatch();
    try {
      const firstId = first.playerId!;
      const secondId = second.playerId!;
      const base = findBase(game, firstId);
      const target = neighboringPlain(game, base);
      const baseIdx = base.y * game.width + base.x;
      const targetIdx = target.y * game.width + target.x;
      game.army[baseIdx] = 9;
      game.owner[targetIdx] = secondId;
      game.army[targetIdx] = 20;

      const firstPlayer = room.players.get(firstId)!;
      const nextStep = { from: target, to: neighboringPlain(game, target) };
      firstPlayer.activeRoute = { id: 'route-a', nextSeq: 3 };
      firstPlayer.pendingMoves = [
        { routeId: 'route-a', seq: 1, from: base, to: target },
        { routeId: 'route-a', seq: 2, ...nextStep },
      ];

      const messageStart = sentFirst.length;
      const privateRoom = room as unknown as { tick(): void };
      privateRoom.tick();

      const messages = sentFirst.slice(messageStart);
      const tickMessage = messages.find((message) => message.type === 'tick');
      expect(tickMessage?.type).toBe('tick');
      if (tickMessage?.type === 'tick') {
        expect(tickMessage.events.some(
          (event) => event.type === 'moveResolved' && event.result === 'repelled',
        )).toBe(true);
      }
      const stopped = messages.find((message) => message.type === 'commandResult');
      expect(stopped).toMatchObject({
        type: 'commandResult',
        routeId: 'route-a',
        seq: 1,
        status: 'repelled',
        from: base,
        to: target,
      });
      // The speculative second step must never be dispatched.
      expect(firstPlayer.pendingMoves).toEqual([]);
      expect(sentFirst.slice(messageStart).some(
        (message) => message.type === 'tick' && message.events.some(
          (event) => event.type === 'moveResolved' && event.to.x === nextStep.to.x && event.to.y === nextStep.to.y,
        ),
      )).toBe(false);
    } finally {
      room.destroy();
    }
  });

  it('cancels the full pending queue without producing a movement event', () => {
    const { room, game, first, second, sentFirst } = startDirectMatch();
    try {
      const base = findBase(game, first.playerId!);
      const neighbor = neighboringPlain(game, base);
      const player = room.players.get(first.playerId!)!;
      player.activeRoute = { id: 'route-cancel', nextSeq: 3 };
      player.pendingMoves = [
        { routeId: 'route-cancel', seq: 1, from: base, to: neighbor },
        { routeId: 'route-cancel', seq: 2, from: neighbor, to: neighboringPlain(game, neighbor) },
      ];
      room.cancelPendingMoves(first.playerId!);
      expect(player.pendingMoves).toEqual([]);

      const messageStart = sentFirst.length;
      (room as unknown as { tick(): void }).tick();
      const messages = sentFirst.slice(messageStart);
      expect(messages.some(
        (message) => message.type === 'tick' && message.events.some(
          (event) => event.type === 'moveResolved' && event.playerId === first.playerId,
        ),
      )).toBe(false);
      expect(messages.some((message) => message.type === 'commandResult')).toBe(false);
    } finally {
      room.destroy();
    }
  });

  it('accepts an ordered route, acknowledges one step per tick, and keeps the look-ahead tail', () => {
    const { room, game, first, second, sentFirst } = startDirectMatch();
    try {
      game.terrain.fill(TileType.Empty);
      game.owner.fill(0);
      game.army.fill(0);
      game.terrain[0] = TileType.Base;
      game.owner[0] = first.playerId!;
      game.army[0] = 20;
      game.terrain[7 * 8 + 7] = TileType.Base;
      game.owner[7 * 8 + 7] = second.playerId!;
      game.army[7 * 8 + 7] = 1;

      room.handleMove(first.playerId!, { x: 0, y: 0 }, { x: 1, y: 0 }, 'route-ok', 1);
      room.handleMove(first.playerId!, { x: 1, y: 0 }, { x: 2, y: 0 }, 'route-ok', 2);
      const player = room.players.get(first.playerId!)!;
      expect(player.pendingMoves.map((move) => move.seq)).toEqual([1, 2]);

      sentFirst.length = 0;
      (room as unknown as { tick(): void }).tick();
      const firstReceipts = sentFirst.filter(
        (message): message is Extract<ServerToClientMessage, { type: 'commandResult' }> =>
          message.type === 'commandResult',
      );
      expect(firstReceipts).toHaveLength(1);
      expect(firstReceipts[0]).toMatchObject({
        routeId: 'route-ok',
        seq: 1,
        status: 'ok',
        from: { x: 0, y: 0 },
        to: { x: 1, y: 0 },
      });
      expect(player.pendingMoves.map((move) => move.seq)).toEqual([2]);
      expect(player.activeRoute).toMatchObject({ id: 'route-ok', nextSeq: 3 });

      sentFirst.length = 0;
      (room as unknown as { tick(): void }).tick();
      const finalReceipt = sentFirst.find((message) => message.type === 'commandResult');
      expect(finalReceipt).toMatchObject({ routeId: 'route-ok', seq: 2, status: 'ok' });
      expect(player.pendingMoves).toEqual([]);
    } finally {
      room.destroy();
    }
  });

  it('ignores stale and out-of-order commands, rejects overflow without dropping the oldest, and retires on cancel', () => {
    const { room, first, sentFirst } = startDirectMatch();
    try {
      const player = room.players.get(first.playerId!)!;
      room.handleMove(first.playerId!, { x: 0, y: 0 }, { x: 1, y: 0 }, 'route-order', 2);
      expect(player.pendingMoves).toHaveLength(0);
      room.handleMove(first.playerId!, { x: 0, y: 0 }, { x: 1, y: 0 }, 'route-order', 1);
      room.handleMove(first.playerId!, { x: 0, y: 0 }, { x: 1, y: 0 }, 'route-order', 1);
      room.handleMove(first.playerId!, { x: 0, y: 0 }, { x: 1, y: 0 }, 'route-order', 3);
      expect(player.pendingMoves.map((move) => move.seq)).toEqual([1]);

      for (let seq = 2; seq <= 128; seq += 1) {
        room.handleMove(first.playerId!, { x: 0, y: 0 }, { x: 1, y: 0 }, 'route-order', seq);
      }
      const acceptedSeqs = Array.from({ length: 128 }, (_, index) => index + 1);
      expect(player.pendingMoves.map((move) => move.seq)).toEqual(acceptedSeqs);
      expect(player.activeRoute).toEqual({ id: 'route-order', nextSeq: 129 });

      sentFirst.length = 0;
      room.handleMove(first.playerId!, { x: 0, y: 0 }, { x: 1, y: 0 }, 'route-order', 129);
      const overflowReceipts = sentFirst.filter(
        (message): message is Extract<ServerToClientMessage, { type: 'commandResult' }> =>
          message.type === 'commandResult',
      );
      expect(overflowReceipts).toHaveLength(1);
      expect(overflowReceipts[0]).toMatchObject({
        routeId: 'route-order',
        seq: 129,
        status: 'blocked',
        reason: 'queue-full',
      });
      // The rejected 129th step is not queued and consumes neither a sequence
      // number nor any of the 128 commands already accepted on the live route.
      expect(player.pendingMoves.map((move) => move.seq)).toEqual(acceptedSeqs);
      expect(player.pendingMoves.every((move) => move.routeId === 'route-order')).toBe(true);
      expect(player.activeRoute).toEqual({ id: 'route-order', nextSeq: 129 });

      room.cancelPendingMoves(first.playerId!);
      expect(player.pendingMoves).toEqual([]);
      expect(player.activeRoute).toBeNull();

      room.handleMove(first.playerId!, { x: 0, y: 0 }, { x: 1, y: 0 }, 'route-retired', 1);
      room.handleMove(first.playerId!, { x: 0, y: 0 }, { x: 1, y: 0 }, 'route-retired', 2);
      room.cancelPendingMoves(first.playerId!);
      room.handleMove(first.playerId!, { x: 0, y: 0 }, { x: 1, y: 0 }, 'route-retired', 3);
      expect(player.pendingMoves).toEqual([]);
      room.handleMove(first.playerId!, { x: 0, y: 0 }, { x: 1, y: 0 }, 'route-fresh', 1);
      expect(player.pendingMoves.map((move) => ({ routeId: move.routeId, seq: move.seq }))).toEqual([
        { routeId: 'route-fresh', seq: 1 },
      ]);
    } finally {
      room.destroy();
    }
  });

  it('captures a throne, annexes every remaining holding, closes both routes privately, and ends immediately', () => {
    const { room, game, first, second, sentFirst, sentSecond } = startDirectMatch();
    try {
      const firstId = first.playerId!;
      const secondId = second.playerId!;
      game.terrain.fill(TileType.Empty);
      game.owner.fill(0);
      game.army.fill(0);
      const setTile = (x: number, y: number, terrain: number, owner: number, army: number) => {
        const idx = y * 8 + x;
        game.terrain[idx] = terrain;
        game.owner[idx] = owner;
        game.army[idx] = army;
      };
      setTile(1, 1, TileType.Base, firstId, 20);
      setTile(2, 1, TileType.Base, secondId, 1);
      setTile(4, 4, TileType.City, secondId, 7);
      setTile(4, 3, TileType.City, secondId, 2);

      room.handleMove(firstId, { x: 1, y: 1 }, { x: 2, y: 1 }, 'attack-throne', 1);
      room.handleMove(secondId, { x: 4, y: 4 }, { x: 4, y: 3 }, 'evacuate-city', 1);
      sentFirst.length = 0;
      sentSecond.length = 0;
      (room as unknown as { tick(): void }).tick();

      expect(game.terrain[1 * 8 + 2]).toBe(TileType.City);
      expect(game.owner[1 * 8 + 2]).toBe(firstId);
      expect(game.owner[4 * 8 + 4]).toBe(firstId);
      expect(game.owner[3 * 8 + 4]).toBe(firstId);
      // B's second step was already executed normally and its soldiers were
      // inherited by A instead of vanishing with the crown.
      expect(game.army[4 * 8 + 4]).toBe(1);
      expect(game.army[3 * 8 + 4]).toBe(10);
      expect(game.ended).toBe(true);
      expect(game.winnerId).toBe(firstId);
      expect(room.phase).toBe('ended');
      const secondPlayer = room.players.get(secondId)!;
      expect(secondPlayer.eliminated).toBe(true);
      expect(secondPlayer.pendingMoves).toEqual([]);
      expect(secondPlayer.activeRoute).toBeNull();

      const firstReceipt = sentFirst.find((message) => message.type === 'commandResult');
      const secondReceipt = sentSecond.find((message) => message.type === 'commandResult');
      expect(firstReceipt).toMatchObject({ routeId: 'attack-throne', status: 'closed', reason: 'game-ended' });
      expect(secondReceipt).toMatchObject({ routeId: 'evacuate-city', status: 'closed', reason: 'eliminated' });
      const roomState = [...sentFirst, ...sentSecond]
        .reverse()
        .find((message) => message.type === 'roomState');
      expect(roomState?.type === 'roomState' && roomState.room.players.find((p) => p.id === secondId)?.eliminated).toBe(true);

      const ended = [...sentFirst].reverse().find((message) => message.type === 'gameEnded');
      expect(ended?.type === 'gameEnded' && ended).toMatchObject({
        winnerId: firstId,
        rated: true,
      });
      const timeline = [...sentFirst].reverse().find((message) => message.type === 'replayTimeline');
      if (!timeline || timeline.type !== 'replayTimeline') throw new Error('Missing replay timeline');
      expect(timeline.entries.map((entry) => entry.kind)).toEqual(['elimination', 'final']);
      const elimination = timeline.entries[0]!;
      expect(elimination).toMatchObject({
        kind: 'elimination',
        playerId: secondId,
        killerId: firstId,
        tick: game.tick,
        deathTick: game.tick,
        reason: 'throneCaptured',
      });
      expect(timeline.entries[1]).toMatchObject({
        snapshotId: 'final',
        kind: 'final',
        playerId: firstId,
      });

      // The elimination snapshot is the exact tick-start state: the victim's
      // throne is still owned and alive there, before the capturing move.
      sentSecond.length = 0;
      room.sendReplaySnapshot(second, elimination.snapshotId);
      const replay = sentSecond.find((message) => message.type === 'replaySnapshot');
      if (!replay || replay.type !== 'replaySnapshot') throw new Error('Missing replay snapshot');
      const victimBase = 1 * 8 + 2;
      expect(replay.tick).toBe(game.tick - 1);
      expect(replay.view.owner[victimBase]).toBe(secondId);
      expect(replay.view.army[victimBase]).toBe(1);
      expect(replay.view.visible.every((value) => value === 1)).toBe(true);
    } finally {
      room.destroy();
    }
  });

  it('keeps replay timelines and full-map snapshots restricted to spectators and eliminated players', () => {
    const { room, sessions } = startThreePlayerMatch();
    const [first, second, third] = sessions;
    try {
      const firstId = first.session.playerId!;
      const secondId = second.session.playerId!;
      first.sent.length = 0;
      second.sent.length = 0;
      third.sent.length = 0;

      (room as unknown as { eliminatePlayer(player: unknown): void })
        .eliminatePlayer(room.players.get(secondId)!);
      expect(room.phase).toBe('playing');
      expect(room.players.get(firstId)?.eliminated).toBe(false);

      const timeline = second.sent.find((message) => message.type === 'replayTimeline');
      if (!timeline || timeline.type !== 'replayTimeline') throw new Error('Missing victim timeline');
      expect(timeline.entries.length).toBeGreaterThan(0);
      // Still-active players receive neither the replay metadata nor the snapshot.
      expect(first.sent.some((message) => message.type === 'replayTimeline')).toBe(false);
      expect(third.sent.some((message) => message.type === 'replayTimeline')).toBe(false);

      const snapshotId = timeline.entries[0]!.snapshotId;
      let denied: unknown;
      try {
        room.sendReplaySnapshot(first.session, snapshotId);
      } catch (error) {
        denied = error;
      }
      expect(denied).toBeInstanceOf(RoomError);
      expect((denied as RoomError).code).toBe('REPLAY_FORBIDDEN');
      expect(first.sent.some((message) => message.type === 'replaySnapshot')).toBe(false);

      second.sent.length = 0;
      room.sendReplaySnapshot(second.session, snapshotId);
      expect(second.sent.some((message) => message.type === 'replaySnapshot')).toBe(true);

      const spectatorSent: ServerToClientMessage[] = [];
      const spectator = fakeSession(captureSocket(spectatorSent), 'Watcher');
      room.spectate(spectator);
      expect(spectatorSent.some((message) => message.type === 'replayTimeline')).toBe(true);
      spectatorSent.length = 0;
      room.sendReplaySnapshot(spectator, snapshotId);
      expect(spectatorSent.some((message) => message.type === 'replaySnapshot')).toBe(true);
    } finally {
      room.destroy();
    }
  });

  it('shares live focuses only with spectators and the eliminated, and drops dead focuses', () => {
    const { room, game, sessions } = startThreePlayerMatch();
    const [first, second, third] = sessions;
    try {
      const firstId = first.session.playerId!;
      const secondId = second.session.playerId!;
      const thirdId = third.session.playerId!;
      first.sent.length = 0;
      second.sent.length = 0;
      third.sent.length = 0;

      room.setPlayerFocus(firstId, 1, 2);
      // Still-active opponents never receive another player's focus.
      expect(first.sent.some((message) => message.type === 'playerFocus')).toBe(false);
      expect(second.sent.some((message) => message.type === 'playerFocus')).toBe(false);
      expect(third.sent.some((message) => message.type === 'playerFocus')).toBe(false);

      const spectatorSent: ServerToClientMessage[] = [];
      const spectator = fakeSession(captureSocket(spectatorSent), 'Watcher');
      room.spectate(spectator);
      const initial = spectatorSent.find((message) => message.type === 'playerFocuses');
      if (!initial || initial.type !== 'playerFocuses') throw new Error('Missing focus snapshot');
      expect(initial.focuses).toEqual(
        expect.arrayContaining([
          { playerId: firstId, position: { x: 1, y: 2 } },
          { playerId: secondId, position: findBase(game, secondId) },
          { playerId: thirdId, position: findBase(game, thirdId) },
        ]),
      );

      spectatorSent.length = 0;
      room.setPlayerFocus(firstId, 4, 5);
      expect(spectatorSent).toContainEqual({
        type: 'playerFocus',
        playerId: firstId,
        position: { x: 4, y: 5 },
      });
      expect(second.sent.some((message) => message.type === 'playerFocus')).toBe(false);
      expect(third.sent.some((message) => message.type === 'playerFocus')).toBe(false);

      // Out-of-bounds input is ignored rather than broadcast as a bogus focus.
      spectatorSent.length = 0;
      room.setPlayerFocus(firstId, game.width, 0);
      expect(spectatorSent).toHaveLength(0);

      // Eliminating the second seat removes its stale marker for everyone and
      // immediately sends that newly spectating seat the complete focus list.
      spectatorSent.length = 0;
      second.sent.length = 0;
      (room as unknown as { eliminatePlayer(player: unknown): void })
        .eliminatePlayer(room.players.get(secondId)!);
      const afterElimination = second.sent.find((message) => message.type === 'playerFocuses');
      if (!afterElimination || afterElimination.type !== 'playerFocuses') {
        throw new Error('Missing eliminated player focus snapshot');
      }
      expect(afterElimination.focuses).toEqual(
        expect.arrayContaining([
          { playerId: firstId, position: { x: 4, y: 5 } },
          { playerId: thirdId, position: findBase(game, thirdId) },
        ]),
      );
      expect(afterElimination.focuses.some((focus) => focus.playerId === secondId)).toBe(false);
      const watcherAfterElimination = spectatorSent.find(
        (message) => message.type === 'playerFocuses',
      );
      if (!watcherAfterElimination || watcherAfterElimination.type !== 'playerFocuses') {
        throw new Error('Missing watcher focus snapshot after elimination');
      }
      expect(watcherAfterElimination.focuses.some((focus) => focus.playerId === secondId)).toBe(false);
    } finally {
      room.destroy();
    }
  });

  it('keeps explored mountain knowledge after the tile leaves sight, without revealing never-seen terrain', () => {
    const { room, game, first, second } = startDirectMatch();
    try {
      const firstId = first.playerId!;
      const secondId = second.playerId!;
      game.terrain.fill(TileType.Empty);
      game.owner.fill(0);
      game.army.fill(0);
      // This scenario replaces the generated world by hand. Drop knowledge
      // remembered from the random starting spawn, otherwise a cell seen there
      // would leak into the "never seen" assertion below depending on the seed.
      (room as unknown as { terrainMemory: Map<number, Uint8Array> }).terrainMemory.clear();
      game.terrain[3 * 8 + 3] = TileType.Mountain;
      game.owner[2 * 8 + 2] = firstId;
      game.army[2 * 8 + 2] = 2;
      game.terrain[7 * 8 + 7] = TileType.Base;
      game.owner[7 * 8 + 7] = secondId;
      game.army[7 * 8 + 7] = 1;
      const tick = (room as unknown as { tick(): void }).tick.bind(room);
      tick();

      const currentView = () =>
        (room as unknown as { views: Map<number, ViewState> }).views.get(firstId)!;
      let firstView = currentView();
      expect(firstView.visible[3 * 8 + 3]).toBe(1);
      expect(firstView.terrain[3 * 8 + 3]).toBe(TileType.Mountain);
      expect(firstView.terrain[0]).toBe(TileType.Unknown);

      game.owner[2 * 8 + 2] = 0;
      game.army[2 * 8 + 2] = 0;
      game.owner[0 * 8 + 2] = firstId;
      game.army[0 * 8 + 2] = 2;
      tick();
      firstView = currentView();
      expect(firstView.visible[3 * 8 + 3]).toBe(0);
      expect(firstView.terrain[3 * 8 + 3]).toBe(TileType.Mountain);
      expect(firstView.terrain[0]).toBe(TileType.Unknown);
    } finally {
      room.destroy();
    }
  });

  it('ends the match when an occupied Ocean decays away as a player\'s last territory', () => {
    const { room, game, first, second, sentFirst, sentSecond } = startDirectMatch();
    try {
      const firstId = first.playerId!;
      const secondId = second.playerId!;
      game.terrain.fill(TileType.Empty);
      game.owner.fill(0);
      game.army.fill(0);
      (room as unknown as { terrainMemory: Map<number, Uint8Array> }).terrainMemory.clear();
      // Player one has a fortress; player two's only territory is an Ocean with 1 troop.
      game.terrain[1 * 8 + 1] = TileType.Base;
      game.owner[1 * 8 + 1] = firstId;
      game.army[1 * 8 + 1] = 20;
      game.terrain[1 * 8 + 2] = TileType.Ocean;
      game.owner[1 * 8 + 2] = secondId;
      game.army[1 * 8 + 2] = 1;
      clearPendingGameEvents(room);
      sentFirst.length = 0;
      sentSecond.length = 0;

      (room as unknown as { tick(): void }).tick();

      const oceanIdx = 1 * 8 + 2;
      expect(game.terrain[oceanIdx]).toBe(TileType.Ocean);
      expect(game.owner[oceanIdx]).toBe(0);
      expect(game.army[oceanIdx]).toBe(0);
      expect(game.ended).toBe(true);
      expect(game.winnerId).toBe(firstId);
      expect(room.phase).toBe('ended');
      // The elimination came from advanceTick itself: it must still be
      // published, mark the loser as eliminated, and finish the room.
      for (const outgoing of [sentFirst, sentSecond]) {
        const tickMessage = outgoing.find((message) => message.type === 'tick');
        expect(tickMessage?.type === 'tick' && tickMessage.events).toEqual([
          expect.objectContaining({ type: 'playerEliminated', playerId: secondId }),
          expect.objectContaining({
            type: 'gameEnded',
            winnerId: firstId,
            reason: 'lastPlayerStanding',
          }),
        ]);
        expect(outgoing.find((message) => message.type === 'gameEnded')).toMatchObject({
          winnerId: firstId,
          reason: 'lastPlayerStanding',
        });
      }
      expect(room.state().players.find((player) => player.id === secondId)).toMatchObject({
        eliminated: true,
        spectating: true,
      });
      expect(room.state().players.every((player) => player.spectating)).toBe(true);
    } finally {
      room.destroy();
    }
  });

  it('retires a queued route when a replacement connection takes over the seat', () => {
    const { manager, room, game, first, second } = startDirectMatch();
    try {
      const firstId = first.playerId!;
      const secondId = second.playerId!;
      game.terrain.fill(TileType.Empty);
      game.owner.fill(0);
      game.army.fill(0);
      game.terrain[0] = TileType.Base;
      game.owner[0] = firstId;
      game.army[0] = 20;
      game.terrain[7 * 8 + 7] = TileType.Base;
      game.owner[7 * 8 + 7] = secondId;
      game.army[7 * 8 + 7] = 1;
      room.handleMove(firstId, { x: 0, y: 0 }, { x: 1, y: 0 }, 'old-page-route', 1);
      room.handleMove(firstId, { x: 1, y: 0 }, { x: 2, y: 0 }, 'old-page-route', 2);
      const oldPlayer = room.players.get(firstId)!;
      expect(oldPlayer.pendingMoves).toHaveLength(2);

      const replacement = fakeSession(fakeSocket('replacement'), 'First Again', 0, first.user.id);
      const sentReplacement: ServerToClientMessage[] = [];
      replacement.socket = captureSocket(sentReplacement);
      manager.joinRoom(room.id, replacement);
      expect(oldPlayer.pendingMoves).toEqual([]);
      expect(oldPlayer.activeRoute).toBeNull();
      expect(oldPlayer.socket).toBe(replacement.socket);

      sentReplacement.length = 0;
      const tick = (room as unknown as { tick(): void }).tick.bind(room);
      tick();
      tick();
      expect(game.owner[1]).toBe(0);
      expect(game.owner[2]).toBe(0);
      expect(sentReplacement.some((message) => message.type === 'commandResult')).toBe(false);

      room.handleMove(firstId, { x: 0, y: 0 }, { x: 1, y: 0 }, 'old-page-route', 3);
      expect(oldPlayer.pendingMoves).toEqual([]);
      room.handleMove(firstId, { x: 0, y: 0 }, { x: 1, y: 0 }, 'fresh-page-route', 1);
      expect(oldPlayer.pendingMoves.map((move) => ({ routeId: move.routeId, seq: move.seq }))).toEqual([
        { routeId: 'fresh-page-route', seq: 1 },
      ]);
      sentReplacement.length = 0;
      tick();
      expect(sentReplacement.find((message) => message.type === 'commandResult')).toMatchObject({
        routeId: 'fresh-page-route',
        seq: 1,
        status: 'ok',
      });
    } finally {
      room.destroy();
    }
  });

  it('attaches match-wide standings that include armies outside a player fog view', () => {
    const { room, game, first, second, sentFirst } = startDirectMatch();
    try {
      const firstView = (room as unknown as { views: Map<number, ViewState> }).views.get(first.playerId!);
      if (!firstView) throw new Error('Missing first player view');
      const hiddenIdx = firstView.visible.findIndex((visible) => visible === 0);
      expect(hiddenIdx).toBeGreaterThanOrEqual(0);
      expect(firstView.visible[hiddenIdx]).toBe(0);
      game.owner[hiddenIdx] = second.playerId!;
      game.army[hiddenIdx] = 999;
      sentFirst.length = 0;
      (room as unknown as { tick: () => void }).tick();
      const expected = new Map<number, { land: number; army: number }>();
      for (const player of game.players) expected.set(player.id, { land: 0, army: 0 });
      for (let idx = 0; idx < game.owner.length; idx += 1) {
        const total = expected.get(game.owner[idx]);
        if (!total) continue;
        total.land += 1;
        total.army += game.army[idx];
      }
      const tickMessage = sentFirst.find((message) => message.type === 'tick');
      if (!tickMessage || tickMessage.type !== 'tick') throw new Error('Expected a tick message');
      expect(tickMessage.standings).toEqual(
        game.players.map((player) => ({
          playerId: player.id,
          land: expected.get(player.id)?.land,
          army: expected.get(player.id)?.army,
        })),
      );
      const hiddenStanding = tickMessage.standings?.find((standing) => standing.playerId === second.playerId);
      expect(hiddenStanding?.army).toBeGreaterThanOrEqual(999);
      expect(hiddenStanding?.land).toBe(expected.get(second.playerId!)?.land);
    } finally {
      room.destroy();
    }
  });

  it('queues split and ordinary moves, then forwards split to resolveMoves', () => {
    const { room, game, first, second, sentFirst, sentSecond } = startDirectMatch();
    try {
      const firstId = first.playerId!;
      const secondId = second.playerId!;
      game.terrain.fill(TileType.Empty);
      game.owner.fill(0);
      game.army.fill(0);
      const setTile = (x: number, y: number, terrain: number, owner: number, army: number) => {
        const idx = tileIndex(x, y, game.width);
        game.terrain[idx] = terrain;
        game.owner[idx] = owner;
        game.army[idx] = army;
      };
      setTile(0, 0, TileType.Base, firstId, 1);
      setTile(1, 1, TileType.Empty, firstId, 9);
      setTile(2, 1, TileType.Empty, 0, 0);
      setTile(7, 7, TileType.Base, secondId, 1);
      setTile(6, 6, TileType.Empty, secondId, 5);
      setTile(5, 6, TileType.Empty, 0, 0);
      const memory = (room as unknown as { terrainMemory: Map<number, Uint8Array> }).terrainMemory;
      memory.clear();
      (room as unknown as { views: Map<number, ViewState> }).views = createViews(game, memory);

      room.handleMove(firstId, { x: 1, y: 1 }, { x: 2, y: 1 }, 'split-route', 1, true);
      room.handleMove(secondId, { x: 6, y: 6 }, { x: 5, y: 6 }, 'normal-route', 1);
      expect(room.players.get(firstId)?.pendingMoves[0]).toMatchObject({ split: true });
      expect(room.players.get(secondId)?.pendingMoves[0]).not.toHaveProperty('split');

      sentFirst.length = 0;
      sentSecond.length = 0;
      (room as unknown as { tick(): void }).tick();

      expect(game.army[tileIndex(1, 1, 8)]).toBe(5);
      expect(game.army[tileIndex(2, 1, 8)]).toBe(4);
      expect(game.army[tileIndex(6, 6, 8)]).toBe(1);
      expect(game.army[tileIndex(5, 6, 8)]).toBe(4);
      const firstTick = sentFirst.find((message) => message.type === 'tick');
      const secondTick = sentSecond.find((message) => message.type === 'tick');
      expect(firstTick?.type === 'tick' && firstTick.events).toContainEqual(
        expect.objectContaining({ type: 'moveResolved', playerId: firstId, troopsMoved: 4 }),
      );
      expect(secondTick?.type === 'tick' && secondTick.events).toContainEqual(
        expect.objectContaining({ type: 'moveResolved', playerId: secondId, troopsMoved: 4 }),
      );
    } finally {
      room.destroy();
    }
  });

  it('clears a deleted map from waiting rooms, resets votes, and notifies room lists', () => {
    const mapStore = new MapStore(null);
    const terrain = new Uint8Array(16).fill(TileType.Empty);
    terrain[0] = TileType.Base;
    terrain[1] = TileType.Base;
    const map = mapStore.publish({
      name: '等待中删除',
      width: 4,
      height: 4,
      tiles: encodeTileGrid(terrain),
    });
    const manager = new RoomManager(CONFIG, 1000, mapStore, undefined, 0);
    let roomListUpdates = 0;
    manager.onRoomsChanged = () => {
      roomListUpdates += 1;
    };
    const sentFirst: ServerToClientMessage[] = [];
    const sentSecond: ServerToClientMessage[] = [];
    const first = fakeSession(captureSocket(sentFirst), 'First');
    const second = fakeSession(captureSocket(sentSecond), 'Second');
    const room = manager.createRoom();
    manager.joinRoom(room.id, first);
    manager.joinRoom(room.id, second);
    try {
      room.setMap(first.playerId!, map.id);
      room.setVote(first.playerId!, true);
      expect(room.state().votes.voted).toBe(1);
      sentFirst.length = 0;
      sentSecond.length = 0;
      roomListUpdates = 0;

      mapStore.delete(map.id);

      expect(mapStore.get(map.id)).toBeUndefined();
      expect(room.phase).toBe('waiting');
      expect(room.state()).toMatchObject({ mapId: null, mapName: null, votes: { voted: 0 } });
      expect(room.summary().mapName).toBeNull();
      expect(room.players.get(first.playerId!)?.voted).toBe(false);
      expect(roomListUpdates).toBeGreaterThan(0);
      for (const outgoing of [sentFirst, sentSecond]) {
        const lastState = [...outgoing].reverse().find((message) => message.type === 'roomState');
        expect(lastState?.type === 'roomState' && lastState.room).toMatchObject({
          mapId: null,
          mapName: null,
          votes: { voted: 0 },
        });
      }
    } finally {
      manager.destroyAll();
    }
  });

  it('leaves an in-progress match unaffected when its preset map is deleted', () => {
    const mapStore = new MapStore(null);
    const terrain = new Uint8Array(16).fill(TileType.Empty);
    terrain[0] = TileType.Base;
    terrain[1] = TileType.Base;
    const map = mapStore.publish({
      name: '对局中删除',
      width: 4,
      height: 4,
      tiles: encodeTileGrid(terrain),
    });
    const manager = new RoomManager({ ...CONFIG, tickMs: 60_000 }, 1000, mapStore, undefined, 0);
    const first = fakeSession(captureSocket([]), 'First');
    const second = fakeSession(captureSocket([]), 'Second');
    const room = manager.createRoom();
    manager.joinRoom(room.id, first);
    manager.joinRoom(room.id, second);
    try {
      room.setMap(first.playerId!, map.id);
      room.setVote(first.playerId!, true);
      room.setVote(second.playerId!, true);
      expect(room.phase).toBe('playing');

      manager.deleteMap(map.id);

      expect(mapStore.get(map.id)).toBeUndefined();
      expect(room.phase).toBe('playing');
      expect(room.mapId).toBe(map.id);
      expect(room.mapName).toBe(map.name);
      expect((room as unknown as { game: GameState | null }).game).not.toBeNull();
      expect(() => (room as unknown as { tick(): void }).tick()).not.toThrow();
    } finally {
      manager.destroyAll();
    }
  });

  it('skips empty ticks and only attaches standings when they change', () => {
    const { room, game, first, second, sentFirst, sentSecond } = startDirectMatch();
    try {
      const firstId = first.playerId!;
      const secondId = second.playerId!;
      game.terrain.fill(TileType.Neutral);
      game.owner.fill(0);
      game.army.fill(0);
      const setTile = (x: number, y: number, owner: number, army: number) => {
        const idx = tileIndex(x, y, game.width);
        game.owner[idx] = owner;
        game.army[idx] = army;
      };
      setTile(1, 1, firstId, 5);
      setTile(2, 1, firstId, 1);
      setTile(6, 6, secondId, 5);
      const memory = (room as unknown as { terrainMemory: Map<number, Uint8Array> }).terrainMemory;
      memory.clear();
      (room as unknown as { views: Map<number, ViewState> }).views = createViews(game, memory);
      sentFirst.length = 0;
      sentSecond.length = 0;
      const tick = (room as unknown as { tick(): void }).tick.bind(room);

      // Tick 1: the board was replaced, so standings changed even though there
      // are no visible diffs or events yet.
      tick();
      expect(game.tick).toBe(1);
      const firstInitial = sentFirst.find((message) => message.type === 'tick');
      const secondInitial = sentSecond.find((message) => message.type === 'tick');
      expect(firstInitial?.type === 'tick' && firstInitial.standings).toBeDefined();
      expect(secondInitial?.type === 'tick' && secondInitial.standings).toBeDefined();

      sentFirst.length = 0;
      sentSecond.length = 0;
      room.handleMove(firstId, { x: 1, y: 1 }, { x: 2, y: 1 }, 'same-standings', 1);

      // Tick 2: visible movement changes the first player's view, but total
      // army/land stay the same, so standings must be omitted.
      tick();
      expect(game.tick).toBe(2);
      expect(game.army[tileIndex(1, 1, 8)]).toBe(1);
      expect(game.army[tileIndex(2, 1, 8)]).toBe(5);
      const firstMoveTick = sentFirst.find((message) => message.type === 'tick');
      expect(firstMoveTick?.type).toBe('tick');
      if (firstMoveTick?.type === 'tick') {
        expect(firstMoveTick.tick).toBe(2);
        expect(firstMoveTick.events.some((event) => event.type === 'moveResolved')).toBe(true);
        expect(firstMoveTick.standings).toBeUndefined();
      }
      expect(sentSecond.some((message) => message.type === 'tick')).toBe(false);

      sentFirst.length = 0;
      sentSecond.length = 0;

      // Tick 3: authoritative game.tick still advances, but neither player
      // needs an empty tick packet.
      tick();
      expect(game.tick).toBe(3);
      expect(sentFirst.some((message) => message.type === 'tick')).toBe(false);
      expect(sentSecond.some((message) => message.type === 'tick')).toBe(false);
    } finally {
      room.destroy();
    }
  });
  it('only notifies lobby listeners when the visible room summary changes', () => {
    const manager = new RoomManager(CONFIG, 1000, undefined, undefined, 0);
    const first = fakeSession(captureSocket([]), 'Host');
    const second = fakeSession(captureSocket([]), 'Guest');
    const room = manager.createRoom();
    manager.joinRoom(room.id, first);
    manager.joinRoom(room.id, second);
    try {
      let changes = 0;
      manager.onRoomsChanged = () => {
        changes += 1;
      };
      room.setVote(first.playerId!, true);
      room.updateSettings(first.playerId!, { speed: 2 });
      expect(changes).toBe(0);
      room.transferHost(first.playerId!, second.playerId!);
      expect(changes).toBe(1);
      room.setRated(second.playerId!, false);
      expect(changes).toBe(2);
      room.setVote(first.playerId!, true);
      room.setVote(second.playerId!, true);
      expect(room.phase).toBe('playing');
      expect(changes).toBeGreaterThan(2);
    } finally {
      manager.destroyAll();
    }
  });

  it('skips offline seats, then reconnects with a fresh snapshot baseline', () => {
    const { room, game, second, manager, sentFirst, sentSecond } = startDirectMatch();
    try {
      const secondId = second.playerId!;
      const base = findBase(game, secondId);
      const baseIdx = tileIndex(base.x, base.y, game.width);

      room.disconnect(secondId, second.socket);
      sentFirst.length = 0;
      sentSecond.length = 0;
      game.army[baseIdx] = 123;
      (room as unknown as { tick(): void }).tick();

      expect(sentFirst.some((message) => message.type === 'tick')).toBe(true);
      expect(sentSecond.some((message) => message.type === 'tick')).toBe(false);
      // No fog view is built or retained for the offline seat.
      expect(getViews(room).has(secondId)).toBe(false);

      const replacementSent: ServerToClientMessage[] = [];
      const replacement = fakeSession(captureSocket(replacementSent), 'Second Again', 0, second.user.id);
      manager.joinRoom(room.id, replacement);
      const started = replacementSent.find((message) => message.type === 'gameStarted');
      expect(started?.type === 'gameStarted' && started.incomeRules).toEqual({
        baseIncome: game.config.baseIncome,
        cityIncome: game.config.cityIncome,
        globalEveryTicks: game.config.globalIncomeEveryTicks,
      });
      expect(started?.type === 'gameStarted' && started.income).toBeDefined();
      const snapshot = replacementSent.find((message) => message.type === 'snapshot');
      expect(snapshot?.type).toBe('snapshot');
      if (snapshot?.type === 'snapshot') {
        expect(snapshot.tick).toBe(game.tick);
        expect(snapshot.income).toBeDefined();
        expect(snapshot.view.army[baseIdx]).toBe(124);
        expect(snapshot.view.owner[baseIdx]).toBe(secondId);
        expect(snapshot.view.visible[baseIdx]).toBe(1);
      }

      const freshView = getViews(room).get(secondId);
      if (!freshView) throw new Error('Missing fresh reconnect view');
      const baseline = cloneView(freshView);
      const baselineTick = game.tick;
      replacementSent.length = 0;
      game.army[baseIdx] = 200;
      (room as unknown as { tick(): void }).tick();
      const tickMessage = replacementSent.find((message) => message.type === 'tick');
      if (!tickMessage || tickMessage.type !== 'tick') throw new Error('Expected reconnect diff tick');
      applyLocalEconomyForTest(baseline, baselineTick, game.tick, game);
      applyDiffs(baseline, tickMessage.diffs);
      const current = getViews(room).get(secondId)!;
      expect(Array.from(baseline.terrain)).toEqual(Array.from(current.terrain));
      expect(Array.from(baseline.owner)).toEqual(Array.from(current.owner));
      expect(Array.from(baseline.army)).toEqual(Array.from(current.army));
      expect(Array.from(baseline.visible)).toEqual(Array.from(current.visible));
    } finally {
      room.destroy();
    }
  });

  it('shares one full-map view among spectators while active seats stay fogged', () => {
    const { manager, room, game, sessions } = startThreePlayerMatch();
    try {
      const activeId = sessions[0]!.session.playerId!;
      const spectatorIds = [sessions[1]!.session.playerId!, sessions[2]!.session.playerId!];
      const before = new Map<number, ViewState>();
      const beforeTick = game.tick;
      for (const entry of sessions) {
        const view = getViews(room).get(entry.session.playerId!);
        if (!view) throw new Error('Missing initial view');
        before.set(entry.session.playerId!, cloneView(view));
        entry.sent.length = 0;
      }
      for (const id of spectatorIds) {
        const player = room.players.get(id)!;
        player.eliminated = true;
        player.spectating = true;
      }

      (room as unknown as { tick(): void }).tick();
      const firstSpectator = getViews(room).get(spectatorIds[0]);
      const secondSpectator = getViews(room).get(spectatorIds[1]);
      expect(firstSpectator).toBeDefined();
      expect(firstSpectator).toBe(secondSpectator);
      if (!firstSpectator) return;
      expect(Array.from(firstSpectator.visible).every((value) => value === 1)).toBe(true);
      expect(Array.from(firstSpectator.terrain)).toEqual(Array.from(game.terrain));
      expect(Array.from(firstSpectator.owner)).toEqual(Array.from(game.owner));
      expect(Array.from(firstSpectator.army)).toEqual(Array.from(game.army));
      const activeView = getViews(room).get(activeId)!;
      expect(Array.from(activeView.visible).some((value) => value === 0)).toBe(true);
      const beforeActive = before.get(activeId)!;
      const activeTick = sessions[0]!.sent.find((message) => message.type === 'tick');
      if (activeTick?.type === 'tick') {
        for (const diff of activeTick.diffs) {
          const idx = diff.y * game.width + diff.x;
          expect(beforeActive.visible[idx]).toBe(1);
          expect(diff.visible).toBe(1);
        }
      }

      for (const [index, id] of spectatorIds.entries()) {
        const tickMessage = sessions[index + 1]!.sent.find((message) => message.type === 'tick');
        if (!tickMessage || tickMessage.type !== 'tick') throw new Error('Expected spectator tick');
        const applied = cloneView(before.get(id)!);
        applyLocalEconomyForTest(applied, beforeTick, game.tick, game);
        applyDiffs(applied, tickMessage.diffs);
        expect(Array.from(applied.visible)).toEqual(Array.from(firstSpectator.visible));
        expect(Array.from(applied.terrain)).toEqual(Array.from(firstSpectator.terrain));
        expect(Array.from(applied.owner)).toEqual(Array.from(firstSpectator.owner));
        expect(Array.from(applied.army)).toEqual(Array.from(firstSpectator.army));
      }
    } finally {
      manager.destroyAll();
    }
  });

  it('defers an active tick under backpressure but never sends a move receipt before it', () => {
    const { room, game, first, second, sentFirst } = startDirectMatch();
    try {
      const firstId = first.playerId!;
      const secondId = second.playerId!;
      game.terrain.fill(TileType.Empty);
      game.owner.fill(0);
      game.army.fill(0);
      const setTile = (x: number, y: number, terrain: number, owner: number, army: number) => {
        const idx = tileIndex(x, y, game.width);
        game.terrain[idx] = terrain;
        game.owner[idx] = owner;
        game.army[idx] = army;
      };
      setTile(0, 0, TileType.Base, firstId, 50);
      setTile(7, 7, TileType.Base, secondId, 50);
      const memory = (room as unknown as { terrainMemory: Map<number, Uint8Array> }).terrainMemory;
      memory.clear();
      (room as unknown as { views: Map<number, ViewState> }).views = createViews(game, memory);
      const initialView = getViews(room).get(firstId)!;
      const beforeView = cloneView(initialView);
      const beforeTick = game.tick;
      const firstSocket = first.socket as unknown as { bufferedAmount: number };
      firstSocket.bufferedAmount = 1024 * 1024;
      sentFirst.length = 0;
      const tick = (room as unknown as { tick(): void }).tick.bind(room);

      // Income/standings changes can be deferred while the socket queue drains.
      tick();
      expect(sentFirst.some((message) => message.type === 'tick')).toBe(false);
      expect(getViews(room).get(firstId)).toBe(initialView);

      // A dispatched move needs an ordered receipt, so its tick is forced out
      // first and the merged diff still starts from the last delivered view.
      room.handleMove(firstId, { x: 0, y: 0 }, { x: 1, y: 0 }, 'bp-route', 1);
      tick();
      const tickIndex = sentFirst.findIndex((message) => message.type === 'tick');
      const receiptIndex = sentFirst.findIndex(
        (message) => message.type === 'commandResult' && message.routeId === 'bp-route' && message.seq === 1,
      );
      expect(tickIndex).toBeGreaterThanOrEqual(0);
      expect(receiptIndex).toBeGreaterThan(tickIndex);
      const tickMessage = sentFirst[tickIndex];
      if (!tickMessage || tickMessage.type !== 'tick') throw new Error('Expected merged tick');
      const receipt = sentFirst[receiptIndex];
      expect(receipt?.type === 'commandResult' && receipt.status).toBe('ok');

      const applied = cloneView(beforeView);
      applyLocalEconomyForTest(applied, beforeTick, game.tick, game);
      applyDiffs(applied, tickMessage.diffs);
      const current = getViews(room).get(firstId)!;
      expect(Array.from(applied.visible)).toEqual(Array.from(current.visible));
      expect(Array.from(applied.terrain)).toEqual(Array.from(current.terrain));
      expect(Array.from(applied.owner)).toEqual(Array.from(current.owner));
      expect(Array.from(applied.army)).toEqual(Array.from(current.army));
      expect(
        tickMessage.events.some(
          (event) => event.type === 'moveResolved' && event.playerId === firstId && event.to.x === 1,
        ),
      ).toBe(true);
      expect(
        tickMessage.events.some(
          (event) => event.type === 'tileCaptured' && event.x === 1 && event.y === 0,
        ),
      ).toBe(true);
      expect(tickMessage.standings).toBeDefined();
    } finally {
      room.destroy();
    }
  });
  it('coalesces a fog-visible event with a skipped active tick and flushes it intact', () => {
    const { room, game, first, second, sentFirst } = startDirectMatch();
    try {
      const firstId = first.playerId!;
      const secondId = second.playerId!;
      game.terrain.fill(TileType.Empty);
      game.owner.fill(0);
      game.army.fill(0);
      const setTile = (x: number, y: number, terrain: number, owner: number, army: number) => {
        const idx = tileIndex(x, y, game.width);
        game.terrain[idx] = terrain;
        game.owner[idx] = owner;
        game.army[idx] = army;
      };
      setTile(0, 0, TileType.Base, firstId, 100);
      setTile(2, 0, TileType.Empty, firstId, 50);
      setTile(1, 0, TileType.Empty, secondId, 2);
      setTile(7, 7, TileType.Base, secondId, 10);
      const memory = (room as unknown as { terrainMemory: Map<number, Uint8Array> }).terrainMemory;
      memory.clear();
      (room as unknown as { views: Map<number, ViewState> }).views = createViews(game, memory);
      const beforeTick = game.tick;
      const beforeView = cloneView(getViews(room).get(firstId)!);
      const firstSocket = first.socket as unknown as { bufferedAmount: number };
      firstSocket.bufferedAmount = 1024 * 1024;
      sentFirst.length = 0;

      // The second player's repelled attack is visible to the first player, but
      // the first player has no receipt of their own, so their tick is deferred
      // and the visible event waits with it.
      room.handleMove(secondId, { x: 1, y: 0 }, { x: 2, y: 0 }, 'second-route', 1);
      const tick = (room as unknown as { tick(): void }).tick.bind(room);
      tick();
      expect(sentFirst.some((message) => message.type === 'tick')).toBe(false);

      firstSocket.bufferedAmount = 0;
      sentFirst.length = 0;
      tick();
      const tickMessage = sentFirst.find((message) => message.type === 'tick');
      if (!tickMessage || tickMessage.type !== 'tick') throw new Error('Expected deferred event tick');
      expect(
        tickMessage.events.some(
          (event) => event.type === 'moveResolved' && event.playerId === secondId && event.result === 'repelled',
        ),
      ).toBe(true);
      const applied = cloneView(beforeView);
      applyLocalEconomyForTest(applied, beforeTick, game.tick, game);
      applyDiffs(applied, tickMessage.diffs);
      const current = getViews(room).get(firstId)!;
      expect(Array.from(applied.visible)).toEqual(Array.from(current.visible));
      expect(Array.from(applied.terrain)).toEqual(Array.from(current.terrain));
      expect(Array.from(applied.owner)).toEqual(Array.from(current.owner));
      expect(Array.from(applied.army)).toEqual(Array.from(current.army));
    } finally {
      room.destroy();
    }
  });

  it('sends zero tick packets for 24 pure base/city/global income ticks, then diffs the next move', () => {
    const { room, game, first, second, sentFirst, sentSecond } = startDirectMatch();
    try {
      const firstId = first.playerId!;
      const secondId = second.playerId!;
      game.terrain.fill(TileType.Empty);
      game.owner.fill(0);
      game.army.fill(0);
      const setTile = (x: number, y: number, terrain: number, owner: number, army: number) => {
        const idx = tileIndex(x, y, game.width);
        game.terrain[idx] = terrain;
        game.owner[idx] = owner;
        game.army[idx] = army;
      };
      setTile(0, 0, TileType.Base, firstId, 10);
      setTile(1, 0, TileType.City, firstId, 20);
      setTile(2, 0, TileType.Empty, firstId, 5);
      setTile(7, 7, TileType.Base, secondId, 30);
      resetRoomEconomyBaseline(room, game);
      sentFirst.length = 0;
      sentSecond.length = 0;
      const tick = (room as unknown as { tick(): void }).tick.bind(room);
      const baselineView = cloneView(getViews(room).get(firstId)!);

      for (let index = 0; index < 24; index += 1) tick();

      expect(game.tick).toBe(24);
      expect(sentFirst.some((message) => message.type === 'tick')).toBe(false);
      expect(sentSecond.some((message) => message.type === 'tick')).toBe(false);
      expect(game.army[tileIndex(0, 0, game.width)]).toBe(35);
      expect(game.army[tileIndex(1, 0, game.width)]).toBe(45);
      expect(game.army[tileIndex(2, 0, game.width)]).toBe(6);
      expect(game.army[tileIndex(7, 7, game.width)]).toBe(55);

      room.handleMove(firstId, { x: 2, y: 0 }, { x: 3, y: 0 }, 'after-income', 1);
      tick();
      const tickMessage = sentFirst.find((message) => message.type === 'tick');
      if (!tickMessage || tickMessage.type !== 'tick') throw new Error('Expected move tick');
      expect(tickMessage.tick).toBe(25);
      expect(
        tickMessage.diffs.some(
          (diff) =>
            (diff.x === 0 && diff.y === 0) || (diff.x === 1 && diff.y === 0),
        ),
      ).toBe(false);

      const client = cloneView(baselineView);
      applyLocalEconomyForTest(client, 0, game.tick, game);
      applyDiffs(client, tickMessage.diffs);
      const current = getViews(room).get(firstId)!;
      expect(Array.from(client.visible)).toEqual(Array.from(current.visible));
      expect(Array.from(client.terrain)).toEqual(Array.from(current.terrain));
      expect(Array.from(client.owner)).toEqual(Array.from(current.owner));
      expect(Array.from(client.army)).toEqual(Array.from(current.army));
    } finally {
      room.destroy();
    }
  });

  it('publishes occupied-ocean decay and its income summary instead of stripping it', () => {
    const { room, game, first, second, sentFirst } = startDirectMatch();
    try {
      const firstId = first.playerId!;
      const secondId = second.playerId!;
      game.terrain.fill(TileType.Empty);
      game.owner.fill(0);
      game.army.fill(0);
      const setTile = (x: number, y: number, terrain: number, owner: number, army: number) => {
        const idx = tileIndex(x, y, game.width);
        game.terrain[idx] = terrain;
        game.owner[idx] = owner;
        game.army[idx] = army;
      };
      setTile(0, 0, TileType.Base, firstId, 20);
      setTile(1, 0, TileType.Ocean, firstId, 1);
      setTile(7, 7, TileType.Base, secondId, 20);
      resetRoomEconomyBaseline(room, game);
      sentFirst.length = 0;
      const baselineView = cloneView(getViews(room).get(firstId)!);

      (room as unknown as { tick(): void }).tick();
      const tickMessage = sentFirst.find((message) => message.type === 'tick');
      if (!tickMessage || tickMessage.type !== 'tick') throw new Error('Expected ocean tick');
      expect(tickMessage.diffs.some((diff) => diff.x === 1 && diff.y === 0)).toBe(true);
      expect(tickMessage.income).toBeDefined();
      expect(tickMessage.standings).toBeDefined();
      expect(game.owner[tileIndex(1, 0, game.width)]).toBe(0);

      const client = cloneView(baselineView);
      applyLocalEconomyForTest(client, 0, game.tick, game);
      applyDiffs(client, tickMessage.diffs);
      const current = getViews(room).get(firstId)!;
      expect(Array.from(client.visible)).toEqual(Array.from(current.visible));
      expect(Array.from(client.terrain)).toEqual(Array.from(current.terrain));
      expect(Array.from(client.owner)).toEqual(Array.from(current.owner));
      expect(Array.from(client.army)).toEqual(Array.from(current.army));
    } finally {
      room.destroy();
    }
  });

  it('publishes a fog-boundary visibility change and keeps the sparse client baseline aligned', () => {
    const { room, game, first, second, sentFirst } = startDirectMatch();
    try {
      const firstId = first.playerId!;
      const secondId = second.playerId!;
      game.terrain.fill(TileType.Empty);
      game.owner.fill(0);
      game.army.fill(0);
      const setTile = (x: number, y: number, terrain: number, owner: number, army: number) => {
        const idx = tileIndex(x, y, game.width);
        game.terrain[idx] = terrain;
        game.owner[idx] = owner;
        game.army[idx] = army;
      };
      setTile(0, 0, TileType.Empty, firstId, 10);
      setTile(7, 7, TileType.Base, firstId, 20);
      setTile(2, 0, TileType.Empty, secondId, 10);
      setTile(5, 5, TileType.Base, secondId, 20);
      resetRoomEconomyBaseline(room, game);
      sentFirst.length = 0;
      const baselineView = cloneView(getViews(room).get(firstId)!);
      const enemyIdx = tileIndex(2, 0, game.width);
      expect(baselineView.visible[enemyIdx]).toBe(0);

      room.handleMove(firstId, { x: 0, y: 0 }, { x: 1, y: 0 }, 'reveal-enemy', 1);
      (room as unknown as { tick(): void }).tick();
      const tickMessage = sentFirst.find((message) => message.type === 'tick');
      if (!tickMessage || tickMessage.type !== 'tick') throw new Error('Expected visibility tick');
      expect(
        tickMessage.diffs.some(
          (diff) =>
            diff.x === 2 &&
            diff.y === 0 &&
            diff.visible === 1 &&
            diff.owner === secondId,
        ),
      ).toBe(true);

      const client = cloneView(baselineView);
      applyLocalEconomyForTest(client, 0, game.tick, game);
      applyDiffs(client, tickMessage.diffs);
      const current = getViews(room).get(firstId)!;
      expect(Array.from(client.visible)).toEqual(Array.from(current.visible));
      expect(Array.from(client.terrain)).toEqual(Array.from(current.terrain));
      expect(Array.from(client.owner)).toEqual(Array.from(current.owner));
      expect(Array.from(client.army)).toEqual(Array.from(current.army));
    } finally {
      room.destroy();
    }
  });

  it('reconciles hidden standings without leaking a fogged army diff, then skips the next pure tick', () => {
    const { room, game, first, second, sentFirst } = startDirectMatch();
    try {
      const firstId = first.playerId!;
      const secondId = second.playerId!;
      game.terrain.fill(TileType.Empty);
      game.owner.fill(0);
      game.army.fill(0);
      const setTile = (x: number, y: number, terrain: number, owner: number, army: number) => {
        const idx = tileIndex(x, y, game.width);
        game.terrain[idx] = terrain;
        game.owner[idx] = owner;
        game.army[idx] = army;
      };
      setTile(0, 0, TileType.Base, firstId, 20);
      setTile(7, 7, TileType.Base, secondId, 20);
      setTile(5, 5, TileType.Empty, secondId, 10);
      resetRoomEconomyBaseline(room, game);
      sentFirst.length = 0;
      const hiddenIdx = tileIndex(5, 5, game.width);
      expect(getViews(room).get(firstId)!.visible[hiddenIdx]).toBe(0);

      game.army[hiddenIdx] += 50;
      const tick = (room as unknown as { tick(): void }).tick.bind(room);
      tick();
      const tickMessage = sentFirst.find((message) => message.type === 'tick');
      if (!tickMessage || tickMessage.type !== 'tick') throw new Error('Expected standings tick');
      expect(tickMessage.diffs.some((diff) => diff.x === 5 && diff.y === 5)).toBe(false);
      const secondStanding = tickMessage.standings?.find((standing) => standing.playerId === secondId);
      expect(secondStanding?.army).toBeGreaterThanOrEqual(80);

      sentFirst.length = 0;
      tick();
      expect(sentFirst.some((message) => message.type === 'tick')).toBe(false);
    } finally {
      room.destroy();
    }
  });

  it('qualifies a first king sighting once, pins the observer tile to 1, and notifies only the two sides', () => {
    const { room, game, sessions } = startThreePlayerMatch();
    const [first, second, third] = sessions;
    try {
      const observerId = first!.session.playerId!;
      const ownerId = second!.session.playerId!;
      const setTile = (x: number, y: number, terrain: number, owner: number, army: number) => {
        const idx = tileIndex(x, y, game.width);
        game.terrain[idx] = terrain;
        game.owner[idx] = owner;
        game.army[idx] = army;
      };
      game.terrain.fill(TileType.Empty);
      game.owner.fill(0);
      game.army.fill(0);
      setTile(0, 0, TileType.Base, observerId, 10);
      setTile(1, 1, TileType.Empty, observerId, 8);
      setTile(2, 1, TileType.Base, ownerId, 12);
      setTile(6, 6, TileType.Base, third!.session.playerId!, 10);
      resetRoomEconomyBaseline(room, game);
      (room as unknown as { discoveredKingPairs: Set<string> }).discoveredKingPairs.clear();
      for (const player of room.players.values()) player.pendingEvents = [];
      for (const entry of sessions) entry.sent.length = 0;

      const tick = (room as unknown as { tick(): void }).tick.bind(room);
      tick();

      const scoutIdx = tileIndex(1, 1, game.width);
      expect(game.army[scoutIdx]).toBe(1);
      const observerTickMessage = first!.sent.find((message) => message.type === 'tick');
      if (!observerTickMessage || observerTickMessage.type !== 'tick') {
        throw new Error('Expected observer discovery tick');
      }
      expect(observerTickMessage.events.filter((event) => event.type === 'kingDiscovered')).toEqual([
        {
          type: 'kingDiscovered',
          tick: 1,
          observerId,
          ownerId,
          king: { x: 2, y: 1 },
          triggerTile: { x: 1, y: 1 },
          armyBefore: 8,
          armyAfter: 1,
        },
      ]);
      const ownerTickMessage = second!.sent.find((message) => message.type === 'tick');
      if (!ownerTickMessage || ownerTickMessage.type !== 'tick') {
        throw new Error('Expected owner discovery tick');
      }
      expect(ownerTickMessage.events.filter((event) => event.type === 'kingDiscovered')).toEqual([
        {
          type: 'kingDiscovered',
          tick: 1,
          observerId: null,
          ownerId,
          king: { x: 2, y: 1 },
          triggerTile: null,
          armyBefore: 0,
          armyAfter: 0,
        },
      ]);
      const thirdTicks = third!.sent.filter((message) => message.type === 'tick');
      for (const message of thirdTicks) {
        if (message.type !== 'tick') continue;
        expect(message.events.some((event) => event.type === 'kingDiscovered')).toBe(false);
      }
      // The observer's own delivered view carries the authoritative 8 -> 1
      // diff, so the client needs no self-computed tile mutation.
      const observerTick = first!.sent.find((message) => message.type === 'tick');
      expect(observerTick?.type === 'tick' && observerTick.diffs).toContainEqual(
        expect.objectContaining({ x: 1, y: 1, army: 1 }),
      );

      // Later ticks still show the troop at 1 but never repeat the one-shot
      // event, even though the same tiles remain adjacent.
      for (const entry of sessions) entry.sent.length = 0;
      tick();
      for (const entry of sessions) {
        const repeated = entry.sent.filter(
          (message) => message.type === 'tick' && message.events.some((event) => event.type === 'kingDiscovered'),
        );
        expect(repeated).toEqual([]);
      }
      expect(game.army[scoutIdx]).toBe(1);
    } finally {
      room.destroy();
    }
  });

  it('queues opening adjacent-throne notices into the next regular tick without reducing either throne', () => {
    const mapStore = new MapStore(null);
    const terrain = new Uint8Array(16).fill(TileType.Empty);
    terrain[0] = TileType.Base;
    terrain[1] = TileType.Base;
    const map = mapStore.publish({
      name: '相邻王城开局',
      width: 4,
      height: 4,
      tiles: encodeTileGrid(terrain),
    });
    const manager = new RoomManager({ ...CONFIG, tickMs: 60_000 }, 1000, mapStore, undefined, 0);
    const sentFirst: ServerToClientMessage[] = [];
    const sentSecond: ServerToClientMessage[] = [];
    const first = fakeSession(captureSocket(sentFirst), 'First');
    const second = fakeSession(captureSocket(sentSecond), 'Second');
    const room = manager.createRoom();
    manager.joinRoom(room.id, first);
    manager.joinRoom(room.id, second);
    try {
      room.setMap(first.playerId!, map.id);
      room.setVote(first.playerId!, true);
      room.setVote(second.playerId!, true);
      expect(room.phase).toBe('playing');
      const game = (room as unknown as { game: GameState }).game;
      const bases = [tileIndex(0, 0, 4), tileIndex(1, 0, 4)];
      expect(bases.map((idx) => game.army[idx])).toEqual([1, 1]);
      expect(bases.map((idx) => game.terrain[idx])).toEqual([TileType.Base, TileType.Base]);

      sentFirst.length = 0;
      sentSecond.length = 0;
      (room as unknown as { tick(): void }).tick();

      for (const sent of [sentFirst, sentSecond]) {
        const tickMessage = sent.find((message) => message.type === 'tick');
        if (!tickMessage || tickMessage.type !== 'tick') throw new Error('Expected queued opening tick');
        const notices = tickMessage.events.filter((event) => event.type === 'kingDiscovered');
        expect(notices).toHaveLength(2);
        expect(notices.some((event) => event.type === 'kingDiscovered' && event.observerId !== null)).toBe(true);
        expect(notices.some((event) => event.type === 'kingDiscovered' && event.observerId === null)).toBe(true);
        for (const notice of notices) {
          if (notice.type !== 'kingDiscovered') continue;
          expect(notice.triggerTile).toBeNull();
          expect(notice.armyBefore).toBe(0);
          expect(notice.armyAfter).toBe(0);
        }
      }
      expect(bases.map((idx) => game.army[idx])).toEqual([2, 2]);
    } finally {
      manager.destroyAll();
    }
  });

});
