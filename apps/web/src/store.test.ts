import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { GameEvent } from '@generals/game-core';
import type { ServerToClientMessage } from '@generals/protocol';

class FakeWebSocket {
  static readonly OPEN = 1;
  static instances: FakeWebSocket[] = [];

  readyState = FakeWebSocket.OPEN;
  onopen: ((event: Event) => void) | null = null;
  onmessage: ((event: MessageEvent) => void) | null = null;
  onclose: ((event: CloseEvent) => void) | null = null;
  onerror: ((event: Event) => void) | null = null;
  readonly sent: string[] = [];

  constructor(readonly url: string) {
    FakeWebSocket.instances.push(this);
  }

  send(data: string): void {
    this.sent.push(data);
  }

  close(): void {
    this.readyState = 3;
  }

  deliver(message: ServerToClientMessage): void {
    this.onmessage?.({ data: JSON.stringify(message) } as MessageEvent);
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

function installBrowser(): void {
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

async function bootEconomyStore(tickMs = 500) {
  installBrowser();
  FakeWebSocket.instances.length = 0;
  const [{ useAppStore }, effectBus] = await Promise.all([
    import('./store.js'),
    import('./game/effectBus.js'),
  ]);
  useAppStore.getState().init();
  const socket = FakeWebSocket.instances[0];
  if (!socket) throw new Error('Fake WebSocket did not connect');
  socket.onopen?.(new Event('open'));
  socket.deliver({ type: 'joined', roomId: 'ROOM', playerId: 1, token: 'token' });
  socket.deliver({
    type: 'roomState',
    room: {
      id: 'ROOM',
      name: 'Economy Room',
      phase: 'playing',
      hostId: 1,
      maxPlayers: 2,
      tickMs,
      baseTickMs: 500,
      settings: { speed: 1, width: 4, height: 2, mountainRatio: 0, cityRatio: 0 },
      mapId: null,
      mapName: null,
      players: [
        {
          id: 1,
          nickname: 'Alpha',
          color: '#fff',
          connected: true,
          voted: true,
          isHost: true,
          eliminated: false,
          spectating: false,
        },
        {
          id: 2,
          nickname: 'Beta',
          color: '#000',
          connected: true,
          voted: true,
          isHost: false,
          eliminated: false,
          spectating: false,
        },
      ],
      votes: { voted: 2, total: 2 },
      canStart: false,
    },
  });
  socket.deliver({
    type: 'gameStarted',
    roomId: 'ROOM',
    tick: 0,
    width: 4,
    height: 2,
    preset: false,
    players: [
      { id: 1, nickname: 'Alpha', color: '#fff' },
      { id: 2, nickname: 'Beta', color: '#000' },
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
  return { useAppStore, effectBus, socket };
}

async function bootStore() {
  installBrowser();
  FakeWebSocket.instances.length = 0;
  const [{ useAppStore }, effectBus] = await Promise.all([
    import('./store.js'),
    import('./game/effectBus.js'),
  ]);
  useAppStore.getState().init();
  const socket = FakeWebSocket.instances[0];
  if (!socket) throw new Error('Fake WebSocket did not connect');
  socket.onopen?.(new Event('open'));
  socket.deliver({ type: 'joined', roomId: 'ROOM', playerId: 1, token: 'token' });
  socket.deliver({
    type: 'gameStarted',
    roomId: 'ROOM',
    tick: 0,
    width: 4,
    height: 4,
    preset: false,
    players: [{ id: 1, nickname: 'Alpha', color: '#fff' }],
    standings: [],
  });
  socket.deliver({ type: 'snapshot', tick: 0, view: EMPTY_VIEW, standings: [] });
  return { useAppStore, effectBus, socket };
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
