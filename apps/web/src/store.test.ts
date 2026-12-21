import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { GameEvent } from '@generals/game-core';
import type {
  MatchHistoryItem,
  PublicUser,
  RoomState,
  RoomSummary,
  ServerToClientMessage,
  UserProfile,
} from '@generals/protocol';
import { canSubmitAuth } from './components/AuthView.js';
import { canDeleteMap } from './components/MapLibraryView.js';
import { inviteBalanceForRating } from './components/ProfileView.js';

class FakeWebSocket {
  static readonly OPEN = 1;
  static instances: FakeWebSocket[] = [];

  readyState = FakeWebSocket.OPEN;
  onopen: ((event: Event) => void) | null = null;
  onmessage: ((event: MessageEvent) => void) | null = null;
  onclose: ((event: CloseEvent) => void) | null = null;
  onerror: ((event: Event) => void) | null = null;
  readonly sent: string[] = [];
  closedWith: { code?: number; reason?: string } | null = null;

  constructor(readonly url: string) {
    FakeWebSocket.instances.push(this);
  }

  send(data: string): void {
    this.sent.push(data);
  }

  close(code?: number, reason?: string): void {
    this.readyState = 3;
    this.closedWith = { code, reason };
  }

  deliver(message: ServerToClientMessage): void {
    this.onmessage?.({ data: JSON.stringify(message) } as MessageEvent);
  }

  sentMessages(): Array<Record<string, unknown>> {
    return this.sent.map((raw) => JSON.parse(raw) as Record<string, unknown>);
  }
}

function memoryStorage(): Storage {
  const values = new Map<string, string>();
  return {
    getItem: (key) => values.get(key) ?? null,
    setItem: (key, value) => {
      values.set(key, value);
    },
    removeItem: (key) => {
      values.delete(key);
    },
    clear: () => values.clear(),
    key: (index) => [...values.keys()][index] ?? null,
    get length() {
      return values.size;
    },
  };
}

function installBrowser(): { localStorage: Storage; sessionStorage: Storage } {
  const localStorage = memoryStorage();
  const sessionStorage = memoryStorage();
  vi.stubGlobal('WebSocket', FakeWebSocket);
  vi.stubGlobal('window', {
    location: { protocol: 'http:', host: 'localhost:8080' },
    localStorage,
    sessionStorage,
    setTimeout: globalThis.setTimeout.bind(globalThis),
    clearTimeout: globalThis.clearTimeout.bind(globalThis),
  });
  return { localStorage, sessionStorage };
}

function jsonResponse(body: unknown, status = 200): Response {
  return {
    ok: status >= 200 && status < 300,
    status,
    json: async () => body,
  } as Response;
}

function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (reason?: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

const CREATED_AT = 1_700_000_000_000;

const PROFILE: UserProfile = {
  id: 1,
  username: 'Alpha',
  role: 'user',
  rating: 0,
  createdAt: CREATED_AT,
  stats: { games: 0, wins: 0, losses: 0, bestRating: 0 },
  matches: [],
  invites: [],
  invitePrice: 1,
};

const PUBLIC_USER: PublicUser = {
  id: PROFILE.id,
  username: PROFILE.username,
  role: PROFILE.role,
  rating: PROFILE.rating,
  createdAt: PROFILE.createdAt,
};

interface FetchOverrides {
  me?: () => Response | Promise<Response>;
  recent?: (query: string) => Response | Promise<Response>;
  login?: (body: Record<string, unknown>) => Response | Promise<Response>;
  register?: (body: Record<string, unknown>) => Response | Promise<Response>;
  logout?: () => Response | Promise<Response>;
  invites?: (body: Record<string, unknown>) => Response | Promise<Response>;
  leaderboard?: () => Response | Promise<Response>;
}

function installFetch(overrides: FetchOverrides = {}) {
  const fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const rawPath =
      typeof input === 'string' ? input : input instanceof URL ? input.pathname : input.url;
    const [path, query = ''] = rawPath.split('?');
    const method = (init?.method ?? 'GET').toUpperCase();
    let body: Record<string, unknown> = {};
    if (typeof init?.body === 'string' && init.body) {
      try {
        body = JSON.parse(init.body) as Record<string, unknown>;
      } catch {
        body = {};
      }
    }
    if (path === '/api/me' && method === 'GET') {
      return overrides.me ? overrides.me() : jsonResponse(PROFILE);
    }
    if (path === '/api/auth/login' && method === 'POST') {
      return overrides.login ? overrides.login(body) : jsonResponse({ user: PUBLIC_USER });
    }
    if (path === '/api/auth/register' && method === 'POST') {
      return overrides.register ? overrides.register(body) : jsonResponse({ user: PUBLIC_USER });
    }
    if (path === '/api/auth/logout' && method === 'POST') {
      return overrides.logout ? overrides.logout() : jsonResponse({ ok: true });
    }
    if (path === '/api/invites' && method === 'POST') {
      return overrides.invites
        ? overrides.invites(body)
        : jsonResponse({
            invite: {
              code: 'ABC123',
              kind: 'user',
              consumed: false,
              createdAt: CREATED_AT,
              consumedAt: null,
            },
          });
    }
    if (path === '/api/matches/recent' && method === 'GET') {
      return overrides.recent ? overrides.recent(query) : jsonResponse({ items: [], total: 0, limit: 10, offset: 0, hasMore: false });
    }
    if (path === '/api/leaderboard/rating' && method === 'GET') {
      return overrides.leaderboard
        ? overrides.leaderboard()
        : jsonResponse({ entries: [], total: 0 });
    }
    return jsonResponse({ code: 'NOT_FOUND', message: 'not found' }, 404);
  });
  vi.stubGlobal('fetch', fetchMock);
  return fetchMock;
}

const EMPTY_VIEW = {
  width: 4,
  height: 4,
  terrain: new Array<number>(16).fill(0),
  owner: new Array<number>(16).fill(0),
  army: new Array<number>(16).fill(0),
  visible: new Array<number>(16).fill(0),
};

const ECONOMY_VIEW = {
  width: 4,
  height: 2,
  // Base, City, Empty, unowned Ocean | visible enemy Empty, hidden enemy Base, fog, fog
  terrain: [3, 4, 1, 5, 1, 3, 0, 0],
  owner: [1, 1, 1, 0, 2, 2, 0, 0],
  army: [10, 10, 5, 0, 5, 10, 0, 0],
  visible: [1, 1, 1, 1, 1, 0, 0, 0],
};

const ECONOMY_STANDINGS = [
  { playerId: 1, army: 25, land: 3 },
  { playerId: 2, army: 15, land: 2 },
];

const ECONOMY_INCOME = [
  { playerId: 1, baseCityIncome: 2, globalIncome: 3, oceanDecay: 0 },
  { playerId: 2, baseCityIncome: 1, globalIncome: 2, oceanDecay: 0 },
];

