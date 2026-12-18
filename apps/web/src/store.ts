import { create } from 'zustand';
import type { GameEvent, Position } from '@generals/game-core';
import type {
  ChatMessage,
  ClientToServerMessage,
  IncomeRules,
  MapDetail,
  MapSummary,
  PlayerIncome,
  RoomSettings,
  RoomState,
  RoomSummary,
  ServerToClientMessage,
} from '@generals/protocol';
import { SESSION_REPLACED_CLOSE_CODE, shouldAutoReconnect } from './connection.js';
import {
  normalizeNickname,
  persistNickname,
  safeStorage,
  savedNickname,
  type StorageLike,
} from './components/nickname.js';
import { emitControlEvent, emitGameEvents } from './game/effectBus.js';
import {
  applyClientDiffs,
  createClientGame,
  type ClientGameState,
} from './game/state.js';
import {
  advanceLocalEconomy,
  DEFAULT_INCOME_RULES,
  normalizeIncomeRules,
  rollbackLocalEconomy,
} from './game/localEconomy.js';
import { projectAuthoritativeTick } from './game/tickPrediction.js';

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
  /** First visit (no saved nickname) must pass through NamePrompt once. */
  nicknameConfirmed: boolean;
  rooms: RoomSummary[];
  room: RoomState | null;
  maps: MapSummary[];
  mapDetail: MapDetail | null;
  /** Details already fetched this session, keyed by map id. */
  mapDetails: Record<string, MapDetail>;
  /** Last map published by this client; consumed once by the editor. */
  publishedMap: MapSummary | null;
  playerId: number | null;
  playerToken: string | null;
  chat: ChatMessage[];
  game: ClientGameState | null;
  gameEnded: GameEndedState | null;
  error: string | null;

  init: () => void;
  setNickname: (nickname: string) => void;
  refreshRooms: () => void;
  requestMaps: () => void;
  requestMap: (id: string, options?: { force?: boolean } | boolean) => void;
  clearMapDetail: () => void;
  publishMap: (payload: PublishMapPayload) => boolean;
  clearPublishedMap: () => void;
  deleteMap: (id: string) => void;
  createRoom: (name: string) => void;
  joinRoom: (roomId: string) => void;
  leaveRoom: () => void;
  setRoomMap: (mapId: string | null) => void;
  updateRoomSettings: (patch: Partial<RoomSettings>) => void;
  setVote: (vote: boolean) => void;
  startGame: () => void;
  sendChat: (text: string) => void;
  sendMove: (from: Position, to: Position, routeId: string, seq: number, split?: boolean) => boolean;
  cancelMoves: () => void;
  reportError: (message: string) => void;
  clearError: () => void;
}

export interface PublishMapPayload {
  name: string;
  width: number;
  height: number;
  tiles: string;
  cityArmies?: string;
}

let socket: WebSocket | null = null;
let reconnectTimer: number | null = null;
let socketInitialized = false;
const pendingMapRequests = new Set<string>();

type TickMessage = Extract<ServerToClientMessage, { type: 'tick' }>;
type StoreSet = (
  partial: Partial<AppState> | ((state: AppState) => Partial<AppState>),
) => void;
let pendingTickTimer: ReturnType<typeof setTimeout> | null = null;
let pendingTickContext: { set: StoreSet; get: () => AppState } | null = null;
const pendingTicks: TickMessage[] = [];

let localIncomeRules: IncomeRules = normalizeIncomeRules(DEFAULT_INCOME_RULES);
let localIncome: PlayerIncome[] = [];
let localSettledTick = 0;
let localAnchorTick = 0;
let localAnchorAt = 0;
let localClockTimer: ReturnType<typeof setTimeout> | null = null;
let localClockContext: { set: StoreSet; get: () => AppState } | null = null;

// Storage can be blocked entirely (privacy settings / embedded contexts): both
// reading `window.localStorage` and calling its methods may throw. Every access
// goes through these best-effort helpers so a broken store never white-screens
// the app or traps a first-time player in the nickname gate.
function readLocalStorage(): StorageLike | null {
  return safeStorage(() => (typeof window === 'undefined' ? null : window.localStorage));
}

function readSessionStorage(): StorageLike | null {
  return safeStorage(() => (typeof window === 'undefined' ? null : window.sessionStorage));
}

function sessionGet(key: string): string | null {
  try {
    return readSessionStorage()?.getItem?.(key) ?? null;
  } catch {
    return null;
  }
}

