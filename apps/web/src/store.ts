import { create } from 'zustand';
import type { GameEvent, Position } from '@generals/game-core';
import type {
  ChatMessage,
  ClientToServerMessage,
  RoomState,
  RoomSummary,
  ServerToClientMessage,
} from '@generals/protocol';
import { SESSION_REPLACED_CLOSE_CODE, shouldAutoReconnect } from './connection.js';
import { emitControlEvent, emitGameEvents } from './game/effectBus.js';
import {
  applyClientDiffs,
  createClientGame,
  type ClientGameState,
} from './game/state.js';

export type { ClientGameState } from './game/state.js';

export interface GameEndedState {
  winnerId: number | null;
  winnerName: string | null;
  tick: number;
  reason: string;
}

interface AppState {
  initialized: boolean;
  connection: 'connecting' | 'open' | 'closed';
  sessionId: string | null;
  nickname: string;
  rooms: RoomSummary[];
  room: RoomState | null;
  playerId: number | null;
  playerToken: string | null;
  chat: ChatMessage[];
  game: ClientGameState | null;
  gameEnded: GameEndedState | null;
  error: string | null;

  init: () => void;
  setNickname: (nickname: string) => void;
  refreshRooms: () => void;
  createRoom: (name: string) => void;
  joinRoom: (roomId: string) => void;
  leaveRoom: () => void;
  setVote: (vote: boolean) => void;
  startGame: () => void;
  sendChat: (text: string) => void;
  sendMove: (from: Position, to: Position, routeId: string, seq: number) => boolean;
  cancelMoves: () => void;
  clearError: () => void;
}

let socket: WebSocket | null = null;
let reconnectTimer: number | null = null;
let socketInitialized = false;

function defaultNickname(): string {
  const saved = localStorage.getItem('generals-nickname');
  if (saved && saved.trim()) return saved.trim();
  return `玩家-${Math.floor(100 + Math.random() * 900)}`;
}

function tokenKey(roomId: string): string {
  return `generals-token-${roomId}`;
}

function sendRaw(message: ClientToServerMessage): boolean {
  if (!socket || socket.readyState !== WebSocket.OPEN) return false;
  socket.send(JSON.stringify(message));
  return true;
}

export const useAppStore = create<AppState>((set, get) => ({
  initialized: false,
  connection: 'connecting',
  sessionId: null,
  nickname: defaultNickname(),
  rooms: [],
  room: null,
  playerId: null,
  playerToken: null,
  chat: [],
  game: null,
  gameEnded: null,
  error: null,

  init: () => {
    if (get().initialized) return;
    set({ initialized: true });
    if (socketInitialized) return;
    socketInitialized = true;

    const connect = () => {
      set({ connection: 'connecting' });
      const protocol = window.location.protocol === 'https:' ? 'wss' : 'ws';
      const ws = new WebSocket(`${protocol}://${window.location.host}/ws`);
      socket = ws;

      ws.onopen = () => {
        set({ connection: 'open', error: null });
        sendRaw({ type: 'hello', nickname: get().nickname });
        const room = get().room;
        const roomId = room?.id ?? sessionStorage.getItem('generals-room-id');
        const token = get().playerToken ?? (roomId ? sessionStorage.getItem(tokenKey(roomId)) : null);
        if (roomId && token) {
          sendRaw({ type: 'joinRoom', roomId, token });
        } else {
          sendRaw({ type: 'listRooms' });
        }
      };

      ws.onmessage = (event) => {
        try {
          const message = JSON.parse(String(event.data)) as ServerToClientMessage;
          handleServerMessage(message, set, get);
        } catch {
          set({ error: '收到无法解析的服务器消息' });
        }
      };

      ws.onclose = (event) => {
        if (socket !== ws) return;
        socket = null;
        if (reconnectTimer !== null) window.clearTimeout(reconnectTimer);
        reconnectTimer = null;
        if (!shouldAutoReconnect(event.code)) {
          const roomId = get().room?.id ?? sessionStorage.getItem('generals-room-id');
          sessionStorage.removeItem('generals-room-id');
          if (roomId) sessionStorage.removeItem(tokenKey(roomId));
          set({
            connection: 'closed',
            room: null,
            playerId: null,
            playerToken: null,
            game: null,
            gameEnded: null,
            chat: [],
            error:
              event.code === SESSION_REPLACED_CLOSE_CODE
                ? '该座位已在其他窗口接管，当前窗口已停止自动重连'
                : '连接已关闭，当前窗口已停止自动重连',
          });
          return;
        }
        set({ connection: 'closed' });
        reconnectTimer = window.setTimeout(() => {
          reconnectTimer = null;
          if (!socket) connect();
        }, 1400);
      };

      ws.onerror = () => {
        // onclose handles reconnect.
      };
    };

    connect();
  },

  setNickname: (nickname) => {
    const trimmed = nickname.trim().slice(0, 24);
    if (!trimmed) return;
    localStorage.setItem('generals-nickname', trimmed);
    set({ nickname: trimmed });
    sendRaw({ type: 'hello', nickname: trimmed });
  },

  refreshRooms: () => {
    sendRaw({ type: 'listRooms' });
  },

  createRoom: (name) => {
    const trimmed = name.trim().slice(0, 32);
    if (!trimmed) {
      set({ error: '请输入房间名称' });
      return;
    }
    if (!sendRaw({ type: 'createRoom', name: trimmed })) {
      set({ error: '尚未连接到服务器' });
    }
  },

  joinRoom: (roomId) => {
    const normalized = roomId.trim().toUpperCase();
    if (!normalized) {
      set({ error: '请输入房间号' });
      return;
    }
    const token = sessionStorage.getItem(tokenKey(normalized)) ?? undefined;
    if (!sendRaw({ type: 'joinRoom', roomId: normalized, token })) {
      set({ error: '尚未连接到服务器' });
    }
  },

  leaveRoom: () => {
    sendRaw({ type: 'leaveRoom' });
    sessionStorage.removeItem('generals-room-id');
    set({
      room: null,
      playerId: null,
      playerToken: null,
      game: null,
      gameEnded: null,
      chat: [],
    });
  },

  setVote: (vote) => {
    sendRaw({ type: 'voteStart', vote });
  },

  startGame: () => {
    sendRaw({ type: 'startGame' });
  },

  sendChat: (text) => {
    const trimmed = text.trim().slice(0, 200);
    if (!trimmed) return;
    if (!sendRaw({ type: 'chat', text: trimmed })) {
      set({ error: '尚未连接到服务器' });
    }
  },

  sendMove: (from, to, routeId, seq) => {
    return sendRaw({ type: 'move', routeId, seq, from, to });
  },

  cancelMoves: () => {
    sendRaw({ type: 'cancelMoves' });
  },

  clearError: () => set({ error: null }),
}));