function roomStateFor(tickMs: number, width: number, height: number): RoomState {
  return {
    id: 'ROOM',
    phase: 'playing',
    rated: true,
    createdAt: CREATED_AT,
    startedAt: CREATED_AT + 1,
    hostId: 1,
    maxPlayers: 16,
    tickMs,
    baseTickMs: 500,
    settings: { speed: 1, width, height, mountainRatio: 0, cityRatio: 0, hideMountainsCities: false },
    mapId: null,
    mapName: null,
    players: [
      {
        id: 1,
        userId: 1,
        nickname: 'Alpha',
        rating: 0,
        color: '#ffffff',
        connected: true,
        voted: true,
        isHost: true,
        eliminated: false,
        spectating: false,
        kills: 0,
        deathTick: null,
      },
      {
        id: 2,
        userId: 2,
        nickname: 'Beta',
        rating: 0,
        color: '#000000',
        connected: true,
        voted: true,
        isHost: false,
        eliminated: false,
        spectating: false,
        kills: 0,
        deathTick: null,
      },
    ],
    votes: { voted: 2, required: 2, total: 2 },
    countdownRemainingMs: null,
    canStart: false,
  };
}

interface BootOptions {
  tickMs?: number;
  view?: typeof EMPTY_VIEW;
  standings?: Array<{ playerId: number; army: number; land: number }>;
  income?: typeof ECONOMY_INCOME;
  includeIncome?: boolean;
}

async function bootEngine(options: BootOptions = {}) {
  const storage = installBrowser();
  installFetch();
  FakeWebSocket.instances.length = 0;
  const [{ useAppStore }, effectBus] = await Promise.all([
    import('./store.js'),
    import('./game/effectBus.js'),
  ]);
  await useAppStore.getState().init();
  const socket = FakeWebSocket.instances[0];
  if (!socket) throw new Error('Fake WebSocket did not connect');
  socket.onopen?.(new Event('open'));
  const view = options.view ?? EMPTY_VIEW;
  const tickMs = options.tickMs ?? 500;
  socket.deliver({
    type: 'welcome',
    sessionId: 'session-1',
    protocolVersion: 4,
    user: PUBLIC_USER,
  });
  socket.deliver({ type: 'joined', roomId: 'ROOM', role: 'player', playerId: 1 });
  socket.deliver({
    type: 'roomState',
    room: roomStateFor(tickMs, view.width, view.height),
  });
  socket.deliver({
    type: 'gameStarted',
    roomId: 'ROOM',
    tick: 0,
    width: view.width,
    height: view.height,
    preset: false,
    rated: true,
    players: [
      { id: 1, userId: 1, nickname: 'Alpha', rating: 0, color: '#ffffff' },
      { id: 2, userId: 2, nickname: 'Beta', rating: 0, color: '#000000' },
    ],
    standings: options.standings ?? [],
    ...(options.includeIncome
      ? {
          incomeRules: { baseIncome: 1, cityIncome: 1, globalEveryTicks: 24 },
          income: options.income ?? ECONOMY_INCOME,
        }
      : {}),
  });
  socket.deliver({
    type: 'snapshot',
    tick: 0,
    view,
    standings: options.standings ?? [],
    ...(options.includeIncome ? { income: options.income ?? ECONOMY_INCOME } : {}),
  });
  return { useAppStore, effectBus, socket, storage };
}

async function bootStore() {
  return bootEngine();
}

async function bootEconomyStore(tickMs = 500) {
  return bootEngine({
    tickMs,
    view: ECONOMY_VIEW,
    standings: ECONOMY_STANDINGS,
    includeIncome: true,
    income: ECONOMY_INCOME,
  });
}

function tickMessage(
  tick: number,
  diffs: Extract<ServerToClientMessage, { type: 'tick' }>['diffs'],
  events: GameEvent[] = [],
  standings?: Extract<ServerToClientMessage, { type: 'tick' }>['standings'],
  income?: Extract<ServerToClientMessage, { type: 'tick' }>['income'],
): Extract<ServerToClientMessage, { type: 'tick' }> {
  return {
    type: 'tick',
    tick,
    diffs,
    events,
    ...(standings ? { standings } : {}),
    ...(income ? { income } : {}),
  };
}

let cleanup: (() => void) | null = null;

beforeEach(() => {
  cleanup = null;
});

afterEach(() => {
  cleanup?.();
  cleanup = null;
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.resetModules();
});