function sessionSet(key: string, value: string): void {
  try {
    readSessionStorage()?.setItem?.(key, value);
  } catch {
    // Session-only fallback: the in-memory playerToken still works until reload.
  }
}

function sessionRemove(key: string): void {
  try {
    readSessionStorage()?.removeItem?.(key);
  } catch {
    // Ignore: there is nothing more to forget when storage is unavailable.
  }
}

function initialNicknameInfo(): { nickname: string; confirmed: boolean } {
  const saved = savedNickname(readLocalStorage());
  if (saved) return { nickname: saved, confirmed: true };
  return { nickname: `玩家-${Math.floor(100 + Math.random() * 900)}`, confirmed: false };
}

const initialNickname = initialNicknameInfo();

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
  nickname: initialNickname.nickname,
  nicknameConfirmed: initialNickname.confirmed,
  rooms: [],
  room: null,
  maps: [],
  mapDetail: null,
  mapDetails: {},
  publishedMap: null,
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
        pendingMapRequests.clear();
        set({ connection: 'open', error: null });
        sendRaw({ type: 'hello', nickname: get().nickname });
        sendRaw({ type: 'listMaps' });
        const room = get().room;
        const roomId = room?.id ?? sessionGet('generals-room-id');
        const token = get().playerToken ?? (roomId ? sessionGet(tokenKey(roomId)) : null);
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
        flushPendingTicks();
        stopLocalEconomyClock();
        socket = null;
        pendingMapRequests.clear();
        if (reconnectTimer !== null) window.clearTimeout(reconnectTimer);
        reconnectTimer = null;
        if (!shouldAutoReconnect(event.code)) {
          const roomId = get().room?.id ?? sessionGet('generals-room-id');
          sessionRemove('generals-room-id');
          if (roomId) sessionRemove(tokenKey(roomId));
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
    const trimmed = normalizeNickname(nickname);
    if (!trimmed) return;
    const persisted = persistNickname(readLocalStorage(), trimmed);
    // The saved nickname is a convenience, never a precondition: a player with
    // blocked/full storage still enters with an in-memory nickname for this tab.
    set((state) => ({
      nickname: trimmed,
      nicknameConfirmed: true,
      error: persisted ? state.error : '昵称无法保存在本设备，本次会话有效',
    }));
    sendRaw({ type: 'hello', nickname: trimmed });
  },

  refreshRooms: () => {
    sendRaw({ type: 'listRooms' });
  },

  requestMaps: () => {
    if (!sendRaw({ type: 'listMaps' })) set({ error: '尚未连接到服务器' });
  },

  requestMap: (id, options) => {
    const mapId = id.trim();
    if (!mapId) {
      set({ error: '缺少地图编号' });
      return;
    }
    const force = options === true || (typeof options === 'object' && options?.force === true);
    const state = get();
    if (!force) {
      const cached = state.mapDetails[mapId];
      if (cached) {
        if (state.mapDetail !== cached) set({ mapDetail: cached });
        return;
      }
      if (pendingMapRequests.has(mapId)) return;
    }
    if (!sendRaw({ type: 'getMap', id: mapId })) {
      set({ error: '尚未连接到服务器' });
      return;
    }
    pendingMapRequests.add(mapId);
    if (force || !state.mapDetails[mapId]) {
      if (state.mapDetail?.id !== mapId) set({ mapDetail: null });
    }
  },

  clearMapDetail: () => set({ mapDetail: null }),

  publishMap: (payload) => {
    if (!sendRaw({ type: 'publishMap', ...payload })) {
      set({ error: '尚未连接到服务器' });
      return false;
    }
    return true;
  },

  clearPublishedMap: () => set({ publishedMap: null }),

  deleteMap: (id) => {
    const mapId = id.trim();
    if (!mapId) {
      set({ error: '缺少地图编号' });
      return;
    }
    if (!sendRaw({ type: 'deleteMap', id: mapId })) {
      set({ error: '尚未连接到服务器' });
    }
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
    const token = sessionGet(tokenKey(normalized)) ?? undefined;
    if (!sendRaw({ type: 'joinRoom', roomId: normalized, token })) {
      set({ error: '尚未连接到服务器' });
    }
  },

  leaveRoom: () => {
    stopLocalEconomyClock();
    localIncome = [];
    localSettledTick = 0;
    sendRaw({ type: 'leaveRoom' });
    sessionRemove('generals-room-id');
    set({
      room: null,
      playerId: null,
      playerToken: null,
      game: null,
      gameEnded: null,
      chat: [],
    });
  },

  setRoomMap: (mapId) => {
    if (!sendRaw({ type: 'setRoomMap', mapId })) set({ error: '尚未连接到服务器' });
  },

  updateRoomSettings: (patch) => {
    if (!sendRaw({ type: 'updateRoomSettings', settings: patch })) {
      set({ error: '尚未连接到服务器' });
    }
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

  sendMove: (from, to, routeId, seq, split) => {
    return sendRaw({
      type: 'move',
      routeId,
      seq,
      from,
      to,
      ...(split ? { split: true } : {}),
    });
  },

  cancelMoves: () => {
    sendRaw({ type: 'cancelMoves' });
  },

  reportError: (message) => set({ error: message }),

  clearError: () => set({ error: null }),
}));

