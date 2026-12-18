import { describe, expect, it } from 'vitest';
import { WebSocket } from 'ws';
import {
  DEFAULT_GAME_CONFIG,
  TileType,
  createViews,
  tileIndex,
  type GameEvent,
  type GameState,
  type Position,
  type ViewState,
} from '@generals/game-core';
import { encodeTileGrid, type ServerToClientMessage } from '@generals/protocol';
import { MapStore } from './mapStore.js';
import { eventVisibleToPlayer } from './room.js';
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
function fakeSession(socket: WebSocket, nickname: string): Session {
  sessionId += 1;
  return {
    id: `session-${sessionId}`,
    nickname,
    nicknameSet: true,
    socket,
    roomId: null,
    playerId: null,
    playerToken: null,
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

function startDirectMatch(tickMs = 60_000) {
  const manager = new RoomManager({ ...CONFIG, tickMs }, 1000);
  const sentFirst: ServerToClientMessage[] = [];
  const sentSecond: ServerToClientMessage[] = [];
  const first = fakeSession(captureSocket(sentFirst), 'First');
  const second = fakeSession(captureSocket(sentSecond), 'Second');
  const room = manager.createRoom('Direct Match');
  manager.joinRoom(room.id, first, 'First');
  manager.joinRoom(room.id, second, 'Second');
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

describe('room lifecycle and visibility rules', () => {
  it('rejects stale sessions after a replacement connection takes the seat', () => {
    const manager = new RoomManager(CONFIG, 1000);
    const anchor = fakeSession(fakeSocket('anchor'), 'Anchor');
    const oldSession = fakeSession(fakeSocket('old'), 'Old');
    const newSession = fakeSession(fakeSocket('new'), 'New');
    const room = manager.createRoom('Stale Session');
    manager.joinRoom(room.id, anchor, 'Anchor');
    manager.joinRoom(room.id, oldSession, 'Old');
    const token = oldSession.playerToken!;

    manager.joinRoom(room.id, newSession, 'New', token);
    manager.setNickname(oldSession, 'Renamed By Old Socket');
    expect(room.players.get(2)?.nickname).toBe('New');
    expect(room.players.get(2)?.socket).toBe(newSession.socket);

    manager.leaveSession(oldSession);
    expect(room.players.has(2)).toBe(true);
    expect(room.players.get(2)?.connected).toBe(true);
    expect(newSession.roomId).toBe(room.id);
  });

  it('reuses free player ids instead of growing without bound', () => {
    const manager = new RoomManager(CONFIG, 1000);
    const anchor = fakeSession(fakeSocket('anchor'), 'Anchor');
    const room = manager.createRoom('ID Reuse');
    manager.joinRoom(room.id, anchor, 'Anchor');

    for (let i = 0; i < 260; i += 1) {
      const churn = fakeSession(fakeSocket(`churn-${i}`), `Churn${i}`);
      manager.joinRoom(room.id, churn, churn.nickname);
      manager.leaveSession(churn);
    }
    const target = fakeSession(fakeSocket('target'), 'Target');
    manager.joinRoom(room.id, target, 'Target');
    expect(target.playerId).toBe(2);
    expect(room.players.has(2)).toBe(true);
  });

  it('only lists rooms that a new player can actually join', () => {
    const manager = new RoomManager(CONFIG, 1000);
    const first = fakeSession(fakeSocket('first'), 'First');
    const second = fakeSession(fakeSocket('second'), 'Second');
    const room = manager.createRoom('Listed Room');
    manager.joinRoom(room.id, first, 'First');
    expect(manager.listRooms()).toHaveLength(1);

    manager.joinRoom(room.id, second, 'Second');
    room.setVote(first.playerId!, true);
    room.setVote(second.playerId!, true);
    expect(room.phase).toBe('playing');
    expect(manager.listRooms()).toHaveLength(0);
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
    const manager = new RoomManager({ ...CONFIG, width: -1 }, 1000);
    const first = fakeSession(fakeSocket('bad-1'), 'Bad1');
    const second = fakeSession(fakeSocket('bad-2'), 'Bad2');
    const room = manager.createRoom('Bad Config');
    manager.joinRoom(room.id, first, 'Bad1');
    manager.joinRoom(room.id, second, 'Bad2');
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

      const replacement= fakeSession(fakeSocket('replacement'), 'First Again');
      const sentReplacement: ServerToClientMessage[] = [];
      replacement.socket = captureSocket(sentReplacement);
      manager.joinRoom(room.id, replacement, 'First Again', first.playerToken!);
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
    const manager = new RoomManager(CONFIG, 1000, mapStore);
    let roomListUpdates = 0;
    manager.onRoomsChanged = () => {
      roomListUpdates += 1;
    };
    const sentFirst: ServerToClientMessage[] = [];
    const sentSecond: ServerToClientMessage[] = [];
    const first = fakeSession(captureSocket(sentFirst), 'First');
    const second = fakeSession(captureSocket(sentSecond), 'Second');
    const room = manager.createRoom('Delete Waiting Map');
    manager.joinRoom(room.id, first, 'First');
    manager.joinRoom(room.id, second, 'Second');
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
    const manager = new RoomManager({ ...CONFIG, tickMs: 60_000 }, 1000, mapStore);
    const first = fakeSession(captureSocket([]), 'First');
    const second = fakeSession(captureSocket([]), 'Second');
    const room = manager.createRoom('Delete Playing Map');
    manager.joinRoom(room.id, first, 'First');
    manager.joinRoom(room.id, second, 'Second');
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
});
