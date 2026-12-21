import { create } from 'zustand';
import type { GameEvent, Position, SerializedView } from '@generals/game-core';
import type {
  ChatMessage,
  ClientToServerMessage,
  IncomeRules,
  MapDetail,
  MapSummary,
  MatchHistoryItem,
  MatchRankingEntry,
  PlayerFocus,
  PlayerIncome,
  PlayerStanding,
  PublicUser,
  RatingLeaderboardEntry,
  ReplayTimelineEntry,
  RoomJoinRole,
  RoomSettings,
  RoomState,
  RoomSummary,
  ServerToClientMessage,
  UserProfile,
} from '@generals/protocol';
import {
  ApiError,
  createInviteRequest,
  fetchCurrentUser,
  fetchRatingLeaderboardRequest,
  fetchRecentMatchesRequest,
  loginRequest,
  logoutRequest,
  registerRequest,
} from './api.js';
import { SESSION_REPLACED_CLOSE_CODE, shouldAutoReconnect } from './connection.js';
import { safeStorage, type StorageLike } from './storage.js';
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

/**
 * `RoomState` no longer has a room-name field in v4. The optional compatibility
 * property lets untouched game-shell code keep its neutral fallback (`战场`)
 * while the waiting room and lobby render only the room code.
 */
export type AppRoom = RoomState & { name?: string | null };

export interface GameEndedState {
  winnerId: number | null;
  winnerName: string | null;
  tick: number;
  reason: string;
  rated: boolean;
  ranking: MatchRankingEntry[];
}

export interface ReplaySnapshotState {
  snapshotId: string;
  tick: number;
  view: SerializedView;
  standings: PlayerStanding[];
}

export interface AppState {
  initialized: boolean;
  authChecked: boolean;
  authLoading: boolean;
  /** HTTP auth availability, independent from the post-login WebSocket state. */
  authAvailable: boolean;
  connection: 'connecting' | 'open' | 'closed';
  sessionId: string | null;
  user: UserProfile | null;
  profile: UserProfile | null;
  rooms: RoomSummary[];
  endedMatches: MatchHistoryItem[];
  /** Settled matches in total, so the lobby knows whether more pages exist. */
  endedMatchesTotal: number;
  endedMatchesHasMore: boolean;
  endedMatchesLoading: boolean;
  endedMatchesError: string | null;
  room: AppRoom | null;
  roomRole: RoomJoinRole | null;
  maps: MapSummary[];
  mapDetail: MapDetail | null;
  /** Details already fetched this session, keyed by map id. */
  mapDetails: Record<string, MapDetail>;
  /** Last map published by this client; consumed once by the editor. */
  publishedMap: MapSummary | null;
  playerId: number | null;
  chat: ChatMessage[];
  game: ClientGameState | null;
  gameEnded: GameEndedState | null;
  replayTimeline: ReplayTimelineEntry[];
  replaySnapshots: Record<string, ReplaySnapshotState>;
  selectedReplayId: string | null;
  /** Full-map spectator intel; empty for active live players. */
  playerFocuses: PlayerFocus[];
  ratingLeaderboard: RatingLeaderboardEntry[];
  ratingLeaderboardTotal: number;
  ratingLeaderboardLoading: boolean;
  ratingLeaderboardError: string | null;
  error: string | null;

  init: () => Promise<void>;
  login: (username: string, password: string) => Promise<string | null>;
  register: (username: string, password: string, inviteCode: string) => Promise<string | null>;
  logout: () => Promise<void>;
  refreshProfile: () => Promise<void>;
  refreshRatingLeaderboard: () => Promise<void>;
  loadMoreEndedMatches: () => Promise<void>;
  createInvite: () => Promise<string | null>;
  requestMaps: () => void;
  requestMap: (id: string, options?: { force?: boolean } | boolean) => void;
  clearMapDetail: () => void;
  publishMap: (payload: PublishMapPayload) => boolean;
  clearPublishedMap: () => void;
  deleteMap: (id: string) => void;
  createRoom: () => void;
  joinRoom: (roomId: string) => void;
  watchRoom: (roomId: string) => void;
  leaveRoom: () => void;
  setRoomMap: (mapId: string | null) => void;
  updateRoomSettings: (patch: Partial<RoomSettings>) => void;
  setVote: (vote: boolean) => void;
  transferHost: (playerId: number) => void;
  setRoomRated: (rated: boolean) => void;
  getReplaySnapshot: (snapshotId: string) => void;
  clearReplaySelection: () => void;
  sendChat: (text: string) => void;
  sendMove: (from: Position, to: Position, routeId: string, seq: number, split?: boolean) => boolean;
  cancelMoves: () => void;
  sendFocus: (x: number, y: number) => void;
  reportError: (message: string) => void;
  clearError: () => void;
}