function clearLocalClockTimer(): void {
  if (localClockTimer !== null) {
    clearTimeout(localClockTimer);
    localClockTimer = null;
  }
}

function localTickMs(get: () => AppState): number {
  const value = get().room?.tickMs;
  return Number.isFinite(value) && (value ?? 0) > 0 ? (value as number) : 500;
}

function settleLocalClockTo(targetTick: number, set: StoreSet, get: () => AppState): void {
  const current = get().game;
  if (!current || targetTick <= localSettledTick) return;
  advanceLocalEconomy(
    current,
    localSettledTick,
    targetTick,
    localIncomeRules,
    localIncome,
  );
  localSettledTick = targetTick;
  set({ game: { ...current, tick: targetTick } });
}

function scheduleLocalClock(): void {
  clearLocalClockTimer();
  const context = localClockContext;
  if (!context || !localClockContext) return;
  const { set, get } = context;
  const game = get().game;
  if (!game || get().gameEnded) return;
  const tickMs = localTickMs(get);
  const now = Date.now();
  const target = projectAuthoritativeTick(localAnchorTick, now - localAnchorAt, tickMs);
  settleLocalClockTo(target, set, get);
  const nextDue = localAnchorAt + (target - localAnchorTick + 1) * tickMs;
  localClockTimer = setTimeout(() => {
    localClockTimer = null;
    const currentGame = get().game;
    if (!currentGame || get().gameEnded) return;
    const currentTickMs = localTickMs(get);
    const currentTarget = projectAuthoritativeTick(
      localAnchorTick,
      Date.now() - localAnchorAt,
      currentTickMs,
    );
    settleLocalClockTo(currentTarget, set, get);
    scheduleLocalClock();
  }, Math.max(1, nextDue - now));
}

function stopLocalEconomyClock(): void {
  clearLocalClockTimer();
  localClockContext = null;
}

function reanchorLocalClock(set: StoreSet, get: () => AppState): void {
  if (!localClockContext) localClockContext = { set, get };
  localAnchorTick = localSettledTick;
  localAnchorAt = Date.now();
  scheduleLocalClock();
}

function applyQueuedTickToClient(
  message: TickMessage,
  set: StoreSet,
  get: () => AppState,
): GameEvent[] {
  const game = get().game;
  if (!game) return message.events;
  const tick = message.tick;
  if (!Number.isFinite(tick)) return message.events;
  const wasAhead = localSettledTick > tick;
  const overrunTick = localSettledTick;

  if (wasAhead) {
    // A late packet may arrive after the local clock already extrapolated
    // income. Rewind that deterministic surplus, apply the authoritative
    // delta at `tick`, then replay the surplus with the new occupancy/summary.
    rollbackLocalEconomy(
      game,
      tick,
      overrunTick,
      localIncomeRules,
      localIncome,
    );
    localSettledTick = tick;
  } else if (localSettledTick < tick) {
    advanceLocalEconomy(
      game,
      localSettledTick,
      tick,
      localIncomeRules,
      localIncome,
    );
    localSettledTick = tick;
  }

  applyClientDiffs(game, message.diffs);
  if (message.standings) game.standings = message.standings;
  if (message.income) localIncome = message.income;

  if (wasAhead) {
    advanceLocalEconomy(
      game,
      tick,
      overrunTick,
      localIncomeRules,
      localIncome,
    );
    localSettledTick = overrunTick;
  }
  game.tick = localSettledTick;
  return message.events;
}