describe('v4 authentication and room transport', () => {
  it('keeps WebSocket closed while logged out, keeps HTTP auth enabled, then sends only v4 calls after login', async () => {
    installBrowser();
    FakeWebSocket.instances.length = 0;
    let meCalls = 0;
    const fetchMock = installFetch({
      me: () => {
        meCalls += 1;
        if (meCalls === 1) {
          return jsonResponse({ code: 'UNAUTHENTICATED', message: '请先登录' }, 401);
        }
        return jsonResponse(PROFILE);
      },
    });
    const { useAppStore } = await import('./store.js');
    await useAppStore.getState().init();

    expect(FakeWebSocket.instances).toHaveLength(0);
    expect(useAppStore.getState().profile).toBeNull();
    expect(useAppStore.getState().authChecked).toBe(true);
    expect(useAppStore.getState().authAvailable).toBe(true);
    expect(useAppStore.getState().connection).toBe('closed');
    expect(canSubmitAuth(useAppStore.getState().connection, useAppStore.getState().authAvailable)).toBe(
      true,
    );
    expect(canSubmitAuth('closed', false)).toBe(false);

    const error = await useAppStore.getState().login(' Alpha ', 'secret');
    expect(error).toBeNull();
    expect(FakeWebSocket.instances).toHaveLength(1);
    expect(fetchMock).toHaveBeenCalledWith(
      '/api/auth/login',
      expect.objectContaining({ method: 'POST' }),
    );
    const socket = FakeWebSocket.instances[0]!;
    expect(useAppStore.getState().connection).toBe('connecting');
    expect(useAppStore.getState().profile?.username).toBe('Alpha');

    socket.onopen?.(new Event('open'));
    expect(socket.sentMessages()).toEqual([{ type: 'listMaps' }, { type: 'listRooms' }]);
    expect(socket.sentMessages().some((message) => message.type === 'hello')).toBe(false);
    expect(useAppStore.getState().connection).toBe('open');
  });

  it('submits registration over HTTP with the invite code before opening the WebSocket', async () => {
    installBrowser();
    FakeWebSocket.instances.length = 0;
    let meCalls = 0;
    let registerBody: Record<string, unknown> | null = null;
    installFetch({
      me: () => {
        meCalls += 1;
        return meCalls === 1
          ? jsonResponse({ code: 'UNAUTHENTICATED', message: '请先登录' }, 401)
          : jsonResponse(PROFILE);
      },
      register: (body) => {
        registerBody = body;
        return jsonResponse({ user: PUBLIC_USER });
      },
    });
    const { useAppStore } = await import('./store.js');
    await useAppStore.getState().init();
    expect(FakeWebSocket.instances).toHaveLength(0);

    const error = await useAppStore.getState().register('NewPlayer', 'pw', ' INV123 ');
    expect(error).toBeNull();
    expect(registerBody).toMatchObject({
      username: 'NewPlayer',
      password: 'pw',
      inviteCode: 'INV123',
    });
    expect(FakeWebSocket.instances).toHaveLength(1);
  });

  it('restores a spectator session with watchRoom and no player token', async () => {
    const { sessionStorage } = installBrowser();
    sessionStorage.setItem('generals-room-id', 'abcd');
    sessionStorage.setItem('generals-room-role', 'spectator');
    installFetch();
    FakeWebSocket.instances.length = 0;
    const { useAppStore } = await import('./store.js');
    await useAppStore.getState().init();
    const socket = FakeWebSocket.instances[0]!;
    socket.onopen?.(new Event('open'));
    const messages = socket.sentMessages();
    expect(messages).toContainEqual({ type: 'watchRoom', roomId: 'ABCD' });
    expect(messages.some((message) => message.type === 'joinRoom')).toBe(false);
    expect(messages.some((message) => 'token' in message)).toBe(false);
  });

  it('restores a player seat with joinRoom by user id and no player token', async () => {
    const { sessionStorage } = installBrowser();
    sessionStorage.setItem('generals-room-id', 'room');
    sessionStorage.setItem('generals-room-role', 'player');
    installFetch();
    FakeWebSocket.instances.length = 0;
    const { useAppStore } = await import('./store.js');
    await useAppStore.getState().init();
    const socket = FakeWebSocket.instances[0]!;
    socket.onopen?.(new Event('open'));
    const messages = socket.sentMessages();
    expect(messages).toContainEqual({ type: 'joinRoom', roomId: 'ROOM' });
    expect(messages.some((message) => 'token' in message)).toBe(false);
  });

  it('sends v4 room actions, host transfer, rated mode and replay requests', async () => {
    const { useAppStore, socket } = await bootStore();
    cleanup = () => socket.onclose?.({ code: 4000 } as CloseEvent);
    socket.sent.length = 0;

    useAppStore.getState().createRoom();
    useAppStore.getState().joinRoom(' abcd ');
    useAppStore.getState().watchRoom('efgh');
    useAppStore.getState().transferHost(2);
    useAppStore.getState().setRoomRated(false);
    useAppStore.getState().getReplaySnapshot('snap-1');
    useAppStore.getState().sendFocus(4, 5);

    expect(socket.sentMessages()).toEqual([
      { type: 'createRoom' },
      { type: 'joinRoom', roomId: 'ABCD' },
      { type: 'watchRoom', roomId: 'EFGH' },
      { type: 'transferHost', playerId: 2 },
      { type: 'setRoomRated', rated: false },
      { type: 'getReplaySnapshot', snapshotId: 'snap-1' },
      { type: 'focus', x: 4, y: 5 },
    ]);
    expect(useAppStore.getState().selectedReplayId).toBe('snap-1');
  });

  it('tracks full spectator focus snapshots and incremental focus removals', async () => {
    const { useAppStore, socket } = await bootStore();
    cleanup = () => socket.onclose?.({ code: 4000 } as CloseEvent);

    socket.deliver({
      type: 'playerFocuses',
      focuses: [
        { playerId: 1, position: { x: 2, y: 3 } },
        { playerId: 2, position: { x: 4, y: 5 } },
      ],
    });
    expect(useAppStore.getState().playerFocuses).toEqual([
      { playerId: 1, position: { x: 2, y: 3 } },
      { playerId: 2, position: { x: 4, y: 5 } },
    ]);

    socket.deliver({ type: 'playerFocus', playerId: 1, position: { x: 6, y: 7 } });
    expect(useAppStore.getState().playerFocuses).toContainEqual({
      playerId: 1,
      position: { x: 6, y: 7 },
    });
    socket.deliver({ type: 'playerFocus', playerId: 2, position: null });
    expect(useAppStore.getState().playerFocuses).toEqual([
      { playerId: 1, position: { x: 6, y: 7 } },
    ]);
  });

  it('updates the lobby from pushed roomList messages without polling', async () => {
    const { useAppStore, socket } = await bootStore();
    cleanup = () => socket.onclose?.({ code: 4000 } as CloseEvent);
    socket.sent.length = 0;
    const summary: RoomSummary = {
      id: 'WXYZ',
      phase: 'waiting',
      rated: true,
      createdAt: CREATED_AT,
      startedAt: null,
      playerCount: 1,
      maxPlayers: 16,
      hostName: 'Alpha',
      mapName: null,
      players: [
        {
          id: 1,
          userId: 1,
          username: 'Alpha',
          rating: 0,
          color: '#ffffff',
          isHost: true,
        },
      ],
    };
    socket.deliver({ type: 'roomList', rooms: [summary] });
    expect(useAppStore.getState().rooms).toEqual([summary]);
    expect(socket.sentMessages().some((message) => message.type === 'listRooms')).toBe(false);
  });

  it('keeps the live game separate from replay snapshots and records settlement ranking', async () => {
    const { useAppStore, socket } = await bootEconomyStore();
    cleanup = () => socket.onclose?.({ code: 4000 } as CloseEvent);
    const liveBefore = useAppStore.getState().game!;
    expect(liveBefore.terrain[0]).toBe(3);

    const timeline = [
      {
        snapshotId: 'snap-1',
        tick: 4,
        kind: 'elimination' as const,
        playerId: 2,
        killerId: 1,
        deathTick: 4,
        kills: 1,
        reason: 'baseCaptured',
      },
    ];
    socket.deliver({ type: 'replayTimeline', entries: timeline });
    expect(useAppStore.getState().replayTimeline).toEqual(timeline);

    socket.sent.length = 0;
    useAppStore.getState().getReplaySnapshot('snap-1');
    expect(socket.sentMessages()).toEqual([
      { type: 'getReplaySnapshot', snapshotId: 'snap-1' },
    ]);
    socket.deliver({
      type: 'replaySnapshot',
      snapshotId: 'snap-1',
      tick: 4,
      view: EMPTY_VIEW,
      standings: [],
    });

    const replayed = useAppStore.getState();
    expect(replayed.selectedReplayId).toBe('snap-1');
    expect(replayed.replaySnapshots['snap-1']?.tick).toBe(4);
    // A replay must never replace the live board or local-economy state.
    expect(replayed.game?.terrain[0]).toBe(3);
    expect(replayed.game?.tick).toBe(0);

    socket.deliver({
      type: 'gameEnded',
      winnerId: 1,
      winnerName: 'Alpha',
      tick: 24,
      reason: 'lastPlayerStanding',
      rated: true,
      ranking: [
        {
          playerId: 1,
          userId: 1,
          username: 'Alpha',
          ratingBefore: 0,
          ratingAfter: 1,
          ratingDelta: 1,
          rank: 1,
          kills: 1,
          deathTick: null,
        },
        {
          playerId: 2,
          userId: 2,
          username: 'Beta',
          ratingBefore: 0,
          ratingAfter: 0,
          ratingDelta: 0,
          rank: 2,
          kills: 0,
          deathTick: 4,
        },
      ],
    });
    expect(useAppStore.getState().gameEnded).toMatchObject({
      rated: true,
      winnerId: 1,
      ranking: [
        { userId: 1, rank: 1, ratingDelta: 1 },
        { userId: 2, rank: 2, ratingDelta: 0 },
      ],
    });
    useAppStore.getState().clearReplaySelection();
    expect(useAppStore.getState().selectedReplayId).toBeNull();
    expect(useAppStore.getState().game?.terrain[0]).toBe(3);
  });

  it('refreshes /api/me after generating an invite and preserves insufficient-rating errors', async () => {
    let currentProfile: UserProfile = {
      ...PROFILE,
      rating: 2.4,
      stats: { games: 2, wins: 1, losses: 1, bestRating: 2.4 },
    };
    const sentExpectedPrices: unknown[] = [];
    installFetch({
      me: () => jsonResponse(currentProfile),
      invites: (body) => {
        sentExpectedPrices.push(body.expectedPrice);
        currentProfile = {
          ...currentProfile,
          rating: 1.4,
          invites: [
            {
              code: 'ABC123',
              kind: 'user',
              consumed: false,
              createdAt: CREATED_AT,
              consumedAt: null,
            },
          ],
        };
        return jsonResponse({
          invite: currentProfile.invites[0],
        });
      },
    });
    installBrowser();
    FakeWebSocket.instances.length = 0;
    const { useAppStore } = await import('./store.js');
    await useAppStore.getState().init();
    expect(useAppStore.getState().profile?.rating).toBe(2.4);

    const code = await useAppStore.getState().createInvite();
    expect(code).toBe('ABC123');
    // The request carries the price the confirmation box showed.
    expect(sentExpectedPrices).toEqual([1]);
    expect(useAppStore.getState().profile?.rating).toBe(1.4);
    expect(useAppStore.getState().profile?.invites.map((invite) => invite.code)).toEqual(['ABC123']);

    // A stale client may still try when the server has already spent the point.
    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: RequestInfo | URL) => {
        const path = typeof input === 'string' ? input : input.toString();
        if (path === '/api/invites') {
          return jsonResponse(
            { code: 'INSUFFICIENT_RATING', message: 'rating 不足 1.00，无法生成邀请码' },
            409,
          );
        }
        return jsonResponse(currentProfile);
      }),
    );
    await expect(useAppStore.getState().createInvite()).rejects.toThrow(
      'rating 不足 1.00，无法生成邀请码',
    );
  });

  it('refreshes the profile and surfaces the server error when the confirmed invite price is stale', async () => {
    let currentProfile: UserProfile = {
      ...PROFILE,
      rating: 2.4,
      invitePrice: 1,
      stats: { games: 2, wins: 1, losses: 1, bestRating: 2.4 },
    };
    let inviteAttempts = 0;
    const sentExpectedPrices: unknown[] = [];
    installFetch({
      me: () => jsonResponse(currentProfile),
      invites: (body) => {
        inviteAttempts += 1;
        sentExpectedPrices.push(body.expectedPrice);
        // An admin raised the price after the confirmation box was opened.
        currentProfile = { ...currentProfile, invitePrice: 0.1234 };
        return jsonResponse(
          {
            code: 'INVITE_PRICE_CHANGED',
            message: '邀请码价格已调整为 0.1234 rating，请确认新价格后再生成',
          },
          409,
        );
      },
    });
    installBrowser();
    FakeWebSocket.instances.length = 0;
    const { useAppStore } = await import('./store.js');
    await useAppStore.getState().init();
    expect(useAppStore.getState().profile?.invitePrice).toBe(1);

    await expect(useAppStore.getState().createInvite()).rejects.toThrow(
      '邀请码价格已调整为 0.1234 rating，请确认新价格后再生成',
    );
    expect(sentExpectedPrices).toEqual([1]);
    // A stale price never debits or mints anything client-side: the profile is
    // re-read so the box now shows the new price.
    expect(inviteAttempts).toBe(1);
    expect(useAppStore.getState().profile?.invitePrice).toBe(0.1234);
    expect(useAppStore.getState().profile?.rating).toBe(2.4);
  });

  it('logout closes the socket and returns to the logged-out auth surface', async () => {
    const { useAppStore, socket, storage } = await bootStore();
    cleanup = () => socket.onclose?.({ code: 4000 } as CloseEvent);
    storage.sessionStorage.setItem('generals-room-id', 'ROOM');
    storage.sessionStorage.setItem('generals-room-role', 'player');

    await useAppStore.getState().logout();
    expect(socket.closedWith?.code).toBe(1000);
    expect(useAppStore.getState().profile).toBeNull();
    expect(useAppStore.getState().room).toBeNull();
    expect(useAppStore.getState().connection).toBe('closed');
    expect(useAppStore.getState().authAvailable).toBe(true);
    expect(storage.sessionStorage.getItem('generals-room-id')).toBeNull();
    expect(storage.sessionStorage.getItem('generals-room-role')).toBeNull();
    expect(canSubmitAuth(useAppStore.getState().connection, useAppStore.getState().authAvailable)).toBe(
      true,
    );
  });
});