export interface PublishMapPayload {
  name: string;
  width: number;
  height: number;
  tiles: string;
  cityArmies?: string;
  baseColors?: string;
}

let socket: WebSocket | null = null;
let reconnectTimer: number | null = null;
const pendingMapRequests = new Set<string>();
const pendingReplayRequests = new Set<string>();
let ratingLeaderboardRequestSeq = 0;
let endedMatchesRequestSeq = 0;
/** Ended matches fetched per "load more" click. */
const ENDED_MATCH_PAGE_SIZE = 10;

/**
 * Newest-first union of ended matches. Incoming entries win on id collisions,
 * so a roomList push refreshes the window without dropping loaded pages.
 */
export function mergeEndedMatches(
  existing: readonly MatchHistoryItem[],
  incoming: readonly MatchHistoryItem[],
): MatchHistoryItem[] {
  const byId = new Map<string, MatchHistoryItem>();
  for (const item of existing) byId.set(item.id, item);
  for (const item of incoming) byId.set(item.id, item);
  return [...byId.values()].sort(
    (a, b) => b.endedAt - a.endedAt || (a.id < b.id ? 1 : a.id > b.id ? -1 : 0),
  );
}

type EndedMatchesState = Pick<
  AppState,
  | 'endedMatches'
  | 'endedMatchesTotal'
  | 'endedMatchesHasMore'
  | 'endedMatchesLoading'
  | 'endedMatchesError'
>;

function clearedEndedMatchesState(): EndedMatchesState {
  // Invalidate in-flight paging so a late reply cannot repopulate a cleared shelf.
  endedMatchesRequestSeq += 1;
  return {
    endedMatches: [],
    endedMatchesTotal: 0,
    endedMatchesHasMore: false,
    endedMatchesLoading: false,
    endedMatchesError: null,
  };
}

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

const ROOM_ID_KEY = 'generals-room-id';
const ROOM_ROLE_KEY = 'generals-room-role';
const WS_OPEN = 1;

// Storage can be blocked entirely (privacy settings / embedded contexts): both
// reading `window.localStorage` and calling its methods may throw. Every access
// goes through best-effort helpers so a broken store never white-screens the app.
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
    // Session-only fallback: the in-memory room role still works until reload.
  }
}

function sessionRemove(key: string): void {
  try {
    readSessionStorage()?.removeItem?.(key);
  } catch {
    // Ignore: there is nothing more to forget when storage is unavailable.
  }
}

function errorMessage(error: unknown, fallback = '操作失败，请稍后重试'): string {
  return error instanceof Error && error.message ? error.message : fallback;
}

type RatingLeaderboardState = Pick<
  AppState,
  | 'ratingLeaderboard'
  | 'ratingLeaderboardTotal'
  | 'ratingLeaderboardLoading'
  | 'ratingLeaderboardError'
>;

function clearedRatingLeaderboardState(): RatingLeaderboardState {
  // Invalidate any in-flight response before clearing so a late request from
  // the previous session cannot repopulate the logged-out store.
  ratingLeaderboardRequestSeq += 1;
  return {
    ratingLeaderboard: [],
    ratingLeaderboardTotal: 0,
    ratingLeaderboardLoading: false,
    ratingLeaderboardError: null,
  };
}

function profileFields(profile: UserProfile): Pick<AppState, 'user' | 'profile'> {
  return { user: profile, profile };
}

function sendRaw(message: ClientToServerMessage): boolean {
  if (!socket || socket.readyState !== WS_OPEN) return false;
  socket.send(JSON.stringify(message));
  return true;
}

