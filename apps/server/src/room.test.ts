import { describe, expect, it } from 'vitest';
import { WebSocket } from 'ws';
import { DEFAULT_GAME_CONFIG, type GameEvent, type ViewState } from '@generals/game-core';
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
});