describe('global rating leaderboard', () => {
  const firstEntry = {
    rank: 1,
    userId: 2,
    username: 'Beta',
    rating: 10.25,
    games: 8,
    wins: 6,
  };
  const secondEntry = {
    rank: 2,
    userId: 1,
    username: 'Alpha',
    rating: 4.5,
    games: 3,
    wins: 1,
  };

  it('loads the global rating leaderboard and total', async () => {
    installBrowser();
    FakeWebSocket.instances.length = 0;
    const fetchMock = installFetch({
      leaderboard: () => jsonResponse({ entries: [firstEntry, secondEntry], total: 12 }),
    });
    const { useAppStore } = await import('./store.js');
    await useAppStore.getState().init();

    await useAppStore.getState().refreshRatingLeaderboard();

    const state = useAppStore.getState();
    expect(fetchMock).toHaveBeenCalledWith(
      '/api/leaderboard/rating',
      expect.objectContaining({ credentials: 'same-origin' }),
    );
    expect(state.ratingLeaderboard).toEqual([firstEntry, secondEntry]);
    expect(state.ratingLeaderboardTotal).toBe(12);
    expect(state.ratingLeaderboardLoading).toBe(false);
    expect(state.ratingLeaderboardError).toBeNull();
  });

  it('keeps the last successful list on failure without setting the global error toast', async () => {
    installBrowser();
    FakeWebSocket.instances.length = 0;
    let calls = 0;
    installFetch({
      leaderboard: () => {
        calls += 1;
        if (calls === 1) {
          return jsonResponse({ entries: [firstEntry], total: 1 });
        }
        return jsonResponse(
          { code: 'LEADERBOARD_UNAVAILABLE', message: '排行榜暂不可用' },
          503,
        );
      },
    });
    const { useAppStore } = await import('./store.js');
    await useAppStore.getState().init();
    await useAppStore.getState().refreshRatingLeaderboard();
    expect(useAppStore.getState().ratingLeaderboard).toEqual([firstEntry]);

    await useAppStore.getState().refreshRatingLeaderboard();
    const state = useAppStore.getState();
    expect(state.ratingLeaderboard).toEqual([firstEntry]);
    expect(state.ratingLeaderboardTotal).toBe(1);
    expect(state.ratingLeaderboardLoading).toBe(false);
    expect(state.ratingLeaderboardError).toBe('排行榜暂不可用');
    expect(state.error).toBeNull();
  });

  it('clears leaderboard data and invalidates in-flight work on logout', async () => {
    installBrowser();
    FakeWebSocket.instances.length = 0;
    installFetch({
      leaderboard: () => jsonResponse({ entries: [firstEntry], total: 1 }),
    });
    const { useAppStore } = await import('./store.js');
    await useAppStore.getState().init();
    await useAppStore.getState().refreshRatingLeaderboard();
    expect(useAppStore.getState().ratingLeaderboard).toEqual([firstEntry]);

    await useAppStore.getState().logout();
    const state = useAppStore.getState();
    expect(state.ratingLeaderboard).toEqual([]);
    expect(state.ratingLeaderboardTotal).toBe(0);
    expect(state.ratingLeaderboardLoading).toBe(false);
    expect(state.ratingLeaderboardError).toBeNull();
  });

  it('keeps the newest concurrent request result and ignores an older late response', async () => {
    installBrowser();
    FakeWebSocket.instances.length = 0;
    const first = deferred<Response>();
    const second = deferred<Response>();
    let calls = 0;
    installFetch({
      leaderboard: () => {
        calls += 1;
        return calls === 1 ? first.promise : second.promise;
      },
    });
    const { useAppStore } = await import('./store.js');
    await useAppStore.getState().init();

    const firstRefresh = useAppStore.getState().refreshRatingLeaderboard();
    const secondRefresh = useAppStore.getState().refreshRatingLeaderboard();
    expect(calls).toBe(2);
    expect(useAppStore.getState().ratingLeaderboardLoading).toBe(true);

    second.resolve(jsonResponse({ entries: [secondEntry, firstEntry], total: 2 }));
    await secondRefresh;
    expect(useAppStore.getState().ratingLeaderboard).toEqual([secondEntry, firstEntry]);
    expect(useAppStore.getState().ratingLeaderboardTotal).toBe(2);
    expect(useAppStore.getState().ratingLeaderboardLoading).toBe(false);

    first.resolve(jsonResponse({ entries: [firstEntry], total: 1 }));
    await firstRefresh;
    const state = useAppStore.getState();
    expect(state.ratingLeaderboard).toEqual([secondEntry, firstEntry]);
    expect(state.ratingLeaderboardTotal).toBe(2);
    expect(state.ratingLeaderboardLoading).toBe(false);
    expect(state.ratingLeaderboardError).toBeNull();
  });
});