function clearLocalClockTimer(): void {
  if (localClockTimer !== null) {
    clearTimeout(localClockTimer);
    localClockTimer = null;
  }
}

function stopLocalEconomyClock(): void {
  clearLocalClockTimer();
  localClockContext = null;
}

function resetRoomRuntime(set: StoreSet): void {
  stopLocalEconomyClock();
  if (pendingTickTimer !== null) {
    clearTimeout(pendingTickTimer);
    pendingTickTimer = null;
  }
  pendingTicks.splice(0, pendingTicks.length);
  pendingTickContext = null;
  localIncome = [];
  localSettledTick = 0;
  localAnchorTick = 0;
  localAnchorAt = 0;
  sessionRemove(ROOM_ID_KEY);
  sessionRemove(ROOM_ROLE_KEY);
  set({
    room: null,
    roomRole: null,
    playerId: null,
    chat: [],
    game: null,
    gameEnded: null,
    replayTimeline: [],
    replaySnapshots: {},
    selectedReplayId: null,
    playerFocuses: [],
  });
}

function detachSocket(): void {
  if (reconnectTimer !== null) {
    if (typeof window !== 'undefined') window.clearTimeout(reconnectTimer);
    else clearTimeout(reconnectTimer);
    reconnectTimer = null;
  }
  const current = socket;
  socket = null;
  pendingMapRequests.clear();
  pendingReplayRequests.clear();
  if (current) {
    try {
      current.close(1000, 'Signed out');
    } catch {
      // Ignore close errors; the server will clean the connection up.
    }
  }
}

async function refreshProfileFromServer(
  set: StoreSet,
  get?: () => AppState,
): Promise<UserProfile | null> {
  try {
    const profile = await fetchCurrentUser();
    if (!profile || (get && !get().profile)) return null;
    set(profileFields(profile));
    return profile;
  } catch {
    return null;
  }
}

function connectSocket(set: StoreSet, get: () => AppState): void {
  if (socket) return;
  if (typeof window === 'undefined' || typeof WebSocket === 'undefined' || !window.location) return;

  const protocol = window.location.protocol === 'https:' ? 'wss' : 'ws';
  const ws = new WebSocket(`${protocol}://${window.location.host}/ws`);
  socket = ws;
  set({ connection: 'connecting', authAvailable: true });

  ws.onopen = () => {
    if (socket !== ws) return;
    pendingMapRequests.clear();
    pendingReplayRequests.clear();
    set({ connection: 'open', authAvailable: true, error: null });
    sendRaw({ type: 'listMaps' });
    sendRaw({ type: 'listRooms' });

    // Cookie auth is tied to the user id on the server. The session only
    // remembers which room/role to restore; no player token is ever sent.
    const storedRoomId = get().room?.id ?? sessionGet(ROOM_ID_KEY);
    const roomId = storedRoomId ? storedRoomId.trim().toUpperCase() : null;
    const storedRole = sessionGet(ROOM_ROLE_KEY);
    const role: RoomJoinRole | null =
      storedRole === 'player' || storedRole === 'spectator'
        ? storedRole
        : get().roomRole ?? (get().playerId !== null ? 'player' : null);
    if (roomId && role === 'spectator') sendRaw({ type: 'watchRoom', roomId });
    else if (roomId) sendRaw({ type: 'joinRoom', roomId });
  };

  ws.onmessage = (event) => {
    if (socket !== ws) return;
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
    pendingReplayRequests.clear();
    if (reconnectTimer !== null) {
      if (typeof window !== 'undefined') window.clearTimeout(reconnectTimer);
      else clearTimeout(reconnectTimer);
      reconnectTimer = null;
    }

    // The server closes sockets with 4001 after a logout in another tab.
    if (event.code === 4001) {
      resetRoomRuntime(set);
      set({
        ...clearedRatingLeaderboardState(),
        connection: 'closed',
        authAvailable: true,
        sessionId: null,
        user: null,
        profile: null,
        rooms: [],
        ...clearedEndedMatchesState(),
        maps: [],
        mapDetail: null,
        mapDetails: {},
        publishedMap: null,
        error: '登录状态已失效，请重新登录',
      });
      return;
    }

    if (!shouldAutoReconnect(event.code)) {
      resetRoomRuntime(set);
      set({
        connection: 'closed',
        authAvailable: true,
        error:
          event.code === SESSION_REPLACED_CLOSE_CODE
            ? '该账号已在其他窗口接管连接，当前窗口已停止自动重连'
            : '连接已关闭，当前窗口已停止自动重连',
      });
      return;
    }

    set({ connection: 'closed', authAvailable: true });
    if (!get().profile) return;
    reconnectTimer = window.setTimeout(() => {
      reconnectTimer = null;
      if (!socket && get().profile) connectSocket(set, get);
    }, 1400);
  };

  ws.onerror = () => {
    // onclose handles reconnect and cleanup.
  };
}