function flushPendingTicks(): void {
  if (pendingTickTimer !== null) {
    clearTimeout(pendingTickTimer);
    pendingTickTimer = null;
  }
  if (pendingTicks.length === 0 || !pendingTickContext) return;
  const queued = pendingTicks.splice(0, pendingTicks.length);
  const { set, get } = pendingTickContext;
  pendingTickContext = null;
  let current = get().game;
  if (!current) return;
  const events: GameEvent[] = [];
  for (const message of queued) {
    const applied = applyQueuedTickToClient(message, set, get);
    current = get().game;
    for (const event of applied) events.push(event);
  }
  if (!current) return;
  set({ game: { ...current, tick: localSettledTick } });
  reanchorLocalClock(set, get);
  if (events.length > 0) emitGameEvents(events);
}

function handleServerMessage(
  message: ServerToClientMessage,
  set: StoreSet,
  get: () => AppState,
): void {
  // Preserve wire order between world ticks and receipts/transitions. Multiple
  // ticks that arrived in one burst are coalesced into one store commit and
  // one renderer update instead of redrawing every intermediate frame.
  if (message.type !== 'tick') flushPendingTicks();
  switch (message.type) {
    case 'welcome':
      set({ sessionId: message.sessionId });
      break;
    case 'roomList':
      set({ rooms: message.rooms });
      break;
    case 'mapList':
      set((state) => {
        const activeIds = new Set(message.maps.map((map) => map.id));
        const mapDetails: Record<string, MapDetail> = {};
        for (const [id, detail] of Object.entries(state.mapDetails)) {
          if (activeIds.has(id)) mapDetails[id] = detail;
        }
        return {
          maps: message.maps,
          mapDetails,
          mapDetail: state.mapDetail && activeIds.has(state.mapDetail.id) ? state.mapDetail : null,
        };
      });
      break;
    case 'mapDetail':
      pendingMapRequests.delete(message.map.id);
      set((state) => ({
        mapDetail: message.map,
        mapDetails: { ...state.mapDetails, [message.map.id]: message.map },
      }));
      break;
    case 'mapPublished':
      set({ publishedMap: message.map });
      break;
    case 'joined': {
      sessionSet(tokenKey(message.roomId), message.token);
      sessionSet('generals-room-id', message.roomId);
      set({ playerId: message.playerId, playerToken: message.token });
      break;
    }
    case 'roomState': {
      const previousRoom = get().room;
      if (previousRoom && previousRoom.id !== message.room.id) {
        stopLocalEconomyClock();
        set({ chat: [], game: null, gameEnded: null });
      }
      set({ room: message.room });
      if (
        localClockContext &&
        get().game &&
        !get().gameEnded &&
        previousRoom?.tickMs !== message.room.tickMs
      ) {
        localAnchorTick = localSettledTick;
        localAnchorAt = Date.now();
        scheduleLocalClock();
      }
      break;
    }
    case 'gameStarted': {
      stopLocalEconomyClock();
      localIncomeRules = normalizeIncomeRules(
        message.incomeRules ?? DEFAULT_INCOME_RULES,
      );
      localIncome = message.income ?? [];
      localSettledTick = message.tick;
      localAnchorTick = message.tick;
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
              preset: message.preset === true,
            }
          : {
              ...createClientGame(message.roomId, players, message.width, message.height, message.tick),
              standings: message.standings ?? [],
              preset: message.preset === true,
            };
      set({ game, gameEnded: null });
      break;
    }
    case 'snapshot': {
      const current = get().game;
      if (!current) break;
      clearLocalClockTimer();
      if (message.income) localIncome = message.income;
      localSettledTick = message.tick;
      localAnchorTick = message.tick;
      localAnchorAt = Date.now();
      localClockContext = { set, get };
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
      scheduleLocalClock();
      break;
    }
    case 'tick': {
      pendingTicks.push(message);
      pendingTickContext = { set, get };
      if (pendingTickTimer === null) {
        pendingTickTimer = setTimeout(() => {
          pendingTickTimer = null;
          flushPendingTicks();
        }, 0);
      }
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
      stopLocalEconomyClock();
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
      stopLocalEconomyClock();
      localIncome = [];
      localSettledTick = 0;
      sessionRemove('generals-room-id');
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
      pendingMapRequests.clear();
      if (message.code === 'ROOM_NOT_FOUND' || (!get().room && message.code === 'ROOM_NOT_WAITING')) {
        sessionRemove('generals-room-id');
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