function handleServerMessage(
  message: ServerToClientMessage,
  set: (partial: Partial<AppState> | ((state: AppState) => Partial<AppState>)) => void,
  get: () => AppState,
): void {
  switch (message.type) {
    case 'welcome':
      set({ sessionId: message.sessionId });
      break;
    case 'roomList':
      set({ rooms: message.rooms });
      break;
    case 'joined': {
      sessionStorage.setItem(tokenKey(message.roomId), message.token);
      sessionStorage.setItem('generals-room-id', message.roomId);
      set({ playerId: message.playerId, playerToken: message.token });
      break;
    }
    case 'roomState': {
      const previousRoom = get().room;
      if (previousRoom && previousRoom.id !== message.room.id) {
        set({ chat: [], game: null, gameEnded: null });
      }
      set({ room: message.room });
      break;
    }
    case 'gameStarted': {
      const existingGame = get().game;
      const players = message.players;
      const game: ClientGameState =
        existingGame && existingGame.roomId === message.roomId
          ? {
              ...existingGame,
              tick: message.tick,
              width: message.width,
              height: message.height,
              players,
              standings: message.standings ?? existingGame.standings,
            }
          : {
              ...createClientGame(message.roomId, players, message.width, message.height, message.tick),
              standings: message.standings ?? [],
            };
      set({ game, gameEnded: null });
      break;
    }
    case 'snapshot': {
      const current = get().game;
      if (!current) break;
      set({
        game: {
          ...current,
          tick: message.tick,
          width: message.view.width,
          height: message.view.height,
          terrain: Uint8Array.from(message.view.terrain),
          owner: Uint32Array.from(message.view.owner),
          army: Int32Array.from(message.view.army),
          visible: Uint8Array.from(message.view.visible),
          standings: message.standings ?? current.standings,
        },
      });
      break;
    }
    case 'tick': {
      const current = get().game;
      if (!current) break;
      applyClientDiffs(current, message.diffs);
      set({
        game: {
          ...current,
          tick: message.tick,
          standings: message.standings ?? current.standings,
        },
      });
      emitGameEvents(message.events as GameEvent[]);
      break;
    }
    case 'commandResult': {
      emitControlEvent({
        type: 'commandResult',
        tick: message.tick,
        routeId: message.routeId,
        seq: message.seq,
        status: message.status,
        from: message.from,
        to: message.to,
        reason: message.reason,
      });
      break;
    }
    case 'chat': {
      const chat = [...get().chat, message.message].slice(-100);
      set({ chat });
      break;
    }
    case 'gameEnded': {
      set({
        gameEnded: {
          winnerId: message.winnerId,
          winnerName: message.winnerName,
          tick: message.tick,
          reason: message.reason,
        },
      });
      break;
    }
    case 'leftRoom': {
      sessionStorage.removeItem('generals-room-id');
      set({
        room: null,
        playerId: null,
        playerToken: null,
        game: null,
        gameEnded: null,
        chat: [],
      });
      sendRaw({ type: 'listRooms' });
      break;
    }
    case 'error': {
      if (message.code === 'ROOM_NOT_FOUND' || (!get().room && message.code === 'ROOM_NOT_WAITING')) {
        sessionStorage.removeItem('generals-room-id');
        if (get().room) {
          set({ room: null, playerId: null, playerToken: null, game: null, gameEnded: null });
        }
        sendRaw({ type: 'listRooms' });
      }
      set({ error: message.message });
      break;
    }
    case 'pong':
      break;
  }
}