describe('map deletion permissions', () => {
  it('allows owners and admins only, and keeps legacy ownerless maps admin-only', () => {
    const map = {
      id: 'MAP1',
      name: 'Test',
      width: 8,
      height: 8,
      ownerId: 7,
      updatedAt: CREATED_AT,
    };
    const owner: UserProfile = { ...PROFILE, id: 7, role: 'user' };
    const stranger: UserProfile = { ...PROFILE, id: 8, role: 'user' };
    const admin: UserProfile = { ...PROFILE, id: 9, role: 'admin' };

    expect(canDeleteMap(map, owner)).toBe(true);
    expect(canDeleteMap(map, stranger)).toBe(false);
    expect(canDeleteMap({ ...map, ownerId: null }, owner)).toBe(false);
    expect(canDeleteMap({ ...map, ownerId: null }, admin)).toBe(true);
    expect(canDeleteMap(map, admin)).toBe(true);
  });

  it('computes invite balance from the server-invite price, including fractional and free prices', () => {
    expect(inviteBalanceForRating(0, 1)).toBe(0);
    expect(inviteBalanceForRating(0.9999, 1)).toBe(0);
    expect(inviteBalanceForRating(1, 1)).toBe(1);
    expect(inviteBalanceForRating(2.99, 1)).toBe(2);
    expect(inviteBalanceForRating(9, 2.7)).toBe(3);
    expect(inviteBalanceForRating(0, 0)).toBeNull();
    expect(inviteBalanceForRating(9, 0)).toBeNull();
  });
});

describe('game start clock ordering', () => {
  it('arms local ticking when roomState(playing) arrives after gameStarted -> snapshot', async () => {
    vi.useFakeTimers();
    installBrowser();
    installFetch();
    FakeWebSocket.instances.length = 0;
    const { useAppStore } = await import('./store.js');
    await useAppStore.getState().init();
    const socket = FakeWebSocket.instances[0]!;
    cleanup = () => socket.onclose?.({ code: 4000 } as CloseEvent);
    socket.onopen?.(new Event('open'));
    socket.deliver({ type: 'joined', roomId: 'ROOM', role: 'player', playerId: 1 });

    const waitingRoom: RoomState = {
      ...roomStateFor(500, ECONOMY_VIEW.width, ECONOMY_VIEW.height),
      phase: 'waiting',
      startedAt: null,
    };
    socket.deliver({ type: 'roomState', room: waitingRoom });
    expect(useAppStore.getState().room?.phase).toBe('waiting');

    socket.deliver({
      type: 'gameStarted',
      roomId: 'ROOM',
      tick: 0,
      width: ECONOMY_VIEW.width,
      height: ECONOMY_VIEW.height,
      preset: false,
      rated: true,
      players: [
        { id: 1, userId: 1, nickname: 'Alpha', rating: 0, color: '#ffffff' },
        { id: 2, userId: 2, nickname: 'Beta', rating: 0, color: '#000000' },
      ],
      standings: ECONOMY_STANDINGS,
      incomeRules: { baseIncome: 1, cityIncome: 1, globalEveryTicks: 24 },
      income: ECONOMY_INCOME,
    });
    socket.deliver({
      type: 'snapshot',
      tick: 0,
      view: ECONOMY_VIEW,
      standings: ECONOMY_STANDINGS,
      income: ECONOMY_INCOME,
    });

    // The snapshot arrived while the cached room was still waiting, so no
    // local clock may have been scheduled yet.
    expect(useAppStore.getState().room?.phase).toBe('waiting');
    expect(useAppStore.getState().game?.tick).toBe(0);
    vi.advanceTimersByTime(1000);
    expect(useAppStore.getState().game?.tick).toBe(0);

    socket.deliver({
      type: 'roomState',
      room: roomStateFor(500, ECONOMY_VIEW.width, ECONOMY_VIEW.height),
    });
    expect(useAppStore.getState().room?.phase).toBe('playing');

    vi.advanceTimersByTime(500);
    const game = useAppStore.getState().game!;
    expect(game.tick).toBe(1);
    expect(game.army[0]).toBe(11);
  });
});