export const useAppStore = create<AppState>((set, get) => ({
  initialized: false,
  authChecked: false,
  authLoading: false,
  authAvailable: true,
  connection: 'connecting',
  sessionId: null,
  user: null,
  profile: null,
  rooms: [],
  ...clearedEndedMatchesState(),
  room: null,
  roomRole: null,
  maps: [],
  mapDetail: null,
  mapDetails: {},
  publishedMap: null,
  playerId: null,
  chat: [],
  game: null,
  gameEnded: null,
  replayTimeline: [],
  replaySnapshots: {},
  selectedReplayId: null,
  playerFocuses: [],
  ratingLeaderboard: [],
  ratingLeaderboardTotal: 0,
  ratingLeaderboardLoading: false,
  ratingLeaderboardError: null,
  error: null,

  init: async () => {
    if (get().initialized) return;
    set({ initialized: true, authLoading: true });
    try {
      const profile = await fetchCurrentUser();
      if (!profile) {
        // Logged-out users still need an enabled login form, but no WebSocket
        // is opened until a cookie session exists.
        set({
          ...clearedRatingLeaderboardState(),
          authChecked: true,
          authLoading: false,
          user: null,
          profile: null,
          connection: 'closed',
          authAvailable: true,
        });
        return;
      }
      set({
        ...clearedRatingLeaderboardState(),
        authChecked: true,
        authLoading: false,
        ...profileFields(profile),
        connection: 'connecting',
        authAvailable: true,
        error: null,
      });
      connectSocket(set, get);
    } catch (error) {
      set({
        authChecked: true,
        authLoading: false,
        connection: 'closed',
        authAvailable: false,
        error: errorMessage(error, '无法确认登录状态，请稍后重试'),
      });
    }
  },

  login: async (username, password) => {
    const name = username.trim();
    if (!name || !password) return '请输入用户名和密码';
    try {
      await loginRequest(name, password);
      const profile = await fetchCurrentUser();
      if (!profile) return '登录成功，但无法读取用户资料';
      detachSocket();
      set({
        ...clearedRatingLeaderboardState(),
        authChecked: true,
        authLoading: false,
        ...profileFields(profile),
        connection: 'connecting',
        authAvailable: true,
        error: null,
      });
      connectSocket(set, get);
      return null;
    } catch (error) {
      return errorMessage(error, '登录失败，请稍后再试');
    }
  },

  register: async (username, password, inviteCode) => {
    const name = username.trim();
    const code = inviteCode.trim();
    if (!name || !password) return '请输入用户名和密码';
    if (!code) return '请输入邀请码';
    try {
      await registerRequest(name, password, code);
      const profile = await fetchCurrentUser();
      if (!profile) return '注册成功，但无法读取用户资料';
      detachSocket();
      set({
        ...clearedRatingLeaderboardState(),
        authChecked: true,
        authLoading: false,
        ...profileFields(profile),
        connection: 'connecting',
        authAvailable: true,
        error: null,
      });
      connectSocket(set, get);
      return null;
    } catch (error) {
      return errorMessage(error, '注册失败，请稍后再试');
    }
  },

  logout: async () => {
    const clearedLeaderboard = clearedRatingLeaderboardState();
    set(clearedLeaderboard);
    try {
      await logoutRequest();
    } catch {
      // Local logout must still work when the network is unavailable.
    }
    detachSocket();
    resetRoomRuntime(set);
    set({
      ...clearedLeaderboard,
      authChecked: true,
      authLoading: false,
      connection: 'closed',
      authAvailable: true,
      sessionId: null,
      user: null,
      profile: null,
      rooms: [],
      ...clearedEndedMatchesState(),
      maps: [],
      mapDetail: null,
      mapDetails: {},
      publishedMap: null,
      error: null,
    });
  },

  refreshProfile: async () => {
    await refreshProfileFromServer(set, get);
  },

  refreshRatingLeaderboard: async () => {
    const seq = ++ratingLeaderboardRequestSeq;
    set({ ratingLeaderboardLoading: true, ratingLeaderboardError: null });
    try {
      const result = await fetchRatingLeaderboardRequest();
      if (seq !== ratingLeaderboardRequestSeq) return;
      set({
        ratingLeaderboard: result.entries,
        ratingLeaderboardTotal: result.total,
        ratingLeaderboardLoading: false,
        ratingLeaderboardError: null,
      });
    } catch (error) {
      if (seq !== ratingLeaderboardRequestSeq) return;
      set({
        ratingLeaderboardLoading: false,
        ratingLeaderboardError: errorMessage(error, '排行榜加载失败，请稍后重试'),
      });
    }
  },

  loadMoreEndedMatches: async () => {
    const state = get();
    if (state.endedMatchesLoading || !state.endedMatchesHasMore) return;
    // The oldest loaded match is the exclusive keyset cursor. New matches
    // inserted above it never shift this page; de-duped length is not an offset.
    // With nothing loaded yet (an empty push window) the same request without
    // a cursor reads the newest page instead of leaving a stuck button.
    const before = state.endedMatches[state.endedMatches.length - 1]?.id ?? null;
    const seq = ++endedMatchesRequestSeq;
    set({ endedMatchesLoading: true, endedMatchesError: null });
    try {
      const page = await fetchRecentMatchesRequest(ENDED_MATCH_PAGE_SIZE, before);
      if (seq !== endedMatchesRequestSeq) return;
      const merged = mergeEndedMatches(get().endedMatches, page.items);
      const total = Math.max(page.total, merged.length);
      set({
        endedMatches: merged,
        endedMatchesTotal: total,
        // Server-computed from rows strictly older than the returned page.
        endedMatchesHasMore: page.hasMore,
        endedMatchesLoading: false,
        endedMatchesError: null,
      });
    } catch (error) {
      if (seq !== endedMatchesRequestSeq) return;
      set({
        endedMatchesLoading: false,
        endedMatchesError: errorMessage(error, '加载更多对局失败，请稍后重试'),
      });
    }
  },
  createInvite: async () => {
    // Send the price the confirmation box showed. The server re-checks it
    // against its authoritative setting inside the deduction transaction.
    const expectedPrice = get().profile?.invitePrice;
    if (expectedPrice === undefined) {
      throw new Error('尚未读取到邀请码价格，请刷新资料后重试');
    }
    // Let ApiError (including INSUFFICIENT_RATING / INVITE_PRICE_CHANGED)
    // propagate so ProfileView can show the server's exact explanation.
    try {
      const invite = await createInviteRequest(expectedPrice);
      await refreshProfileFromServer(set, get);
      return invite.code;
    } catch (error) {
      if (
        error instanceof ApiError &&
        (error.code === 'INSUFFICIENT_RATING' || error.code === 'INVITE_PRICE_CHANGED')
      ) {
        // Refresh so the confirmation box switches to the new authoritative
        // price (or balance) before the user tries again.
        await refreshProfileFromServer(set, get);
      }
      throw error;
    }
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

  createRoom: () => {
    if (!sendRaw({ type: 'createRoom' })) set({ error: '尚未连接到服务器' });
  },

  joinRoom: (roomId) => {
    const normalized = roomId.trim().toUpperCase();
    if (!normalized) {
      set({ error: '缺少房间号' });
      return;
    }
    if (!sendRaw({ type: 'joinRoom', roomId: normalized })) {
      set({ error: '尚未连接到服务器' });
    }
  },

  watchRoom: (roomId) => {
    const normalized = roomId.trim().toUpperCase();
    if (!normalized) {
      set({ error: '缺少房间号' });
      return;
    }
    if (!sendRaw({ type: 'watchRoom', roomId: normalized })) {
      set({ error: '尚未连接到服务器' });
    }
  },

  leaveRoom: () => {
    sendRaw({ type: 'leaveRoom' });
    resetRoomRuntime(set);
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

  transferHost: (playerId) => {
    if (!Number.isInteger(playerId) || playerId < 1) {
      set({ error: '无效的转让目标' });
      return;
    }
    if (!sendRaw({ type: 'transferHost', playerId })) {
      set({ error: '尚未连接到服务器' });
    }
  },

  setRoomRated: (rated) => {
    if (!sendRaw({ type: 'setRoomRated', rated })) {
      set({ error: '尚未连接到服务器' });
    }
  },

  getReplaySnapshot: (snapshotId) => {
    const id = snapshotId.trim();
    if (!id) return;
    set({ selectedReplayId: id });
    if (get().replaySnapshots[id] || pendingReplayRequests.has(id)) return;
    if (!sendRaw({ type: 'getReplaySnapshot', snapshotId: id })) {
      set({ error: '尚未连接到服务器', selectedReplayId: null });
      return;
    }
    pendingReplayRequests.add(id);
  },

  clearReplaySelection: () => set({ selectedReplayId: null }),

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

  sendFocus: (x, y) => {
    sendRaw({ type: 'focus', x, y });
  },

  reportError: (message) => set({ error: message }),

  clearError: () => set({ error: null }),
}));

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
  if (!context) return;
  const { set, get } = context;
  const state = get();
  const game = state.game;
  if (!game || state.gameEnded || state.room?.phase !== 'playing') return;
  const tickMs = localTickMs(get);
  const now = Date.now();
  const target = projectAuthoritativeTick(localAnchorTick, now - localAnchorAt, tickMs);
  settleLocalClockTo(target, set, get);
  const nextDue = localAnchorAt + (target - localAnchorTick + 1) * tickMs;
  localClockTimer = setTimeout(() => {
    localClockTimer = null;
    const current = get();
    if (!current.game || current.gameEnded || current.room?.phase !== 'playing') return;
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

function applyWelcomeUserProfile(profile: UserProfile | null, user: PublicUser): UserProfile | null {
  if (!profile) return null;
  return { ...profile, ...user };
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
      set((state) => {
        const profile = applyWelcomeUserProfile(state.profile, message.user);
        return {
          sessionId: message.sessionId,
          ...(profile ? profileFields(profile) : {}),
        };
      });
      break;
    case 'roomList': {
      const previous = get().endedMatches;
      const incoming = message.endedMatches ?? [];
      const total = Math.max(message.endedMatchesTotal ?? 0, incoming.length);
      // The push always carries the newest window. It is continuous with the
      // pages we already hold only when it overlaps them; otherwise more than a
      // full window of new matches arrived and a merged list would have a hole.
      const loadedIds = new Set(previous.map((match) => match.id));
      const overlaps = previous.length > 0 && incoming.some((match) => loadedIds.has(match.id));
      if (previous.length === 0 || incoming.length === 0 || !overlaps) {
        // Start again from the fresh window; every older row is then reachable
        // through the keyset cursor, so "load more" is lit only when rows remain.
        if (previous.length > 0) endedMatchesRequestSeq += 1; // cancel in-flight paging
        const fresh = mergeEndedMatches([], incoming);
        set({
          rooms: message.rooms,
          endedMatches: fresh,
          endedMatchesTotal: total,
          endedMatchesHasMore: total > fresh.length,
          endedMatchesLoading: false,
          endedMatchesError: null,
        });
        break;
      }
      // The overlapping window extends a contiguous prefix. Whether more rows
      // exist is a property of loaded-vs-total, not of the 10-row push window:
      // an exhausted shelf stays exhausted after an ordinary refresh.
      const merged = mergeEndedMatches(previous, incoming);
      const mergedTotal = Math.max(total, merged.length);
      set({
        rooms: message.rooms,
        endedMatches: merged,
        endedMatchesTotal: mergedTotal,
        endedMatchesHasMore: mergedTotal > merged.length,
        endedMatchesError: null,
      });
      break;
    }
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
      sessionSet(ROOM_ID_KEY, message.roomId);
      sessionSet(ROOM_ROLE_KEY, message.role);
      set({ playerId: message.playerId, roomRole: message.role });
      break;
    }
    case 'roomState': {
      const previousRoom = get().room;
      if (previousRoom && previousRoom.id !== message.room.id) {
        stopLocalEconomyClock();
        localIncome = [];
        localSettledTick = 0;
        localAnchorTick = 0;
        localAnchorAt = 0;
        set({
          chat: [],
          game: null,
          gameEnded: null,
          replayTimeline: [],
          replaySnapshots: {},
          selectedReplayId: null,
          playerFocuses: [],
        });
      }
      set({ room: message.room });
      if (message.room.phase !== 'playing') {
        stopLocalEconomyClock();
      } else {
        // Server opening order is gameStarted -> snapshot -> roomState(playing).
        // The snapshot cannot schedule while the cached room is still waiting,
        // so entering playing (or having a game without any armed timer) must
        // re-anchor and arm the local economy clock here as well.
        const enteringPlay = previousRoom?.phase !== 'playing';
        const tickMsChanged = previousRoom?.tickMs !== message.room.tickMs;
        const clockMissing = localClockTimer === null;
        if (
          localClockContext &&
          get().game &&
          !get().gameEnded &&
          (enteringPlay || tickMsChanged || clockMissing)
        ) {
          localAnchorTick = localSettledTick;
          localAnchorAt = Date.now();
          scheduleLocalClock();
        }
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
      localAnchorAt = Date.now();
      localClockContext = { set, get };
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
      set({
        game,
        gameEnded: null,
        replayTimeline: [],
        replaySnapshots: {},
        selectedReplayId: null,
        playerFocuses: [],
      });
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
          rated: message.rated,
          ranking: message.ranking,
        },
      });
      const me = get().profile;
      if (me) {
        const mine = message.ranking.find((entry) => entry.userId === me.id);
        if (mine) {
          const updated = { ...me, rating: mine.ratingAfter };
          set(profileFields(updated));
          // Refresh once after settlement so stats and match history catch up;
          // there is no polling loop here.
          void refreshProfileFromServer(set, get);
        }
      }
      break;
    }
    case 'replayTimeline':
      set({ replayTimeline: message.entries });
      break;
    case 'playerFocuses':
      set({ playerFocuses: message.focuses });
      break;
    case 'playerFocus':
      set((state) => {
        const next = state.playerFocuses.filter((entry) => entry.playerId !== message.playerId);
        if (message.position) {
          next.push({ playerId: message.playerId, position: message.position });
        }
        return { playerFocuses: next };
      });
      break;
    case 'replaySnapshot': {
      // Ignore a late reply from a room the user already left/replaced.
      if (!pendingReplayRequests.delete(message.snapshotId)) break;
      const snapshot: ReplaySnapshotState = {
        snapshotId: message.snapshotId,
        tick: message.tick,
        view: message.view,
        standings: message.standings ?? [],
      };
      // Replay data lives beside the live game; it must never replace the live
      // fog/full-map state, especially during an in-progress spectate.
      set((state) => ({
        replaySnapshots: {
          ...state.replaySnapshots,
          [message.snapshotId]: snapshot,
        },
      }));
      break;
    }
    case 'leftRoom': {
      resetRoomRuntime(set);
      break;
    }
    case 'error': {
      pendingMapRequests.clear();
      pendingReplayRequests.clear();
      if (message.code === 'REPLAY_NOT_FOUND') set({ selectedReplayId: null });
      const roomGone = message.code === 'ROOM_NOT_FOUND';
      const restoreFailed =
        !get().room &&
        (message.code === 'ROOM_NOT_WAITING' || message.code === 'ROOM_NOT_PLAYING');
      if (roomGone || restoreFailed) {
        sessionRemove(ROOM_ID_KEY);
        sessionRemove(ROOM_ROLE_KEY);
        if (get().room) resetRoomRuntime(set);
      }
      set({ error: message.message });
      break;
    }
    case 'pong':
      break;
  }
}