describe('client tick batch and snapshot state', () => {
  it('coalesces a burst of ticks into one store commit while preserving diffs and event order', async () => {
    const { useAppStore, effectBus, socket } = await bootStore();
    cleanup = () => socket.onclose?.({ code: 4000 } as CloseEvent);
    const state = useAppStore.getState();
    const initialGame = state.game;
    const events: GameEvent[] = [];
    const unsubscribeEvents = effectBus.onGameEvents((batch) => events.push(...batch));
    let gameUpdates = 0;
    const unsubscribe = useAppStore.subscribe((next) => {
      if (next.game !== initialGame) gameUpdates += 1;
    });

    const firstEvent: GameEvent = {
      type: 'tileCaptured',
      tick: 1,
      playerId: 1,
      x: 0,
      y: 0,
      terrain: 1,
      fromOwner: 0,
      army: 5,
    };
    const secondEvent: GameEvent = {
      type: 'tileCaptured',
      tick: 2,
      playerId: 1,
      x: 1,
      y: 0,
      terrain: 1,
      fromOwner: 0,
      army: 7,
    };
    socket.deliver(
      tickMessage(
        1,
        [{ x: 0, y: 0, terrain: 1, owner: 1, army: 5, visible: 1 }],
        [firstEvent],
        [{ playerId: 1, army: 5, land: 1 }],
      ),
    );
    socket.deliver(
      tickMessage(
        2,
        [{ x: 1, y: 0, terrain: 1, owner: 1, army: 7, visible: 1 }],
        [secondEvent],
        [{ playerId: 1, army: 7, land: 2 }],
      ),
    );

    expect(gameUpdates).toBe(0);
    await new Promise<void>((resolve) => setTimeout(resolve, 25));
    expect(gameUpdates).toBe(1);
    const game = useAppStore.getState().game!;
    expect(game.tick).toBe(2);
    expect(game.owner[0]).toBe(1);
    expect(game.army[0]).toBe(5);
    expect(game.owner[1]).toBe(1);
    expect(game.army[1]).toBe(7);
    expect(game.standings).toEqual([{ playerId: 1, army: 7, land: 2 }]);
    expect(events).toEqual([firstEvent, secondEvent]);

    unsubscribe();
    unsubscribeEvents();
  });

  it('flushes queued ticks before a command receipt so state and control order stay intact', async () => {
    const { useAppStore, effectBus, socket } = await bootStore();
    cleanup = () => socket.onclose?.({ code: 4000 } as CloseEvent);
    const order: string[] = [];
    let receiptTick: number | null = null;
    const unsubscribeGame = effectBus.onGameEvents((events) => {
      if (events.length > 0) order.push('game');
    });
    const unsubscribeControl = effectBus.onControlEvents((event) => {
      order.push('command');
      receiptTick = useAppStore.getState().game?.tick ?? null;
    });
    let gameUpdates = 0;
    const initialGame = useAppStore.getState().game;
    const unsubscribeStore = useAppStore.subscribe((state) => {
      if (state.game !== initialGame) gameUpdates += 1;
    });

    socket.deliver(
      tickMessage(
        3,
        [{ x: 2, y: 0, terrain: 1, owner: 1, army: 9, visible: 1 }],
        [
          {
            type: 'tileCaptured',
            tick: 3,
            playerId: 1,
            x: 2,
            y: 0,
            terrain: 1,
            fromOwner: 0,
            army: 9,
          },
        ],
      ),
    );
    socket.deliver({
      type: 'commandResult',
      tick: 3,
      routeId: 'route-a',
      seq: 1,
      status: 'ok',
      from: { x: 0, y: 0 },
      to: { x: 1, y: 0 },
    });

    expect(gameUpdates).toBe(1);
    expect(useAppStore.getState().game?.tick).toBe(3);
    expect(useAppStore.getState().game?.army[2]).toBe(9);
    expect(receiptTick).toBe(3);
    expect(order).toEqual(['game', 'command']);

    unsubscribeStore();
    unsubscribeControl();
    unsubscribeGame();
  });

  it('replaces the full fog snapshot on reconnect instead of retaining stale tiles', async () => {
    const { useAppStore, socket } = await bootStore();
    cleanup = () => socket.onclose?.({ code: 4000 } as CloseEvent);
    socket.deliver(
      tickMessage(
        4,
        [{ x: 0, y: 0, terrain: 2, owner: 1, army: 11, visible: 1 }],
        [],
        [{ playerId: 1, army: 11, land: 1 }],
      ),
    );
    await new Promise<void>((resolve) => setTimeout(resolve, 25));
    expect(useAppStore.getState().game?.owner[0]).toBe(1);

    socket.deliver({
      type: 'snapshot',
      tick: 9,
      view: {
        ...EMPTY_VIEW,
        terrain: new Array<number>(16).fill(0),
        owner: new Array<number>(16).fill(0),
        army: new Array<number>(16).fill(0),
        visible: new Array<number>(16).fill(0),
      },
      standings: [{ playerId: 1, army: 3, land: 0 }],
    });
    const game = useAppStore.getState().game!;
    expect(game.tick).toBe(9);
    expect(game.owner[0]).toBe(0);
    expect(game.army[0]).toBe(0);
    expect(game.terrain[0]).toBe(0);
    expect(game.visible[0]).toBe(0);
    expect(game.standings).toEqual([{ playerId: 1, army: 3, land: 0 }]);
    expect(game.terrain).toBeInstanceOf(Uint8Array);
    expect(game.owner).toBeInstanceOf(Uint32Array);
    expect(game.army).toBeInstanceOf(Int32Array);
    expect(game.visible).toBeInstanceOf(Uint8Array);
  });

  it('advances visible local income and match-wide standings at room.tickMs, including the tick-24 global bonus', async () => {
    vi.useFakeTimers();
    const { useAppStore, socket } = await bootEconomyStore(500);
    cleanup = () => socket.onclose?.({ code: 4000 } as CloseEvent);

    vi.advanceTimersByTime(500);
    let game = useAppStore.getState().game!;
    expect(game.tick).toBe(1);
    expect(game.army[0]).toBe(11);
    expect(game.army[1]).toBe(11);
    expect(game.army[2]).toBe(5);
    expect(game.army[3]).toBe(0);
    expect(game.army[4]).toBe(5);
    expect(game.army[5]).toBe(10);
    expect(game.standings).toEqual([
      { playerId: 1, army: 27, land: 3 },
      { playerId: 2, army: 16, land: 2 },
    ]);

    vi.advanceTimersByTime(500 * 23);
    game = useAppStore.getState().game!;
    expect(game.tick).toBe(24);
    expect(game.army[0]).toBe(35);
    expect(game.army[1]).toBe(35);
    expect(game.army[2]).toBe(6);
    expect(game.army[3]).toBe(0);
    expect(game.army[4]).toBe(6);
    expect(game.army[5]).toBe(10);
    expect(game.standings).toEqual([
      { playerId: 1, army: 76, land: 3 },
      { playerId: 2, army: 41, land: 2 },
    ]);
  });

  it('catches up exactly once across sparse ticks, reconciles standings, and resets on reconnect snapshot', async () => {
    vi.useFakeTimers();
    const { useAppStore, socket } = await bootEconomyStore(500);
    cleanup = () => socket.onclose?.({ code: 4000 } as CloseEvent);
    const order: string[] = [];
    let receiptTick: number | null = null;
    const unsubscribeControl = (await import('./game/effectBus.js')).onControlEvents((event) => {
      order.push('command');
      receiptTick = event.tick;
    });

    vi.advanceTimersByTime(1000);
    expect(useAppStore.getState().game!.tick).toBe(2);
    expect(useAppStore.getState().game!.army[0]).toBe(12);

    // The server skipped ticks 1..2 and sends tick 3 only for a real change.
    // The client must finish its local tick-3 income before applying the diff.
    socket.deliver(
      tickMessage(
        3,
        [{ x: 2, y: 0, terrain: 1, owner: 1, army: 7, visible: 1 }],
        [],
        [
          { playerId: 1, army: 40, land: 3 },
          { playerId: 2, army: 18, land: 2 },
        ],
      ),
    );
    socket.deliver({
      type: 'commandResult',
      tick: 3,
      routeId: 'local-catchup',
      seq: 1,
      status: 'ok',
      from: { x: 2, y: 0 },
      to: { x: 3, y: 0 },
    });
    vi.advanceTimersByTime(0);
    expect(useAppStore.getState().game!.tick).toBe(3);
    expect(useAppStore.getState().game!.army[0]).toBe(13);
    expect(useAppStore.getState().game!.army[2]).toBe(7);
    expect(useAppStore.getState().game!.standings).toEqual([
      { playerId: 1, army: 40, land: 3 },
      { playerId: 2, army: 18, land: 2 },
    ]);
    expect(receiptTick).toBe(3);
    expect(order).toEqual(['command']);

    // A reconnect snapshot replaces the local projection and re-anchors the
    // clock: the next tick is applied once, not replayed from the old timeline.
    socket.deliver({
      type: 'snapshot',
      tick: 10,
      view: {
        ...ECONOMY_VIEW,
        terrain: [3, 4, 1, 5, 1, 3, 0, 0],
        owner: [1, 1, 1, 0, 2, 2, 0, 0],
        army: [50, 50, 50, 0, 50, 50, 0, 0],
      },
      standings: [
        { playerId: 1, army: 150, land: 3 },
        { playerId: 2, army: 100, land: 2 },
      ],
      income: [
        { playerId: 1, baseCityIncome: 2, globalIncome: 3, oceanDecay: 0 },
        { playerId: 2, baseCityIncome: 1, globalIncome: 2, oceanDecay: 0 },
      ],
    });
    expect(useAppStore.getState().game!.tick).toBe(10);
    expect(useAppStore.getState().game!.army[0]).toBe(50);
    vi.advanceTimersByTime(500);
    expect(useAppStore.getState().game!.tick).toBe(11);
    expect(useAppStore.getState().game!.army[0]).toBe(51);
    expect(useAppStore.getState().game!.standings).toEqual([
      { playerId: 1, army: 152, land: 3 },
      { playerId: 2, army: 101, land: 2 },
    ]);
    unsubscribeControl();
  });
});

function endedMatch(id: string, endedAt: number): MatchHistoryItem {
  return {
    id,
    roomId: null,
    mapName: 'Ended Map',
    rated: true,
    startedAt: endedAt - 1_000,
    endedAt,
    durationMs: 1_000,
    winnerUserId: 1,
    winnerUsername: 'Alpha',
    participants: [
      {
        userId: 1,
        username: 'Alpha',
        rank: 1,
        kills: 0,
        deathTick: null,
        ratingBefore: 0,
        ratingAfter: 1,
        ratingDelta: 1,
      },
    ],
  };
}

describe('lobby ended-match paging', () => {
  it('merges pushed and paged matches by id and keeps loaded pages across pushes', async () => {
    installBrowser();
    FakeWebSocket.instances.length = 0;
    const pushed = Array.from({ length: 10 }, (_, index) =>
      endedMatch(`m-${10 - index}`, (10 - index) * 1_000),
    );
    const older = endedMatch('m-0', 0);
    const fetchMock = installFetch({
      recent: (query) => {
        // Keyset paging: the cursor is the oldest loaded match, never the
        // de-duplicated array length used as an offset.
        expect(query).toBe('limit=10&before=m-1');
        return jsonResponse({
          items: [older],
          total: 11,
          limit: 10,
          offset: 0,
          hasMore: false,
          nextBefore: null,
        });
      },
    });
    const { useAppStore } = await import('./store.js');
    await useAppStore.getState().init();
    const socket = FakeWebSocket.instances[0]!;
    socket.onopen?.(new Event('open'));

    socket.deliver({
      type: 'roomList',
      rooms: [],
      endedMatches: pushed,
      endedMatchesTotal: 11,
      endedMatchesHasMore: true,
    });
    expect(useAppStore.getState().endedMatches.map((match) => match.id)).toEqual(
      pushed.map((match) => match.id),
    );
    expect(useAppStore.getState().endedMatchesTotal).toBe(11);
    expect(useAppStore.getState().endedMatchesHasMore).toBe(true);

    await useAppStore.getState().loadMoreEndedMatches();
    expect(fetchMock).toHaveBeenCalledWith(
      '/api/matches/recent?limit=10&before=m-1',
      expect.anything(),
    );
    expect(useAppStore.getState().endedMatches).toHaveLength(11);
    expect(useAppStore.getState().endedMatches[10]!.id).toBe('m-0');
    expect(useAppStore.getState().endedMatchesHasMore).toBe(false);
    expect(useAppStore.getState().endedMatchesLoading).toBe(false);

    // A later push must not collapse the shelf back to the newest window.
    socket.deliver({
      type: 'roomList',
      rooms: [],
      endedMatches: pushed,
      endedMatchesTotal: 11,
      endedMatchesHasMore: false,
    });
    expect(useAppStore.getState().endedMatches).toHaveLength(11);
    expect(useAppStore.getState().endedMatchesHasMore).toBe(false);
  });

  it('does not re-light an exhausted shelf on an ordinary roomList push', async () => {
    installBrowser();
    FakeWebSocket.instances.length = 0;
    // Twelve settled matches: the push window is the newest ten, total 12.
    let records = Array.from({ length: 12 }, (_, index) => {
      const n = 12 - index;
      return endedMatch(`m-${n}`, n * 1_000);
    });
    const pageFor = (query: string) => {
      const params = new URLSearchParams(query);
      const limit = Number(params.get('limit') ?? '10');
      const before = params.get('before');
      const cursor = before ? records.findIndex((item) => item.id === before) : -1;
      const start = before ? cursor + 1 : 0;
      const items = records.slice(start, start + limit);
      const hasMore = start + items.length < records.length;
      return jsonResponse({
        items,
        total: records.length,
        limit,
        offset: 0,
        hasMore,
        nextBefore: hasMore ? items[items.length - 1]!.id : null,
      });
    };
    installFetch({ recent: pageFor });
    const { useAppStore } = await import('./store.js');
    await useAppStore.getState().init();
    const socket = FakeWebSocket.instances[0]!;
    socket.onopen?.(new Event('open'));

    socket.deliver({
      type: 'roomList',
      rooms: [],
      endedMatches: records.slice(0, 10),
      endedMatchesTotal: 12,
      endedMatchesHasMore: true,
      endedMatchesNextBefore: 'm-3',
    });
    expect(useAppStore.getState().endedMatchesHasMore).toBe(true);
    await useAppStore.getState().loadMoreEndedMatches();
    expect(useAppStore.getState().endedMatches).toHaveLength(12);
    expect(useAppStore.getState().endedMatchesHasMore).toBe(false);

    // The server computes endedMatchesHasMore from the 10-row push window, so
    // it is still true here even though this client has loaded every row.
    socket.deliver({
      type: 'roomList',
      rooms: [],
      endedMatches: records.slice(0, 10),
      endedMatchesTotal: 12,
      endedMatchesHasMore: true,
      endedMatchesNextBefore: 'm-3',
    });
    expect(useAppStore.getState().endedMatches).toHaveLength(12);
    expect(useAppStore.getState().endedMatchesHasMore).toBe(false);

    // A new match arrives: the overlapping window extends the loaded prefix,
    // so everything is still loaded and the button stays off.
    records = [endedMatch('m-13', 13_000), ...records];
    socket.deliver({
      type: 'roomList',
      rooms: [],
      endedMatches: records.slice(0, 10),
      endedMatchesTotal: 13,
      endedMatchesHasMore: true,
      endedMatchesNextBefore: 'm-4',
    });
    expect(useAppStore.getState().endedMatches.map((item) => item.id)).toEqual(
      records.map((item) => item.id),
    );
    expect(useAppStore.getState().endedMatchesHasMore).toBe(false);
  });

  it('loads without a gap when more than ten new matches arrive between refreshes', async () => {
    installBrowser();
    FakeWebSocket.instances.length = 0;
    let records = Array.from({ length: 20 }, (_, index) => {
      const n = 20 - index;
      return endedMatch(`m-${n}`, n * 1_000);
    });
    const fetchMock = installFetch({
      recent: (query) => {
        const params = new URLSearchParams(query);
        const limit = Number(params.get('limit') ?? '10');
        const before = params.get('before');
        const cursor = before ? records.findIndex((item) => item.id === before) : -1;
        expect(before ? cursor >= 0 : true).toBe(true);
        const start = before ? cursor + 1 : 0;
        const items = records.slice(start, start + limit);
        const hasMore = start + items.length < records.length;
        return jsonResponse({
          items,
          total: records.length,
          limit,
          offset: 0,
          hasMore,
          nextBefore: hasMore ? items[items.length - 1]!.id : null,
        });
      },
    });
    const { useAppStore } = await import('./store.js');
    await useAppStore.getState().init();
    const socket = FakeWebSocket.instances[0]!;
    socket.onopen?.(new Event('open'));

    socket.deliver({
      type: 'roomList',
      rooms: [],
      endedMatches: records.slice(0, 10),
      endedMatchesTotal: 20,
      endedMatchesHasMore: true,
      endedMatchesNextBefore: 'm-11',
    });
    await useAppStore.getState().loadMoreEndedMatches();
    expect(useAppStore.getState().endedMatches).toHaveLength(20);
    expect(useAppStore.getState().endedMatchesHasMore).toBe(false);

    // Fifteen new matches arrive (> the 10-row push window). The push only
    // carries the new top ten and no longer overlaps the loaded prefix.
    const fresh = Array.from({ length: 15 }, (_, index) => {
      const n = 35 - index;
      return endedMatch(`m-${n}`, n * 1_000);
    });
    records = [...fresh, ...records];
    socket.deliver({
      type: 'roomList',
      rooms: [],
      endedMatches: records.slice(0, 10),
      endedMatchesTotal: 35,
      endedMatchesHasMore: true,
      endedMatchesNextBefore: 'm-26',
    });
    // Merging the disjoint windows would leave an unreachable hole, so the
    // shelf restarts at the fresh window and the button is genuinely usable.
    expect(useAppStore.getState().endedMatches.map((item) => item.id)).toEqual(
      records.slice(0, 10).map((item) => item.id),
    );
    expect(useAppStore.getState().endedMatchesTotal).toBe(35);
    expect(useAppStore.getState().endedMatchesHasMore).toBe(true);

    await useAppStore.getState().loadMoreEndedMatches();
    await useAppStore.getState().loadMoreEndedMatches();
    await useAppStore.getState().loadMoreEndedMatches();
    expect(useAppStore.getState().endedMatches.map((item) => item.id)).toEqual(
      records.map((item) => item.id),
    );
    expect(useAppStore.getState().endedMatches).toHaveLength(35);
    expect(useAppStore.getState().endedMatchesHasMore).toBe(false);
    // Every follow-up request carried the oldest loaded id as its cursor.
    expect(
      fetchMock.mock.calls
        .map(([input]) => String(input))
        .filter((url) => url.startsWith('/api/matches/recent')),
    ).toEqual([
      '/api/matches/recent?limit=10&before=m-11',
      '/api/matches/recent?limit=10&before=m-26',
      '/api/matches/recent?limit=10&before=m-16',
      '/api/matches/recent?limit=10&before=m-6',
    ]);
  });

  it('keeps the loaded shelf and reports the error when paging fails', async () => {
    installBrowser();
    FakeWebSocket.instances.length = 0;
    const pushed = Array.from({ length: 10 }, (_, index) =>
      endedMatch(`m-${10 - index}`, (10 - index) * 1_000),
    );
    installFetch({
      recent: () =>
        jsonResponse({ code: 'INVALID_PAGINATION', message: 'limit 必须是 1 到 50 之间的整数' }, 400),
    });
    const { useAppStore } = await import('./store.js');
    await useAppStore.getState().init();
    const socket = FakeWebSocket.instances[0]!;
    socket.onopen?.(new Event('open'));
    socket.deliver({
      type: 'roomList',
      rooms: [],
      endedMatches: pushed,
      endedMatchesTotal: 12,
      endedMatchesHasMore: true,
    });

    await useAppStore.getState().loadMoreEndedMatches();
    expect(useAppStore.getState().endedMatches).toHaveLength(10);
    expect(useAppStore.getState().endedMatchesHasMore).toBe(true);
    expect(useAppStore.getState().endedMatchesLoading).toBe(false);
    expect(useAppStore.getState().endedMatchesError).toContain('limit');
  });
});
