import { describe, expect, it } from 'vitest';
import {
  DEFAULT_GAME_CONFIG,
  TileType,
  activePlayerIds,
  advanceTick,
  applyDiffs,
  applyMove,
  computeView,
  countPlayerTiles,
  createGame,
  createFullView,
  createRng,
  createViews,
  diffViews,
  eliminatePlayer,
  evaluateWinner,
  getBasePosition,
  isImpassableTerrain,
  MapTooSmallError,
  resolveMoves,
  stateHash,
  tileIndex,
  type GameConfig,
  type GameEvent,
  type GamePlayer,
  type GameState,
  type MapBlueprint,
  type MoveCommand,
  type ViewState,
} from './index.js';

const players = [
  { id: 1, nickname: 'Alpha', color: '#1cc8e8' },
  { id: 2, nickname: 'Beta', color: '#6c4cff' },
];

const allPlayers: GamePlayer[] = [
  { id: 1, nickname: 'Alpha', color: '#1cc8e8' },
  { id: 2, nickname: 'Beta', color: '#6c4cff' },
  { id: 3, nickname: 'Gamma', color: '#38d39f' },
  { id: 4, nickname: 'Delta', color: '#ffb020' },
];

function makeBoard(
  playerIds: number[],
  width = 7,
  height = 7,
  config: Partial<GameConfig> = {},
): GameState {
  const state = createGame(
    {
      ...DEFAULT_GAME_CONFIG,
      width,
      height,
      mountainRatio: 0,
      cityRatio: 0,
      startingArmy: 1,
      baseIncome: 1,
      cityIncome: 1,
      globalIncomeEveryTicks: 1000,
      ...config,
    },
    playerIds.map((id) => ({ ...allPlayers.find((player) => player.id === id)! })),
    1,
  );
  // Always start tests from an explicit, deterministic board.
  state.terrain.fill(TileType.Empty);
  state.owner.fill(0);
  state.army.fill(0);
  return state;
}

function put(
  state: GameState,
  x: number,
  y: number,
  terrain: number,
  owner: number,
  army: number,
): void {
  const idx = tileIndex(x, y, state.width);
  state.terrain[idx] = terrain;
  state.owner[idx] = owner;
  state.army[idx] = army;
}

function cell(state: GameState, x: number, y: number) {
  const idx = tileIndex(x, y, state.width);
  return { terrain: state.terrain[idx], owner: state.owner[idx], army: state.army[idx] };
}

function viewCell(view: ViewState, x: number, y: number) {
  const idx = tileIndex(x, y, view.width);
  return {
    terrain: view.terrain[idx],
    owner: view.owner[idx],
    army: view.army[idx],
    visible: view.visible[idx],
  };
}

function move(
  playerId: number,
  fromX: number,
  fromY: number,
  toX: number,
  toY: number,
  split?: boolean,
): MoveCommand {
  return {
    playerId,
    from: { x: fromX, y: fromY },
    to: { x: toX, y: toY },
    ...(split ? { split: true } : {}),
  };
}

function eliminatedPlayers(events: GameEvent[]): number[] {
  return events.flatMap((event) => (event.type === 'playerEliminated' ? [event.playerId] : []));
}

function baseCaptors(events: GameEvent[]): number[] {
  return events.flatMap((event) => (event.type === 'baseCaptured' ? [event.playerId] : []));
}

describe('game-core', () => {
  it('defaults to a 500 ms base tick (the 1× room speed)', () => {
    expect(DEFAULT_GAME_CONFIG.tickMs).toBe(500);
    const state = createGame(DEFAULT_GAME_CONFIG, players, 42);
    expect(state.config.tickMs).toBe(500);
  });

  it('defaults the maximum room capacity to 16 players', () => {
    expect(DEFAULT_GAME_CONFIG.maxPlayers).toBe(16);
  });

  it('generates the same map for the same seed', () => {
    const a = createGame(DEFAULT_GAME_CONFIG, players, 42);
    const b = createGame(DEFAULT_GAME_CONFIG, players, 42);
    expect(Array.from(a.terrain)).toEqual(Array.from(b.terrain));
    expect(Array.from(a.owner)).toEqual(Array.from(b.owner));
    expect(Array.from(a.army)).toEqual(Array.from(b.army));
    expect(stateHash(a)).toBe(stateHash(b));
  });

  it('places one base per player', () => {
    const state = createGame(DEFAULT_GAME_CONFIG, players, 7);
    const base1 = getBasePosition(state, 1);
    const base2 = getBasePosition(state, 2);
    expect(base1).not.toBeNull();
    expect(base2).not.toBeNull();
    expect(base1).not.toEqual(base2);
  });

  it('moves troops between adjacent owned tiles', () => {
    const state = createGame({ ...DEFAULT_GAME_CONFIG, width: 5, height: 5, mountainRatio: 0, cityRatio: 0 }, players, 1);
    const base = getBasePosition(state, 1)!;
    const target = { x: base.x + 1 < 5 ? base.x + 1 : base.x - 1, y: base.y };
    const fromIdx = tileIndex(base.x, base.y, 5);
    const toIdx = tileIndex(target.x, target.y, 5);
    state.terrain[toIdx] = TileType.Empty;
    state.owner[toIdx] = 1;
    state.army[toIdx] = 1;
    state.army[fromIdx] = 5;

    const result = applyMove(state, 1, base, target);
    expect(result.ok).toBe(true);
    expect(state.army[fromIdx]).toBe(1);
    expect(state.army[toIdx]).toBe(5);
  });

  it('moves floor(sourceArmy / 2) with split and keeps the rest on the source tile', () => {
    const state = makeBoard([1, 2], 6, 6);
    const from = { x: 1, y: 1 };
    const to = { x: 2, y: 1 };
    const fromIdx = tileIndex(from.x, from.y, 6);
    const toIdx = tileIndex(to.x, to.y, 6);
    put(state, 0, 0, TileType.Base, 1, 1);
    put(state, 5, 5, TileType.Base, 2, 1);
    put(state, from.x, from.y, TileType.Empty, 1, 9);
    put(state, to.x, to.y, TileType.Empty, 1, 1);

    const odd = applyMove(state, 1, from, to, true);
    expect(odd.ok).toBe(true);
    expect(state.army[fromIdx]).toBe(5);
    expect(state.army[toIdx]).toBe(5);
    expect(odd.events[0]).toMatchObject({
      type: 'moveResolved',
      result: 'moved',
      troopsMoved: 4,
      targetArmy: 5,
    });

    state.army[fromIdx] = 8;
    state.army[toIdx] = 0;
    const even = applyMove(state, 1, from, to, true);
    expect(even.ok).toBe(true);
    expect(state.army[fromIdx]).toBe(4);
    expect(state.army[toIdx]).toBe(4);
    expect(even.events[0]).toMatchObject({ troopsMoved: 4, targetArmy: 4 });
  });

  it('rejects split when floor(sourceArmy / 2) is not positive', () => {
    const state = makeBoard([1, 2], 6, 6);
    const from = { x: 1, y: 1 };
    const to = { x: 2, y: 1 };
    const fromIdx = tileIndex(from.x, from.y, 6);
    put(state, 0, 0, TileType.Base, 1, 1);
    put(state, 5, 5, TileType.Base, 2, 1);
    put(state, from.x, from.y, TileType.Empty, 1, 1);

    expect(applyMove(state, 1, from, to, true)).toEqual({ ok: false, events: [] });
    expect(state.army[fromIdx]).toBe(1);
    expect(state.owner[tileIndex(to.x, to.y, 6)]).toBe(0);

    state.army[fromIdx] = 0;
    expect(applyMove(state, 1, from, to, true)).toEqual({ ok: false, events: [] });
    expect(resolveMoves(state, [move(1, from.x, from.y, to.x, to.y, true)])).toEqual([]);
  });

  it('resolves split commands together with ordinary moves', () => {
    const state = makeBoard([1, 2], 6, 6);
    put(state, 0, 0, TileType.Base, 1, 5);
    put(state, 5, 5, TileType.Base, 2, 5);
    put(state, 1, 2, TileType.Base, 1, 7);
    put(state, 2, 2, TileType.Empty, 2, 2);

    const events = resolveMoves(state, [move(1, 1, 2, 2, 2, true)]);
    expect(cell(state, 1, 2)).toEqual({ terrain: TileType.Base, owner: 1, army: 4 });
    expect(cell(state, 2, 2)).toEqual({ terrain: TileType.Empty, owner: 1, army: 1 });
    expect(events[0]).toMatchObject({
      type: 'moveResolved',
      result: 'captured',
      troopsMoved: 3,
      targetArmy: 1,
    });
  });

  it('rejects moving when only one army would leave zero troops to capture', () => {
    const state = createGame({ ...DEFAULT_GAME_CONFIG, width: 5, height: 5, mountainRatio: 0, cityRatio: 0 }, players, 5);
    state.terrain.fill(TileType.Empty);
    state.owner.fill(0);
    state.army.fill(0);

    const from = { x: 1, y: 1 };
    const to = { x: 2, y: 1 };
    state.terrain[tileIndex(from.x, from.y, 5)] = TileType.Base;
    state.owner[tileIndex(from.x, from.y, 5)] = 1;
    state.army[tileIndex(from.x, from.y, 5)] = 1;

    const result = applyMove(state, 1, from, to);
    expect(result.ok).toBe(false);
    expect(result.events).toEqual([]);
    expect(state.army[tileIndex(from.x, from.y, 5)]).toBe(1);
    expect(state.owner[tileIndex(to.x, to.y, 5)]).toBe(0);
  });

  it('eliminates a disconnected player and awards the remaining player', () => {
    const state = createGame({ ...DEFAULT_GAME_CONFIG, width: 5, height: 5, mountainRatio: 0, cityRatio: 0 }, players, 6);
    state.terrain.fill(TileType.Empty);
    state.owner.fill(0);
    state.army.fill(0);

    state.terrain[tileIndex(1, 1, 5)] = TileType.Base;
    state.owner[tileIndex(1, 1, 5)] = 1;
    state.army[tileIndex(1, 1, 5)] = 5;
    state.terrain[tileIndex(3, 3, 5)] = TileType.Base;
    state.owner[tileIndex(3, 3, 5)] = 2;
    state.army[tileIndex(3, 3, 5)] = 4;

    const events = eliminatePlayer(state, 2);
    expect(state.owner[tileIndex(3, 3, 5)]).toBe(0);
    expect(state.army[tileIndex(3, 3, 5)]).toBe(0);
    expect(state.ended).toBe(true);
    expect(state.winnerId).toBe(1);
    expect(events.some((event) => event.type === 'playerEliminated' && event.playerId === 2)).toBe(true);
    expect(events.some((event) => event.type === 'gameEnded' && event.winnerId === 1)).toBe(true);
  });

  it('keeps a three-player game running after one player is eliminated', () => {
    const threePlayers = [
      ...players,
      { id: 3, nickname: 'Gamma', color: '#38d39f' },
    ];
    const state = createGame({ ...DEFAULT_GAME_CONFIG, width: 5, height: 5, mountainRatio: 0, cityRatio: 0 }, threePlayers, 8);
    state.terrain.fill(TileType.Empty);
    state.owner.fill(0);
    state.army.fill(0);

    for (const [playerId, x] of [[1, 0], [2, 2], [3, 4]] as const) {
      state.owner[tileIndex(x, 2, 5)] = playerId;
      state.army[tileIndex(x, 2, 5)] = 2;
    }

    const events = eliminatePlayer(state, 2);
    expect(state.ended).toBe(false);
    expect(events).toHaveLength(1);
    expect(events[0]?.type).toBe('playerEliminated');
  });

  it('captures an enemy base and ends the game when the opponent has no tiles left', () => {
    const state = createGame({ ...DEFAULT_GAME_CONFIG, width: 5, height: 5, mountainRatio: 0, cityRatio: 0 }, players, 2);
    state.terrain.fill(TileType.Empty);
    state.owner.fill(0);
    state.army.fill(0);

    state.terrain[tileIndex(1, 1, 5)] = TileType.Base;
    state.owner[tileIndex(1, 1, 5)] = 1;
    state.army[tileIndex(1, 1, 5)] = 10;

    state.terrain[tileIndex(2, 1, 5)] = TileType.Base;
    state.owner[tileIndex(2, 1, 5)] = 2;
    state.army[tileIndex(2, 1, 5)] = 1;

    const result = applyMove(state, 1, { x: 1, y: 1 }, { x: 2, y: 1 });
    expect(result.ok).toBe(true);
    expect(state.owner[tileIndex(2, 1, 5)]).toBe(1);
    expect(state.ended).toBe(true);
    expect(state.winnerId).toBe(1);
    expect(result.events.some((event) => event.type === 'baseCaptured')).toBe(true);
    expect(result.events.some((event) => event.type === 'gameEnded')).toBe(true);
  });

  it('leaves unseen enemy bases unknown instead of disguising them as mountains', () => {
    const state = createGame({ ...DEFAULT_GAME_CONFIG, width: 10, height: 10, mountainRatio: 0, cityRatio: 0 }, players, 3);
    state.terrain.fill(TileType.Empty);
    state.owner.fill(0);
    state.army.fill(0);
    state.terrain[tileIndex(1, 1, 10)] = TileType.Base;
    state.owner[tileIndex(1, 1, 10)] = 1;
    state.army[tileIndex(1, 1, 10)] = 1;
    state.terrain[tileIndex(8, 8, 10)] = TileType.Base;
    state.owner[tileIndex(8, 8, 10)] = 2;
    state.army[tileIndex(8, 8, 10)] = 1;
    state.terrain[tileIndex(9, 9, 10)] = TileType.Mountain;

    const view = computeView(state, 1);
    expect(view.terrain[tileIndex(1, 1, 10)]).toBe(TileType.Base);
    expect(view.visible[tileIndex(1, 1, 10)]).toBe(1);
    expect(view.terrain[tileIndex(8, 8, 10)]).toBe(TileType.Unknown);
    expect(view.owner[tileIndex(8, 8, 10)]).toBe(0);
    expect(view.army[tileIndex(8, 8, 10)]).toBe(0);
    expect(view.visible[tileIndex(8, 8, 10)]).toBe(0);
    expect(view.terrain[tileIndex(9, 9, 10)]).toBe(TileType.Unknown);
    expect(view.visible[tileIndex(9, 9, 10)]).toBe(0);
  });

  it('is deterministic for tick + move sequences', () => {
    const run = () => {
      const state = createGame(DEFAULT_GAME_CONFIG, players, 99);
      const rng = createRng(5);
      for (let i = 0; i < 10; i += 1) {
        advanceTick(state);
        const base = getBasePosition(state, 1)!;
        const target = { x: base.x + (rng() > 0.5 ? 1 : -1), y: base.y };
        resolveMoves(state, [{ playerId: 1, from: base, to: target }]);
      }
      return stateHash(state);
    };
    expect(run()).toBe(run());
  });

  it('produces diffs only for changed tiles', () => {
    const state = createGame({ ...DEFAULT_GAME_CONFIG, width: 5, height: 5, mountainRatio: 0, cityRatio: 0 }, players, 4);
    const before = computeView(state, 1);
    const base = getBasePosition(state, 1)!;
    state.army[tileIndex(base.x, base.y, 5)] = 9;
    const after = computeView(state, 1);
    const diffs = diffViews(before, after);
    expect(diffs).toHaveLength(1);
    expect(diffs[0]).toMatchObject({ x: base.x, y: base.y, army: 9 });
  });

  it('includes visibility changes in diffs and applies them to a client view', () => {
    const state = createGame(
      { ...DEFAULT_GAME_CONFIG, width: 5, height: 5, mountainRatio: 0, cityRatio: 0 },
      players,
      12,
    );
    state.terrain.fill(TileType.Empty);
    state.owner.fill(0);
    state.army.fill(0);
    state.terrain[tileIndex(0, 0, 5)] = TileType.Base;
    state.owner[tileIndex(0, 0, 5)] = 1;
    state.army[tileIndex(0, 0, 5)] = 2;
    state.terrain[tileIndex(4, 4, 5)] = TileType.Base;
    state.owner[tileIndex(4, 4, 5)] = 2;
    state.army[tileIndex(4, 4, 5)] = 2;
    state.terrain[tileIndex(2, 1, 5)] = TileType.Mountain;

    const before = computeView(state, 1);
    const clientView = {
      ...before,
      terrain: Uint8Array.from(before.terrain),
      owner: Uint32Array.from(before.owner),
      army: Int32Array.from(before.army),
      visible: Uint8Array.from(before.visible),
    };
    applyMove(state, 1, { x: 0, y: 0 }, { x: 1, y: 0 });
    const after = computeView(state, 1);
    const diffs = diffViews(before, after);
    applyDiffs(clientView, diffs);

    const newlyVisibleEmpty = tileIndex(2, 0, 5);
    const newlyVisibleMountain = tileIndex(2, 1, 5);
    expect(clientView.visible[newlyVisibleEmpty]).toBe(1);
    expect(clientView.terrain[newlyVisibleEmpty]).toBe(TileType.Empty);
    expect(clientView.visible[newlyVisibleMountain]).toBe(1);
    expect(diffs.some((diff) => diff.x === 2 && diff.y === 1 && diff.visible === 1)).toBe(true);
  });

  it('resolves simultaneous moves independently of command order', () => {
    const makeState = () => {
      const state = createGame(
        { ...DEFAULT_GAME_CONFIG, width: 5, height: 5, mountainRatio: 0, cityRatio: 0 },
        [
          ...players,
          { id: 3, nickname: 'Gamma', color: '#38d39f' },
        ],
        13,
      );
      state.terrain.fill(TileType.Empty);
      state.owner.fill(0);
      state.army.fill(0);
      state.owner[tileIndex(0, 0, 5)] = 1;
      state.army[tileIndex(0, 0, 5)] = 2;
      state.owner[tileIndex(1, 0, 5)] = 2;
      state.army[tileIndex(1, 0, 5)] = 2;
      state.owner[tileIndex(2, 0, 5)] = 3;
      state.army[tileIndex(2, 0, 5)] = 1;
      return state;
    };
    const p1Move = { playerId: 1, from: { x: 0, y: 0 }, to: { x: 1, y: 0 } };
    const p2Move = { playerId: 2, from: { x: 1, y: 0 }, to: { x: 2, y: 0 } };
    const owners = (state: ReturnType<typeof makeState>) =>
      Array.from({ length: 3 }, (_, x) => state.owner[tileIndex(x, 0, 5)]);

    const first = makeState();
    const firstEvents = resolveMoves(first, [p1Move, p2Move]);
    const second = makeState();
    const secondEvents = resolveMoves(second, [p2Move, p1Move]);

    expect(owners(first)).toEqual([1, 1, 2]);
    expect(owners(second)).toEqual(owners(first));
    expect(firstEvents.some((event) => event.type === 'playerEliminated' && event.playerId === 3)).toBe(true);
    expect(secondEvents.some((event) => event.type === 'playerEliminated' && event.playerId === 3)).toBe(true);
  });

  it('resolves hostile head-on moves as a collision and lets the larger moving force capture', () => {
    const state = makeBoard([1, 2], 7, 7);
    put(state, 0, 0, TileType.City, 1, 10);
    put(state, 1, 0, TileType.City, 2, 5);
    put(state, 5, 5, TileType.City, 1, 2);
    put(state, 6, 6, TileType.City, 2, 2);

    const events = resolveMoves(state, [move(1, 0, 0, 1, 0), move(2, 1, 0, 0, 0)]);

    // A moves 9, B moves 4. A survives the clash with 5, defeats B's 1
    // defender at home, and takes B's tile with 4 while retaining 1 at home.
    expect(cell(state, 0, 0)).toEqual({ terrain: TileType.City, owner: 1, army: 1 });
    expect(cell(state, 1, 0)).toEqual({ terrain: TileType.City, owner: 1, army: 4 });
    expect(cell(state, 5, 5)).toEqual({ terrain: TileType.City, owner: 1, army: 2 });
    expect(cell(state, 6, 6)).toEqual({ terrain: TileType.City, owner: 2, army: 2 });
    const resolved = events.filter(
      (event): event is Extract<GameEvent, { type: 'moveResolved' }> => event.type === 'moveResolved',
    );
    expect(resolved).toMatchObject([
      { playerId: 1, result: 'captured', troopsMoved: 9, targetArmy: 4 },
      { playerId: 2, result: 'repelled', troopsMoved: 4, targetArmy: 1 },
    ]);
    expect(events.filter((event) => event.type === 'tileCaptured')).toHaveLength(1);
  });

  it('cancels both moves when hostile head-on forces tie', () => {
    const state = makeBoard([1, 2], 7, 7);
    put(state, 0, 0, TileType.City, 1, 6);
    put(state, 1, 0, TileType.City, 2, 6);
    put(state, 5, 5, TileType.City, 1, 2);
    put(state, 6, 6, TileType.City, 2, 2);

    const events = resolveMoves(state, [move(1, 0, 0, 1, 0), move(2, 1, 0, 0, 0)]);

    // Both committed 5 troops; the clash wipes both moving forces and each
    // side keeps its home tile with the 1 troop left behind.
    expect(cell(state, 0, 0)).toEqual({ terrain: TileType.City, owner: 1, army: 1 });
    expect(cell(state, 1, 0)).toEqual({ terrain: TileType.City, owner: 2, army: 1 });
    expect(cell(state, 5, 5)).toEqual({ terrain: TileType.City, owner: 1, army: 2 });
    expect(cell(state, 6, 6)).toEqual({ terrain: TileType.City, owner: 2, army: 2 });
    const resolved = events.filter(
      (event): event is Extract<GameEvent, { type: 'moveResolved' }> => event.type === 'moveResolved',
    );
    expect(resolved).toMatchObject([
      { playerId: 1, result: 'repelled', troopsMoved: 5, targetArmy: 1 },
      { playerId: 2, result: 'repelled', troopsMoved: 5, targetArmy: 1 },
    ]);
    expect(events.filter((event) => event.type === 'tileCaptured')).toHaveLength(0);
    expect(state.ended).toBe(false);
  });

  it('awards a head-on capital clash to the larger moving force and annexes the loser', () => {
    const state = makeBoard([1, 2], 7, 7);
    put(state, 0, 0, TileType.Base, 1, 10);
    put(state, 1, 0, TileType.Base, 2, 5);
    put(state, 6, 6, TileType.City, 2, 3);

    const events = resolveMoves(state, [move(1, 0, 0, 1, 0), move(2, 1, 0, 0, 0)]);

    // A's 9 moving troops beat B's 4, take B's capital with 4, and inherit
    // B's remaining city. A's own capital keeps the 1 troop left at home.
    expect(cell(state, 0, 0)).toEqual({ terrain: TileType.Base, owner: 1, army: 1 });
    expect(cell(state, 1, 0)).toEqual({ terrain: TileType.City, owner: 1, army: 4 });
    expect(cell(state, 6, 6)).toEqual({ terrain: TileType.City, owner: 1, army: 3 });
    expect(eliminatedPlayers(events)).toEqual([2]);
    expect(baseCaptors(events)).toEqual([1]);
    expect(state.ended).toBe(true);
    expect(state.winnerId).toBe(1);
  });

  it('stores player ids above 255 without truncation', () => {
    const state = createGame(
      { ...DEFAULT_GAME_CONFIG, width: 5, height: 5, mountainRatio: 0, cityRatio: 0 },
      [
        { id: 1, nickname: 'Alpha', color: '#1cc8e8' },
        { id: 256, nickname: 'Overflow', color: '#6c4cff' },
      ],
      14,
    );
    expect(getBasePosition(state, 256)).not.toBeNull();
    expect(Array.from(state.owner)).toContain(256);
  });
});

describe('capital annexation and inheritance', () => {
  it('annexes a defeated player in a two-player game and ends with the captor as winner', () => {
    const state = makeBoard([1, 2], 6, 6);
    put(state, 0, 0, TileType.Base, 1, 10);
    put(state, 1, 0, TileType.Base, 2, 2);
    put(state, 2, 0, TileType.City, 2, 5);
    put(state, 1, 1, TileType.Empty, 2, 3);
    put(state, 0, 1, TileType.City, 1, 2);

    const events = resolveMoves(state, [move(1, 0, 0, 1, 0)]);

    expect(cell(state, 0, 0)).toEqual({ terrain: TileType.Base, owner: 1, army: 1 });
    // The captured capital becomes a city owned by the captor.
    expect(cell(state, 1, 0)).toEqual({ terrain: TileType.City, owner: 1, army: 7 });
    // Every remaining holding and its troops follow the former owner to the captor.
    expect(cell(state, 2, 0)).toEqual({ terrain: TileType.City, owner: 1, army: 5 });
    expect(cell(state, 1, 1)).toEqual({ terrain: TileType.Empty, owner: 1, army: 3 });
    expect(cell(state, 0, 1)).toEqual({ terrain: TileType.City, owner: 1, army: 2 });
    expect(Array.from(state.owner).filter((owner) => owner === 2)).toHaveLength(0);

    expect(events.map((event) => event.type)).toEqual([
      'moveResolved',
      'tileCaptured',
      'baseCaptured',
      'playerEliminated',
      'gameEnded',
    ]);
    expect(eliminatedPlayers(events)).toEqual([2]);
    expect(events.find((event) => event.type === 'gameEnded')).toMatchObject({
      winnerId: 1,
      reason: 'lastPlayerStanding',
    });
    expect(state.ended).toBe(true);
    expect(state.winnerId).toBe(1);

    // Once ended, a tick is frozen: no further capital or city income is paid.
    const armiesAfterCapture = Array.from(state.army);
    const tickBefore = state.tick;
    advanceTick(state);
    expect(state.tick).toBe(tickBefore);
    expect(Array.from(state.army)).toEqual(armiesAfterCapture);
  });

  it('pays city income on a captured capital next tick while the eliminated owner earns nothing', () => {
    const state = makeBoard([1, 2, 3], 6, 6, { baseIncome: 5, cityIncome: 2 });
    put(state, 0, 0, TileType.Base, 1, 10);
    put(state, 1, 0, TileType.Base, 2, 2);
    put(state, 1, 1, TileType.City, 2, 3);
    put(state, 3, 3, TileType.Base, 3, 4);

    const events = resolveMoves(state, [move(1, 0, 0, 1, 0)]);

    expect(eliminatedPlayers(events)).toEqual([2]);
    expect(cell(state, 1, 0)).toEqual({ terrain: TileType.City, owner: 1, army: 7 });
    expect(cell(state, 1, 1)).toEqual({ terrain: TileType.City, owner: 1, army: 3 });
    expect(state.ended).toBe(false);
    expect(state.winnerId).toBeNull();
    expect(state.tick).toBe(0);

    advanceTick(state);

    expect(state.tick).toBe(1);
    // A keeps its own Base; the former enemy capital now pays cityIncome.
    expect(cell(state, 0, 0)).toEqual({ terrain: TileType.Base, owner: 1, army: 6 });
    expect(cell(state, 1, 0)).toEqual({ terrain: TileType.City, owner: 1, army: 9 });
    // B's other city was inherited too and pays cityIncome to A.
    expect(cell(state, 1, 1)).toEqual({ terrain: TileType.City, owner: 1, army: 5 });
    expect(cell(state, 3, 3)).toEqual({ terrain: TileType.Base, owner: 3, army: 9 });
    expect(Array.from(state.owner).filter((owner) => owner === 2)).toHaveLength(0);
  });

  it('inherits a captured capital through a chain of defeated captors, independent of command order', () => {
    const build = () => {
      const state = makeBoard([1, 2, 3], 7, 7);
      put(state, 1, 1, TileType.Base, 1, 12);
      put(state, 2, 1, TileType.Base, 2, 1);
      put(state, 2, 2, TileType.City, 2, 6);
      put(state, 2, 3, TileType.City, 2, 3);
      put(state, 3, 2, TileType.Base, 3, 1);
      put(state, 5, 5, TileType.City, 3, 2);
      return state;
    };
    const commands = [move(1, 1, 1, 2, 1), move(2, 2, 2, 3, 2)];

    const forward = build();
    const forwardEvents = resolveMoves(forward, commands);
    const reversed = build();
    const reversedEvents = resolveMoves(reversed, [...commands].reverse());

    // A captures B's capital, B captures C's capital, then B's conquest
    // passes to A together with all of B's and C's holdings.
    expect(cell(forward, 1, 1)).toEqual({ terrain: TileType.Base, owner: 1, army: 1 });
    expect(cell(forward, 2, 1)).toEqual({ terrain: TileType.City, owner: 1, army: 10 });
    expect(cell(forward, 2, 2)).toEqual({ terrain: TileType.City, owner: 1, army: 1 });
    expect(cell(forward, 2, 3)).toEqual({ terrain: TileType.City, owner: 1, army: 3 });
    expect(cell(forward, 3, 2)).toEqual({ terrain: TileType.City, owner: 1, army: 4 });
    expect(cell(forward, 5, 5)).toEqual({ terrain: TileType.City, owner: 1, army: 2 });

    expect(eliminatedPlayers(forwardEvents)).toEqual([2, 3]);
    expect(forwardEvents.map((event) => event.type)).toEqual([
      'moveResolved',
      'tileCaptured',
      'baseCaptured',
      'moveResolved',
      'tileCaptured',
      'baseCaptured',
      'playerEliminated',
      'playerEliminated',
      'gameEnded',
    ]);
    // Events keep the phase-one facts, including B's capture of C's capital
    // even though B is itself annexed later in the same settlement.
    expect(baseCaptors(forwardEvents)).toEqual([1, 2]);
    expect(forwardEvents.filter((event) => event.type === 'baseCaptured')).toMatchObject([
      { playerId: 1, x: 2, y: 1, army: 10 },
      { playerId: 2, x: 3, y: 2, army: 4 },
    ]);
    // Inheritance itself adds no per-tile capture events.
    expect(forwardEvents.filter((event) => event.type === 'tileCaptured')).toHaveLength(2);
    expect(forwardEvents.find((event) => event.type === 'gameEnded')).toMatchObject({
      winnerId: 1,
      reason: 'lastPlayerStanding',
    });
    expect(forward.ended).toBe(true);
    expect(forward.winnerId).toBe(1);

    expect(reversed.ended).toBe(forward.ended);
    expect(reversed.winnerId).toBe(forward.winnerId);
    expect(stateHash(reversed)).toBe(stateHash(forward));
    expect(Array.from(reversed.terrain)).toEqual(Array.from(forward.terrain));
    expect(Array.from(reversed.owner)).toEqual(Array.from(forward.owner));
    expect(Array.from(reversed.army)).toEqual(Array.from(forward.army));
    expect(reversedEvents).toEqual(forwardEvents);
  });

  it('lets a defeated captor pass both kingdoms to its own captor', () => {
    const state = makeBoard([1, 2, 3], 7, 7);
    put(state, 3, 3, TileType.Base, 1, 10);
    put(state, 2, 3, TileType.Base, 2, 1);
    put(state, 3, 2, TileType.City, 1, 2);
    put(state, 2, 4, TileType.City, 2, 5);
    put(state, 4, 3, TileType.City, 3, 10);
    put(state, 5, 3, TileType.City, 3, 7);
    put(state, 6, 6, TileType.Base, 3, 1);

    const events = resolveMoves(state, [move(3, 4, 3, 3, 3), move(1, 3, 3, 2, 3)]);

    // A captures B's capital, then C captures A's capital: C inherits
    // everything that was finally held by A and B.
    expect(cell(state, 3, 3)).toEqual({ terrain: TileType.City, owner: 3, army: 8 });
    expect(cell(state, 2, 3)).toEqual({ terrain: TileType.City, owner: 3, army: 8 });
    expect(cell(state, 3, 2)).toEqual({ terrain: TileType.City, owner: 3, army: 2 });
    expect(cell(state, 2, 4)).toEqual({ terrain: TileType.City, owner: 3, army: 5 });
    expect(cell(state, 4, 3)).toEqual({ terrain: TileType.City, owner: 3, army: 1 });
    expect(cell(state, 5, 3)).toEqual({ terrain: TileType.City, owner: 3, army: 7 });
    expect(cell(state, 6, 6)).toEqual({ terrain: TileType.Base, owner: 3, army: 1 });
    expect(Array.from(state.owner).filter((owner) => owner === 1 || owner === 2)).toHaveLength(0);

    expect(eliminatedPlayers(events)).toEqual([1, 2]);
    expect(baseCaptors(events)).toEqual([1, 3]);
    expect(state.ended).toBe(true);
    expect(state.winnerId).toBe(3);
    expect(events.find((event) => event.type === 'gameEnded')).toMatchObject({
      winnerId: 3,
      reason: 'lastPlayerStanding',
    });
  });

  it("neutralizes both kingdoms when two rivals capture each other's capital", () => {
    const state = makeBoard([1, 2], 7, 7);
    put(state, 0, 0, TileType.Base, 1, 3);
    put(state, 2, 0, TileType.Base, 2, 3);
    put(state, 1, 0, TileType.City, 1, 7);
    put(state, 0, 1, TileType.City, 2, 5);

    const events = resolveMoves(state, [move(1, 1, 0, 2, 0), move(2, 0, 1, 0, 0)]);

    expect(Array.from(state.owner).every((owner) => owner === 0)).toBe(true);
    expect(Array.from(state.army).every((army) => army === 0)).toBe(true);
    expect(cell(state, 0, 0)).toEqual({ terrain: TileType.City, owner: 0, army: 0 });
    expect(cell(state, 1, 0)).toEqual({ terrain: TileType.City, owner: 0, army: 0 });
    expect(cell(state, 2, 0)).toEqual({ terrain: TileType.City, owner: 0, army: 0 });
    expect(cell(state, 0, 1)).toEqual({ terrain: TileType.City, owner: 0, army: 0 });

    expect(eliminatedPlayers(events)).toEqual([1, 2]);
    expect(events.filter((event) => event.type === 'playerEliminated')).toHaveLength(2);
    expect(baseCaptors(events)).toEqual([1, 2]);
    expect(state.ended).toBe(true);
    expect(state.winnerId).toBeNull();
    expect(events.filter((event) => event.type === 'gameEnded')).toHaveLength(1);
    expect(events.find((event) => event.type === 'gameEnded')).toMatchObject({
      winnerId: null,
      reason: 'noPlayers',
    });
  });

  it('awards a mutual-capture deadlock to a surviving third player', () => {
    const state = makeBoard([1, 2, 4], 7, 7);
    put(state, 0, 0, TileType.Base, 1, 3);
    put(state, 2, 0, TileType.Base, 2, 3);
    put(state, 1, 0, TileType.City, 1, 7);
    put(state, 0, 1, TileType.City, 2, 5);
    put(state, 6, 6, TileType.Base, 4, 2);

    const events = resolveMoves(state, [move(1, 1, 0, 2, 0), move(2, 0, 1, 0, 0)]);

    expect(cell(state, 0, 0)).toEqual({ terrain: TileType.City, owner: 0, army: 0 });
    expect(cell(state, 1, 0)).toEqual({ terrain: TileType.City, owner: 0, army: 0 });
    expect(cell(state, 2, 0)).toEqual({ terrain: TileType.City, owner: 0, army: 0 });
    expect(cell(state, 0, 1)).toEqual({ terrain: TileType.City, owner: 0, army: 0 });
    expect(cell(state, 6, 6)).toEqual({ terrain: TileType.Base, owner: 4, army: 2 });
    expect(Array.from(state.owner).filter((owner) => owner === 4)).toHaveLength(1);

    expect(eliminatedPlayers(events)).toEqual([1, 2]);
    expect(state.ended).toBe(true);
    expect(state.winnerId).toBe(4);
    expect(events.find((event) => event.type === 'gameEnded')).toMatchObject({
      winnerId: 4,
      reason: 'lastPlayerStanding',
    });
  });

  it('neutralizes every kingdom in a three-player capture cycle', () => {
    const state = makeBoard([1, 2, 3], 7, 7);
    put(state, 0, 0, TileType.Base, 1, 1);
    put(state, 1, 0, TileType.City, 1, 6);
    put(state, 2, 0, TileType.Base, 2, 1);
    put(state, 1, 1, TileType.City, 2, 6);
    put(state, 1, 2, TileType.Base, 3, 1);
    put(state, 0, 1, TileType.City, 3, 6);
    put(state, 5, 5, TileType.City, 1, 2);
    put(state, 6, 5, TileType.City, 2, 3);
    put(state, 6, 6, TileType.City, 3, 4);

    // A takes B's capital, B takes C's, and C takes A's: A -> C -> B -> A.
    const events = resolveMoves(state, [
      move(1, 1, 0, 2, 0),
      move(2, 1, 1, 1, 2),
      move(3, 0, 1, 0, 0),
    ]);

    expect(Array.from(state.owner).every((owner) => owner === 0)).toBe(true);
    expect(Array.from(state.army).every((army) => army === 0)).toBe(true);
    for (const [x, y] of [
      [0, 0],
      [2, 0],
      [1, 2],
      [1, 0],
      [1, 1],
      [0, 1],
      [5, 5],
      [6, 5],
      [6, 6],
    ] as const) {
      expect(cell(state, x, y)).toEqual({ terrain: TileType.City, owner: 0, army: 0 });
    }

    expect(eliminatedPlayers(events)).toEqual([1, 2, 3]);
    expect(events.filter((event) => event.type === 'playerEliminated')).toHaveLength(3);
    expect(baseCaptors(events)).toEqual([1, 2, 3]);
    expect(events.filter((event) => event.type === 'tileCaptured')).toHaveLength(3);
    expect(state.ended).toBe(true);
    expect(state.winnerId).toBeNull();
    expect(events.filter((event) => event.type === 'gameEnded')).toHaveLength(1);
    expect(events.find((event) => event.type === 'gameEnded')).toMatchObject({
      winnerId: null,
      reason: 'noPlayers',
    });
  });

  it('lets newly captured territory follow the eliminated owner while a third-party capture sticks', () => {
    const state = makeBoard([1, 2, 3], 7, 7);
    put(state, 1, 0, TileType.Base, 1, 10);
    put(state, 2, 0, TileType.Base, 2, 1);
    put(state, 3, 0, TileType.City, 2, 4);
    put(state, 4, 0, TileType.Empty, 0, 0);
    put(state, 2, 1, TileType.City, 2, 1);
    put(state, 3, 1, TileType.City, 3, 5);
    put(state, 5, 5, TileType.Base, 3, 2);

    const events = resolveMoves(state, [
      move(1, 1, 0, 2, 0),
      move(2, 3, 0, 4, 0),
      move(3, 3, 1, 2, 1),
    ]);

    // A takes B's capital, B takes neutral (4,0) in the same tick, and C
    // legally takes B's city at (2,1).
    expect(cell(state, 1, 0)).toEqual({ terrain: TileType.Base, owner: 1, army: 1 });
    expect(cell(state, 2, 0)).toEqual({ terrain: TileType.City, owner: 1, army: 8 });
    expect(cell(state, 3, 0)).toEqual({ terrain: TileType.City, owner: 1, army: 1 });
    // B's brand-new conquest is inherited by A.
    expect(cell(state, 4, 0)).toEqual({ terrain: TileType.Empty, owner: 1, army: 3 });
    // C's capture is not backtracked by the annexation.
    expect(cell(state, 2, 1)).toEqual({ terrain: TileType.City, owner: 3, army: 3 });
    expect(cell(state, 3, 1)).toEqual({ terrain: TileType.City, owner: 3, army: 1 });
    expect(cell(state, 5, 5)).toEqual({ terrain: TileType.Base, owner: 3, army: 2 });
    expect(Array.from(state.owner).filter((owner) => owner === 2)).toHaveLength(0);

    expect(eliminatedPlayers(events)).toEqual([2]);
    expect(
      events.some(
        (event) => event.type === 'cityCaptured' && event.playerId === 3 && event.x === 2 && event.y === 1,
      ),
    ).toBe(true);
    expect(state.ended).toBe(false);
    expect(state.winnerId).toBeNull();
  });

  it('neutralizes a defended capital and all owner land when multiple attackers tie', () => {
    const state = makeBoard([1, 2, 3], 7, 7);
    put(state, 2, 2, TileType.Base, 2, 4);
    put(state, 1, 2, TileType.City, 1, 4);
    put(state, 3, 2, TileType.City, 3, 4);
    put(state, 2, 3, TileType.City, 2, 5);
    put(state, 0, 0, TileType.Base, 1, 6);
    put(state, 6, 6, TileType.Base, 3, 6);

    // Each attacker brings 3 troops against a 4-army defender: 3 + 3 > 4,
    // but neither attacker beats the defender plus the other attacker.
    const events = resolveMoves(state, [move(1, 1, 2, 2, 2), move(3, 3, 2, 2, 2)]);

    expect(cell(state, 2, 2)).toEqual({ terrain: TileType.City, owner: 0, army: 0 });
    expect(cell(state, 2, 3)).toEqual({ terrain: TileType.City, owner: 0, army: 0 });
    expect(cell(state, 1, 2)).toEqual({ terrain: TileType.City, owner: 1, army: 1 });
    expect(cell(state, 3, 2)).toEqual({ terrain: TileType.City, owner: 3, army: 1 });
    expect(cell(state, 0, 0)).toEqual({ terrain: TileType.Base, owner: 1, army: 6 });
    expect(cell(state, 6, 6)).toEqual({ terrain: TileType.Base, owner: 3, army: 6 });
    expect(Array.from(state.owner).filter((owner) => owner === 2)).toHaveLength(0);

    expect(eliminatedPlayers(events)).toEqual([2]);
    expect(baseCaptors(events)).toEqual([]);
    expect(
      events.flatMap((event) => (event.type === 'moveResolved' ? [event.result] : [])),
    ).toEqual(['repelled', 'repelled']);
    expect(state.ended).toBe(false);
    expect(state.winnerId).toBeNull();
  });

  it('gives a contested capital to the dominant attacker regardless of player ids', () => {
    for (const [strongId, weakId, strongX, weakX] of [
      [1, 3, 1, 3],
      [3, 1, 3, 1],
    ] as const) {
      const state = makeBoard([1, 2, 3], 7, 7);
      put(state, 2, 2, TileType.Base, 2, 4);
      put(state, strongX, 2, TileType.City, strongId, 7);
      put(state, weakX, 2, TileType.City, weakId, 2);
      put(state, 2, 3, TileType.City, 2, 5);
      put(state, 0, 0, TileType.Base, 1, 6);
      put(state, 6, 6, TileType.Base, 3, 6);

      // Strong attacker: 6 troops; weak attacker: 1 troop; defender: 4.
      const events = resolveMoves(state, [
        move(strongId, strongX, 2, 2, 2),
        move(weakId, weakX, 2, 2, 2),
      ]);

      expect(cell(state, 2, 2)).toEqual({
        terrain: TileType.City,
        owner: strongId,
        army: 1,
      });
      expect(cell(state, 2, 3)).toEqual({
        terrain: TileType.City,
        owner: strongId,
        army: 5,
      });
      expect(Array.from(state.owner).filter((owner) => owner === 2)).toHaveLength(0);
      expect(eliminatedPlayers(events)).toEqual([2]);
      expect(state.ended).toBe(false);
      expect(state.winnerId).toBeNull();
    }
  });

  it('captures an unowned base as an ordinary city without eliminating anyone', () => {
    const state = makeBoard([1, 2], 6, 6);
    put(state, 0, 0, TileType.Base, 1, 5);
    put(state, 1, 1, TileType.City, 1, 3);
    put(state, 2, 1, TileType.Base, 0, 0);
    put(state, 5, 5, TileType.Base, 2, 3);

    const events = resolveMoves(state, [move(1, 1, 1, 2, 1)]);

    expect(cell(state, 2, 1)).toEqual({ terrain: TileType.City, owner: 1, army: 2 });
    expect(cell(state, 1, 1)).toEqual({ terrain: TileType.City, owner: 1, army: 1 });
    expect(cell(state, 0, 0)).toEqual({ terrain: TileType.Base, owner: 1, army: 5 });
    expect(cell(state, 5, 5)).toEqual({ terrain: TileType.Base, owner: 2, army: 3 });
    expect(eliminatedPlayers(events)).toEqual([]);
    expect(events.some((event) => event.type === 'gameEnded')).toBe(false);
    expect(state.ended).toBe(false);
    expect(state.winnerId).toBeNull();
    expect(Array.from(state.owner).filter((owner) => owner === 1)).toHaveLength(3);
  });

  it('does not annex or eliminate when the defender holds the capital', () => {
    const state = makeBoard([1, 2], 6, 6);
    put(state, 0, 0, TileType.Base, 1, 5);
    put(state, 1, 0, TileType.City, 1, 4);
    put(state, 2, 0, TileType.Base, 2, 5);
    put(state, 2, 1, TileType.City, 2, 2);

    const events = resolveMoves(state, [move(1, 1, 0, 2, 0)]);

    expect(cell(state, 1, 0)).toEqual({ terrain: TileType.City, owner: 1, army: 1 });
    expect(cell(state, 2, 0)).toEqual({ terrain: TileType.Base, owner: 2, army: 2 });
    expect(cell(state, 2, 1)).toEqual({ terrain: TileType.City, owner: 2, army: 2 });
    expect(cell(state, 0, 0)).toEqual({ terrain: TileType.Base, owner: 1, army: 5 });
    expect(events.map((event) => event.type)).toEqual(['moveResolved']);
    expect(events[0]).toMatchObject({
      playerId: 1,
      result: 'repelled',
      troopsMoved: 3,
      targetArmy: 2,
    });
    expect(state.ended).toBe(false);
    expect(state.winnerId).toBeNull();
  });

  it("eliminatePlayer turns the eliminated owner's base into a neutral city", () => {
    const state = makeBoard([1, 2, 3], 6, 6);
    put(state, 0, 0, TileType.Base, 1, 4);
    put(state, 1, 0, TileType.City, 1, 2);
    put(state, 4, 4, TileType.Base, 2, 3);
    put(state, 5, 5, TileType.Base, 3, 2);

    const events = eliminatePlayer(state, 1);

    expect(cell(state, 0, 0)).toEqual({ terrain: TileType.City, owner: 0, army: 0 });
    expect(cell(state, 1, 0)).toEqual({ terrain: TileType.City, owner: 0, army: 0 });
    expect(cell(state, 4, 4)).toEqual({ terrain: TileType.Base, owner: 2, army: 3 });
    expect(cell(state, 5, 5)).toEqual({ terrain: TileType.Base, owner: 3, army: 2 });
    expect(events).toEqual([{ type: 'playerEliminated', tick: 0, playerId: 1 }]);
    expect(state.ended).toBe(false);
    expect(state.winnerId).toBeNull();
    expect(eliminatePlayer(state, 1)).toEqual([]);
  });
});

describe('persistent fog memory', () => {
  it('remembers explored terrain after sight moves away and refreshes it only while visible', () => {
    const state = makeBoard([1, 2], 10, 10);
    put(state, 1, 1, TileType.Base, 1, 3);
    put(state, 5, 5, TileType.Empty, 1, 1);
    put(state, 6, 5, TileType.Mountain, 0, 0);
    put(state, 4, 5, TileType.City, 2, 7);
    put(state, 5, 6, TileType.Base, 2, 3);
    put(state, 8, 8, TileType.Base, 2, 1);
    put(state, 9, 8, TileType.Mountain, 0, 0);

    const memory = new Uint8Array(state.width * state.height);
    const first = computeView(state, 1, memory);

    expect(viewCell(first, 6, 5)).toEqual({
      terrain: TileType.Mountain,
      owner: 0,
      army: 0,
      visible: 1,
    });
    expect(viewCell(first, 4, 5)).toEqual({
      terrain: TileType.City,
      owner: 2,
      army: 7,
      visible: 1,
    });
    expect(viewCell(first, 5, 6)).toEqual({
      terrain: TileType.Base,
      owner: 2,
      army: 3,
      visible: 1,
    });
    expect(viewCell(first, 5, 4)).toEqual({
      terrain: TileType.Empty,
      owner: 0,
      army: 0,
      visible: 1,
    });
    expect(memory[tileIndex(6, 5, 10)]).toBe(TileType.Mountain);
    expect(memory[tileIndex(4, 5, 10)]).toBe(TileType.City);
    expect(memory[tileIndex(5, 6, 10)]).toBe(TileType.Base);
    expect(memory[tileIndex(5, 4, 10)]).toBe(TileType.Empty);
    // Special tiles never observed are simply Unknown, not fake mountains.
    expect(viewCell(first, 8, 8)).toEqual({
      terrain: TileType.Unknown,
      owner: 0,
      army: 0,
      visible: 0,
    });
    expect(viewCell(first, 9, 8)).toEqual({
      terrain: TileType.Unknown,
      owner: 0,
      army: 0,
      visible: 0,
    });

    // Remove the outpost that provided sight over the special tiles.
    state.owner[tileIndex(5, 5, 10)] = 0;
    state.army[tileIndex(5, 5, 10)] = 0;
    const second = computeView(state, 1, memory);

    expect(viewCell(second, 6, 5)).toEqual({
      terrain: TileType.Mountain,
      owner: 0,
      army: 0,
      visible: 0,
    });
    expect(viewCell(second, 4, 5)).toEqual({
      terrain: TileType.City,
      owner: 0,
      army: 0,
      visible: 0,
    });
    expect(viewCell(second, 5, 6)).toEqual({
      terrain: TileType.Base,
      owner: 0,
      army: 0,
      visible: 0,
    });
    expect(viewCell(second, 5, 4)).toEqual({
      terrain: TileType.Empty,
      owner: 0,
      army: 0,
      visible: 0,
    });
    expect(memory[tileIndex(6, 5, 10)]).toBe(TileType.Mountain);
    expect(memory[tileIndex(4, 5, 10)]).toBe(TileType.City);
    expect(memory[tileIndex(5, 6, 10)]).toBe(TileType.Base);

    // Terrain that changes out of sight is not leaked into the view or memory.
    state.terrain[tileIndex(6, 5, 10)] = TileType.Empty;
    const whileHidden = computeView(state, 1, memory);
    expect(viewCell(whileHidden, 6, 5)).toEqual({
      terrain: TileType.Mountain,
      owner: 0,
      army: 0,
      visible: 0,
    });
    expect(memory[tileIndex(6, 5, 10)]).toBe(TileType.Mountain);

    // Restoring sight reveals and remembers the new true terrain.
    state.owner[tileIndex(5, 5, 10)] = 1;
    state.army[tileIndex(5, 5, 10)] = 1;
    const visibleAgain = computeView(state, 1, memory);
    expect(viewCell(visibleAgain, 6, 5)).toEqual({
      terrain: TileType.Empty,
      owner: 0,
      army: 0,
      visible: 1,
    });
    expect(memory[tileIndex(6, 5, 10)]).toBe(TileType.Empty);

    // A brand-new memory array shares nothing with the durable one.
    state.owner[tileIndex(5, 5, 10)] = 0;
    state.army[tileIndex(5, 5, 10)] = 0;
    const fresh = new Uint8Array(state.width * state.height);
    const freshView = computeView(state, 1, fresh);
    expect(fresh).not.toBe(memory);
    expect(viewCell(freshView, 6, 5)).toEqual({
      terrain: TileType.Unknown,
      owner: 0,
      army: 0,
      visible: 0,
    });
    expect(viewCell(freshView, 4, 5)).toEqual({
      terrain: TileType.Unknown,
      owner: 0,
      army: 0,
      visible: 0,
    });
    expect(viewCell(freshView, 5, 6)).toEqual({
      terrain: TileType.Unknown,
      owner: 0,
      army: 0,
      visible: 0,
    });
    expect(fresh[tileIndex(6, 5, 10)]).toBe(TileType.Unknown);
    expect(memory[tileIndex(4, 5, 10)]).toBe(TileType.City);
  });

  it('createViews keeps durable terrain memory per player and per memory map', () => {
    const state = makeBoard([1, 2], 10, 10);
    put(state, 1, 1, TileType.Base, 1, 3);
    put(state, 5, 5, TileType.Empty, 1, 1);
    put(state, 6, 5, TileType.Mountain, 0, 0);
    put(state, 8, 8, TileType.Base, 2, 1);

    const memoryA = new Map<number, Uint8Array>();
    const first = createViews(state, memoryA);
    expect([...memoryA.keys()].sort((a, b) => a - b)).toEqual([1, 2]);
    expect(memoryA.get(1)).not.toBe(memoryA.get(2));
    expect(first.get(1)!.visible[tileIndex(6, 5, 10)]).toBe(1);
    expect(first.get(1)!.terrain[tileIndex(6, 5, 10)]).toBe(TileType.Mountain);
    expect(first.get(2)!.terrain[tileIndex(6, 5, 10)]).toBe(TileType.Unknown);
    expect(memoryA.get(1)![tileIndex(6, 5, 10)]).toBe(TileType.Mountain);
    expect(memoryA.get(2)![tileIndex(6, 5, 10)]).toBe(TileType.Unknown);

    // The same map keeps player 1's memory after the outpost goes away.
    state.owner[tileIndex(5, 5, 10)] = 0;
    state.army[tileIndex(5, 5, 10)] = 0;
    const second = createViews(state, memoryA);
    expect(second.get(1)!.visible[tileIndex(6, 5, 10)]).toBe(0);
    expect(second.get(1)!.terrain[tileIndex(6, 5, 10)]).toBe(TileType.Mountain);
    expect(second.get(2)!.terrain[tileIndex(6, 5, 10)]).toBe(TileType.Unknown);

    // A new memory map starts blank and is not aliased to the first one.
    const memoryB = new Map<number, Uint8Array>();
    const fresh = createViews(state, memoryB);
    expect(memoryB.get(1)).not.toBe(memoryA.get(1));
    expect(fresh.get(1)!.visible[tileIndex(6, 5, 10)]).toBe(0);
    expect(fresh.get(1)!.terrain[tileIndex(6, 5, 10)]).toBe(TileType.Unknown);
    expect(memoryB.get(1)![tileIndex(6, 5, 10)]).toBe(TileType.Unknown);
    // The first map still holds the durable memory.
    expect(createViews(state, memoryA).get(1)!.terrain[tileIndex(6, 5, 10)]).toBe(
      TileType.Mountain,
    );
  });
});

function makeBlueprint(
  width: number,
  height: number,
  tiles: Array<[number, number, number, number?]>,
): MapBlueprint {
  const terrain = new Uint8Array(width * height).fill(TileType.Empty);
  const cityArmies = new Int32Array(width * height);
  for (const [x, y, tile, army] of tiles) {
    const idx = tileIndex(x, y, width);
    terrain[idx] = tile;
    if (army !== undefined) cityArmies[idx] = army;
  }
  return { width, height, terrain, cityArmies };
}

function baseIndices(state: GameState): number[] {
  const result: number[] = [];
  for (let idx = 0; idx < state.terrain.length; idx += 1) {
    if (state.terrain[idx] === TileType.Base) result.push(idx);
  }
  return result;
}

describe('ocean (Generals Web custom terrain)', () => {
  it('is passable: moves may capture it, leave from it, and traverse it as Ocean', () => {
    const state = makeBoard([1, 2], 6, 6);
    put(state, 0, 0, TileType.Base, 1, 10);
    put(state, 1, 0, TileType.Ocean, 0, 0);
    put(state, 2, 0, TileType.Ocean, 0, 0);
    put(state, 5, 5, TileType.Base, 2, 1);

    // An unowned ocean has 0 defenders, so entering it is an ordinary capture
    // that keeps the Ocean terrain and the attacker's remaining force.
    const direct = applyMove(state, 1, { x: 0, y: 0 }, { x: 1, y: 0 });
    expect(direct.ok).toBe(true);
    expect(direct.events[0]).toMatchObject({
      type: 'moveResolved',
      result: 'captured',
      troopsMoved: 9,
      targetArmy: 9,
    });
    expect(direct.events[1]).toMatchObject({
      type: 'tileCaptured',
      terrain: TileType.Ocean,
      fromOwner: 0,
      army: 9,
    });
    expect(cell(state, 1, 0)).toEqual({ terrain: TileType.Ocean, owner: 1, army: 9 });
    expect(cell(state, 0, 0).army).toBe(1);

    // An occupied ocean is a normal move source: it can push its remaining
    // troops onward (leaving 1 behind) without the terrain changing.
    const onward = applyMove(state, 1, { x: 1, y: 0 }, { x: 2, y: 0 });
    expect(onward.ok).toBe(true);
    expect(cell(state, 1, 0)).toEqual({ terrain: TileType.Ocean, owner: 1, army: 1 });
    expect(cell(state, 2, 0)).toEqual({ terrain: TileType.Ocean, owner: 1, army: 8 });

    // Ocean is no longer an impassable terrain; only Mountain blocks movement.
    expect(isImpassableTerrain(TileType.Ocean)).toBe(false);
    expect(isImpassableTerrain(TileType.Neutral)).toBe(false);
    expect(isImpassableTerrain(TileType.Mountain)).toBe(true);
    expect(isImpassableTerrain(TileType.Empty)).toBe(false);
    expect(isImpassableTerrain(TileType.City)).toBe(false);
  });

  it('captures ocean through resolveMoves and lets a later tick move out of it', () => {
    const state = makeBoard([1, 2, 3], 6, 6);
    put(state, 0, 0, TileType.Base, 1, 8);
    put(state, 1, 0, TileType.Ocean, 0, 0);
    put(state, 2, 0, TileType.Empty, 0, 0);
    put(state, 5, 5, TileType.Base, 2, 1);
    put(state, 0, 5, TileType.Base, 3, 1);

    const first = resolveMoves(state, [move(1, 0, 0, 1, 0)]);
    expect(first.some((event) => event.type === 'moveResolved' && event.result === 'captured')).toBe(
      true,
    );
    expect(cell(state, 1, 0)).toEqual({ terrain: TileType.Ocean, owner: 1, army: 7 });

    // The same tick's commands are all validated against the tick-start state,
    // so the next step is ordered in the following tick instead.
    advanceTick(state);
    expect(cell(state, 1, 0)).toEqual({ terrain: TileType.Ocean, owner: 1, army: 6 });
    const second = resolveMoves(state, [move(1, 1, 0, 2, 0)]);
    expect(second.some((event) => event.type === 'moveResolved' && event.result === 'captured')).toBe(
      true,
    );
    expect(cell(state, 1, 0)).toEqual({ terrain: TileType.Ocean, owner: 1, army: 1 });
    expect(cell(state, 2, 0)).toEqual({ terrain: TileType.Empty, owner: 1, army: 5 });
  });

  it('an enemy attack on an occupied ocean uses the ordinary battle formula', () => {
    const state = makeBoard([1, 2], 6, 6);
    put(state, 0, 0, TileType.Ocean, 1, 6);
    put(state, 1, 0, TileType.Empty, 2, 4);
    put(state, 5, 5, TileType.Base, 1, 1);
    put(state, 0, 5, TileType.Base, 2, 1);

    // 3 attackers against 6 defenders: repelled, the sea keeps its owner and 3 troops.
    const repelled = applyMove(state, 2, { x: 1, y: 0 }, { x: 0, y: 0 });
    expect(repelled.ok).toBe(true);
    expect(cell(state, 0, 0)).toEqual({ terrain: TileType.Ocean, owner: 1, army: 3 });

    // A stronger attack takes the sea itself: it stays Ocean and the leftover force moves in.
    put(state, 1, 0, TileType.Empty, 2, 6);
    const captured = applyMove(state, 2, { x: 1, y: 0 }, { x: 0, y: 0 });
    expect(captured.ok).toBe(true);
    expect(cell(state, 0, 0)).toEqual({ terrain: TileType.Ocean, owner: 2, army: 2 });
  });

  it('decays an occupied ocean by 1 each advanceTick and reverts it to unowned Ocean at zero', () => {
    const state = makeBoard([1, 2], 6, 6);
    put(state, 0, 0, TileType.Base, 1, 10);
    put(state, 1, 0, TileType.Ocean, 1, 2);
    put(state, 2, 0, TileType.Empty, 1, 3);
    put(state, 5, 5, TileType.Base, 2, 1);

    advanceTick(state);
    // The decay is applied at the start of the tick, before any move.
    expect(cell(state, 1, 0)).toEqual({ terrain: TileType.Ocean, owner: 1, army: 1 });

    advanceTick(state);
    expect(cell(state, 1, 0)).toEqual({ terrain: TileType.Ocean, owner: 0, army: 0 });

    // The reverted tile stays unowned Ocean: it can still be captured, and
    // while unowned it no longer decays.
    put(state, 0, 0, TileType.Empty, 1, 5);
    advanceTick(state);
    expect(cell(state, 1, 0)).toEqual({ terrain: TileType.Ocean, owner: 0, army: 0 });
  });

  it('never pays terrain, city or global income on an occupied ocean', () => {
    const state = makeBoard([1, 2], 6, 6, {
      baseIncome: 5,
      cityIncome: 4,
      globalIncomeEveryTicks: 1,
    });
    put(state, 0, 0, TileType.Base, 1, 10);
    put(state, 1, 0, TileType.Ocean, 1, 7);
    put(state, 2, 0, TileType.Empty, 1, 3);
    put(state, 5, 5, TileType.Base, 2, 5);

    advanceTick(state);
    // Base: +5 base income +1 global; plain owned tile: +1 global; the occupied
    // Ocean only loses its 1 troop and never receives base/city/global income.
    expect(cell(state, 0, 0).army).toBe(16);
    expect(cell(state, 2, 0).army).toBe(4);
    expect(cell(state, 5, 5).army).toBe(11);
    expect(cell(state, 1, 0)).toEqual({ terrain: TileType.Ocean, owner: 1, army: 6 });
  });

  it('keeps Ocean terrain when a multi-attacker tie leaves owner 0 / army 0', () => {
    const state = makeBoard([1, 2, 3], 6, 6);
    put(state, 5, 5, TileType.Base, 1, 1);
    put(state, 1, 0, TileType.Ocean, 1, 6);
    put(state, 0, 0, TileType.Base, 2, 5);
    put(state, 2, 0, TileType.Base, 3, 5);
    put(state, 0, 5, TileType.Base, 2, 1);
    put(state, 2, 5, TileType.Base, 3, 1);

    // Both attackers send 4: neither can beat the 6 defenders plus the rival.
    const events = resolveMoves(state, [move(2, 0, 0, 1, 0), move(3, 2, 0, 1, 0)]);
    expect(cell(state, 1, 0)).toEqual({ terrain: TileType.Ocean, owner: 0, army: 0 });
    expect(events.filter((event) => event.type === 'tileCaptured')).toEqual([]);

    // An ownerless Ocean neither decays nor disappears: an occupied Ocean
    // that reaches zero troops reverts to this same unowned Ocean state.
    advanceTick(state);
    expect(cell(state, 1, 0)).toEqual({ terrain: TileType.Ocean, owner: 0, army: 0 });

    // It can be occupied again afterwards.
    state.army[tileIndex(0, 0, 6)] = 5;
    const recaptured = applyMove(state, 2, { x: 0, y: 0 }, { x: 1, y: 0 });
    expect(recaptured.ok).toBe(true);
    expect(cell(state, 1, 0)).toEqual({ terrain: TileType.Ocean, owner: 2, army: 4 });
  });

  it('eliminates a player whose last territory is an ocean that decays away, and ends the match', () => {
    const state = makeBoard([1, 2], 4, 4);
    put(state, 0, 0, TileType.Ocean, 1, 1);
    put(state, 3, 3, TileType.Base, 2, 5);

    // While it still has troops the ocean counts as temporary territory, so
    // the player is not yet eliminated.
    expect(countPlayerTiles(state, 1)).toBe(1);
    expect(evaluateWinner(state)).toEqual([]);

    const events = advanceTick(state);
    expect(events).toEqual([
      { type: 'playerEliminated', tick: 1, playerId: 1 },
      { type: 'gameEnded', tick: 1, winnerId: 2, reason: 'lastPlayerStanding' },
    ]);
    expect(state.ended).toBe(true);
    expect(state.winnerId).toBe(2);
    expect(cell(state, 0, 0)).toEqual({ terrain: TileType.Ocean, owner: 0, army: 0 });
  });

  it('keeps a three-player match running when an ocean-only player decays away', () => {
    const state = makeBoard([1, 2, 3], 4, 4);
    put(state, 0, 0, TileType.Ocean, 1, 1);
    put(state, 3, 3, TileType.Base, 2, 5);
    put(state, 3, 0, TileType.Base, 3, 5);

    const events = advanceTick(state);
    expect(events).toEqual([{ type: 'playerEliminated', tick: 1, playerId: 1 }]);
    expect(state.ended).toBe(false);
    expect(state.winnerId).toBeNull();
    expect(activePlayerIds(state).sort((a, b) => a - b)).toEqual([2, 3]);
    expect(cell(state, 0, 0)).toEqual({ terrain: TileType.Ocean, owner: 0, army: 0 });

    // Subsequent ticks do not emit the elimination again.
    expect(advanceTick(state)).toEqual([]);
  });

  it('supports optional random oceanRatio while leaving the default map unchanged', () => {
    const withOcean = createGame(
      { ...DEFAULT_GAME_CONFIG, width: 30, height: 30, mountainRatio: 0, cityRatio: 0, oceanRatio: 0.5 },
      players,
      31,
    );
    const oceanCount = Array.from(withOcean.terrain).filter((t) => t === TileType.Ocean).length;
    expect(oceanCount).toBeGreaterThan(100);
    expect(getBasePosition(withOcean, 1)).not.toBeNull();
    expect(getBasePosition(withOcean, 2)).not.toBeNull();
    expect(withOcean.presetIntel).toBeNull();
    // Random maps never generate Neutral garrisons, even with ocean enabled.
    expect(Array.from(withOcean.terrain).includes(TileType.Neutral)).toBe(false);

    const implicit = createGame({ ...DEFAULT_GAME_CONFIG, width: 20, height: 20 }, players, 77);
    const explicit = createGame(
      { ...DEFAULT_GAME_CONFIG, width: 20, height: 20, oceanRatio: 0 },
      players,
      77,
    );
    expect(stateHash(explicit)).toBe(stateHash(implicit));
    expect(Array.from(explicit.terrain).includes(TileType.Ocean)).toBe(false);
  });
});

describe('neutral garrisons (custom terrain)', () => {
  it('can be attacked and captured by applyMove: the tile becomes Empty with the attacker force minus the garrison', () => {
    const state = makeBoard([1, 2], 5, 5);
    put(state, 0, 0, TileType.Base, 1, 10);
    put(state, 1, 0, TileType.Neutral, 0, 4);
    put(state, 4, 4, TileType.Base, 2, 1);

    const outcome = applyMove(state, 1, { x: 0, y: 0 }, { x: 1, y: 0 });
    expect(outcome.ok).toBe(true);
    expect(outcome.events[0]).toMatchObject({
      type: 'moveResolved',
      result: 'captured',
      troopsMoved: 9,
      targetArmy: 5,
    });
    expect(outcome.events.find((event) => event.type === 'tileCaptured')).toMatchObject({
      terrain: TileType.Empty,
      fromOwner: 0,
      army: 5,
    });
    expect(cell(state, 1, 0)).toEqual({ terrain: TileType.Empty, owner: 1, army: 5 });
    // It is plain captured land now, not a city or a throne.
    expect(
      outcome.events.some(
        (event) => event.type === 'cityCaptured' || event.type === 'baseCaptured',
      ),
    ).toBe(false);
    expect(countPlayerTiles(state, 1)).toBe(2);
  });

  it('adds a negative or zero neutral garrison to the attacking force (force - garrison)', () => {
    const negative = makeBoard([1, 2], 5, 5);
    put(negative, 0, 0, TileType.Base, 1, 6);
    put(negative, 1, 0, TileType.Neutral, 0, -4);
    put(negative, 4, 4, TileType.Base, 2, 1);
    const won = applyMove(negative, 1, { x: 0, y: 0 }, { x: 1, y: 0 });
    expect(won.ok).toBe(true);
    expect(cell(negative, 1, 0)).toEqual({ terrain: TileType.Empty, owner: 1, army: 9 });
    expect(won.events.find((event) => event.type === 'tileCaptured')).toMatchObject({
      terrain: TileType.Empty,
      army: 9,
    });

    const zero = makeBoard([1, 2], 5, 5);
    put(zero, 0, 0, TileType.Base, 1, 6);
    put(zero, 1, 0, TileType.Neutral, 0, 0);
    put(zero, 4, 4, TileType.Base, 2, 1);
    const claimed = applyMove(zero, 1, { x: 0, y: 0 }, { x: 1, y: 0 });
    expect(claimed.ok).toBe(true);
    expect(cell(zero, 1, 0)).toEqual({ terrain: TileType.Empty, owner: 1, army: 5 });
  });

  it('leaves Neutral in place when the attack is repelled', () => {
    const state = makeBoard([1, 2], 5, 5);
    put(state, 0, 0, TileType.Base, 1, 6);
    put(state, 1, 0, TileType.Neutral, 0, 8);
    put(state, 4, 4, TileType.Base, 2, 1);
    const outcome = applyMove(state, 1, { x: 0, y: 0 }, { x: 1, y: 0 });
    expect(outcome.ok).toBe(true);
    expect(outcome.events[0]).toMatchObject({
      type: 'moveResolved',
      result: 'repelled',
      targetArmy: 3,
    });
    expect(outcome.events.some((event) => event.type === 'tileCaptured')).toBe(false);
    expect(cell(state, 1, 0)).toEqual({ terrain: TileType.Neutral, owner: 0, army: 3 });
  });

  it('resolves neutral captures, ties, and multi-attacker battles in resolveMoves', () => {
    // Single attacker: 7 troops beat a 4-strong garrison and turn the tile Empty.
    const single = makeBoard([1, 2], 5, 5);
    put(single, 0, 0, TileType.Base, 1, 8);
    put(single, 1, 0, TileType.Neutral, 0, 4);
    put(single, 4, 4, TileType.Base, 2, 1);
    const singleEvents = resolveMoves(single, [move(1, 0, 0, 1, 0)]);
    expect(singleEvents.find((event) => event.type === 'tileCaptured')).toMatchObject({
      terrain: TileType.Empty,
      fromOwner: 0,
      army: 3,
    });
    expect(cell(single, 1, 0)).toEqual({ terrain: TileType.Empty, owner: 1, army: 3 });
    expect(singleEvents.some((event) => event.type === 'cityCaptured')).toBe(false);

    // Two attackers, one dominant: 8 troops beat the 3 defenders and the rival's 2.
    const contested = makeBoard([1, 2, 3], 5, 5);
    put(contested, 1, 0, TileType.Neutral, 0, 3);
    put(contested, 0, 0, TileType.Base, 2, 9);
    put(contested, 2, 0, TileType.Base, 3, 3);
    put(contested, 4, 4, TileType.Base, 1, 1);
    const contestedEvents = resolveMoves(contested, [move(2, 0, 0, 1, 0), move(3, 2, 0, 1, 0)]);
    expect(cell(contested, 1, 0)).toEqual({ terrain: TileType.Empty, owner: 2, army: 3 });
    expect(contestedEvents.filter((event) => event.type === 'tileCaptured')).toMatchObject([
      { playerId: 2, terrain: TileType.Empty, fromOwner: 0, army: 3 },
    ]);

    // Two equal attackers versus a 4-strong garrison: nobody can claim the
    // ground, the defenders are wiped out, and Neutral terrain stays with 0 troops.
    const tied = makeBoard([1, 2, 3], 5, 5);
    put(tied, 1, 0, TileType.Neutral, 0, 4);
    put(tied, 0, 0, TileType.Base, 2, 5);
    put(tied, 2, 0, TileType.Base, 3, 5);
    put(tied, 4, 4, TileType.Base, 1, 1);
    const tieEvents = resolveMoves(tied, [move(2, 0, 0, 1, 0), move(3, 2, 0, 1, 0)]);
    expect(cell(tied, 1, 0)).toEqual({ terrain: TileType.Neutral, owner: 0, army: 0 });
    expect(tieEvents.some((event) => event.type === 'tileCaptured')).toBe(false);

    // A later attack on the empty garrison captures the tile as usual.
    tied.army[tileIndex(0, 0, 5)] = 3;
    const after = applyMove(tied, 2, { x: 0, y: 0 }, { x: 1, y: 0 });
    expect(after.ok).toBe(true);
    expect(cell(tied, 1, 0)).toEqual({ terrain: TileType.Empty, owner: 2, army: 2 });
  });

  it('never pays income or grows, and is not counted as a player territory', () => {
    const state = makeBoard([1, 2], 5, 5, {
      baseIncome: 5,
      cityIncome: 4,
      globalIncomeEveryTicks: 1,
    });
    put(state, 0, 0, TileType.Base, 1, 10);
    put(state, 1, 0, TileType.Neutral, 0, 7);
    put(state, 2, 0, TileType.Neutral, 0, -3);
    put(state, 4, 4, TileType.Base, 2, 5);

    advanceTick(state);
    // Both garrisons are untouched by a global-income tick and never grow.
    expect(cell(state, 1, 0)).toEqual({ terrain: TileType.Neutral, owner: 0, army: 7 });
    expect(cell(state, 2, 0)).toEqual({ terrain: TileType.Neutral, owner: 0, army: -3 });
    expect(cell(state, 0, 0).army).toBe(16);
    expect(cell(state, 4, 4).army).toBe(11);
    expect(countPlayerTiles(state, 1)).toBe(1);
  });

  it('is never used as a throne candidate or a fallback capital', () => {
    const blueprint = makeBlueprint(4, 3, [
      [0, 0, TileType.Base],
      [1, 0, TileType.Neutral, 4],
      [2, 0, TileType.Neutral, 4],
      [3, 0, TileType.Empty],
      [0, 2, TileType.Neutral, 4],
      [1, 2, TileType.Empty],
      [2, 2, TileType.Empty],
      [3, 2, TileType.Empty],
    ]);
    // One Base + ordinary Empty tiles seat two players; Neutral tiles are left
    // alone (and keep their garrisons).
    const state = createGame(DEFAULT_GAME_CONFIG, players, 17, blueprint);
    expect(baseIndices(state)).toHaveLength(2);
    for (const idx of [tileIndex(1, 0, 4), tileIndex(2, 0, 4), tileIndex(0, 2, 4)]) {
      expect(state.terrain[idx]).toBe(TileType.Neutral);
      expect(state.owner[idx]).toBe(0);
      expect(state.army[idx]).toBe(4);
    }
    const extraBase = baseIndices(state).find((idx) => idx !== tileIndex(0, 0, 4))!;
    expect([tileIndex(3, 0, 4), tileIndex(1, 2, 4), tileIndex(2, 2, 4), tileIndex(3, 2, 4)]).toContain(
      extraBase,
    );

    // A board with one Base, one Empty and seven Neutral tiles cannot seat three players.
    const dense = makeBlueprint(3, 3, [
      [0, 0, TileType.Base],
      [1, 0, TileType.Empty],
      [2, 0, TileType.Neutral, 9],
      [0, 1, TileType.Neutral, 9],
      [1, 1, TileType.Neutral, 9],
      [2, 1, TileType.Neutral, 9],
      [0, 2, TileType.Neutral, 9],
      [1, 2, TileType.Neutral, 9],
      [2, 2, TileType.Neutral, 9],
    ]);
    expect(() =>
      createGame(DEFAULT_GAME_CONFIG, allPlayers.slice(0, 3), 1, dense),
    ).toThrowError(MapTooSmallError);
  });

  it('initializes preset Neutral garrisons from cityArmies without the city default and exposes them as intel', () => {
    const blueprint = makeBlueprint(9, 9, [
      [0, 0, TileType.Base],
      [8, 8, TileType.Base],
      [4, 4, TileType.Neutral, 7],
      [4, 5, TileType.Neutral, -3],
      [5, 4, TileType.Neutral],
      [6, 6, TileType.City, -7],
      [6, 7, TileType.City, 0],
      [3, 8, TileType.Ocean],
    ]);
    const state = createGame({ ...DEFAULT_GAME_CONFIG, startingArmy: 3 }, players, 511, blueprint);
    const intel = state.presetIntel!;
    const nPos = tileIndex(4, 4, 9);
    const nNeg = tileIndex(4, 5, 9);
    const nZero = tileIndex(5, 4, 9);
    const cNeg = tileIndex(6, 6, 9);
    const cDefault = tileIndex(6, 7, 9);

    expect(cell(state, 4, 4)).toEqual({ terrain: TileType.Neutral, owner: 0, army: 7 });
    expect(cell(state, 4, 5)).toEqual({ terrain: TileType.Neutral, owner: 0, army: -3 });
    expect(cell(state, 5, 4)).toEqual({ terrain: TileType.Neutral, owner: 0, army: 0 });
    // A negative City garrison is used verbatim; only zero takes the default roll.
    expect(cell(state, 6, 6)).toEqual({ terrain: TileType.City, owner: 0, army: -7 });
    expect(state.army[cDefault]).toBeGreaterThanOrEqual(20);
    expect(state.army[cDefault]).toBeLessThanOrEqual(39);

    expect(intel.cityArmy[nPos]).toBe(7);
    expect(intel.cityArmy[nNeg]).toBe(-3);
    expect(intel.cityArmy[nZero]).toBe(0);
    expect(intel.cityArmy[cNeg]).toBe(-7);
    expect(intel.cityArmy[cDefault]).toBe(state.army[cDefault]);
    for (let idx = 0; idx < state.terrain.length; idx += 1) {
      const tile = state.terrain[idx]!;
      if (tile === TileType.City || tile === TileType.Neutral) continue;
      expect(intel.cityArmy[idx]).toBe(0);
    }
    // Static intel keeps Neutral as Neutral; only throne candidates read Empty.
    expect(intel.terrain[nPos]).toBe(TileType.Neutral);
    expect(intel.terrain[nNeg]).toBe(TileType.Neutral);
    expect(intel.terrain[cNeg]).toBe(TileType.City);
    expect(intel.terrain[tileIndex(3, 8, 9)]).toBe(TileType.Ocean);
    expect(Array.from(intel.terrain).includes(TileType.Base)).toBe(false);

    // Explored-but-not-visible tiles show the static initial garrison (including
    // zeros and negatives) for both Neutral and City; owners stay hidden.
    const view = createViews(state, new Map()).get(1)!;
    expect(viewCell(view, 4, 4)).toEqual({
      terrain: TileType.Neutral,
      owner: 0,
      army: 7,
      visible: 0,
    });
    expect(viewCell(view, 4, 5)).toEqual({
      terrain: TileType.Neutral,
      owner: 0,
      army: -3,
      visible: 0,
    });
    expect(viewCell(view, 6, 6)).toEqual({
      terrain: TileType.City,
      owner: 0,
      army: -7,
      visible: 0,
    });

    // Once the tile is actually in sight, the current garrison wins over intel
    // and the static intel itself is never rewritten.
    state.owner[tileIndex(3, 3, 9)] = 1;
    state.army[tileIndex(3, 3, 9)] = 1;
    state.army[nPos] = 2;
    const seen = createViews(state, new Map()).get(1)!;
    expect(viewCell(seen, 4, 4)).toEqual({
      terrain: TileType.Neutral,
      owner: 0,
      army: 2,
      visible: 1,
    });
    expect(intel.cityArmy[nPos]).toBe(7);
  });
});

describe('preset maps and initial intel', () => {
  it('uses blueprint dimensions, picks a subset of throne candidates, and removes the rest', () => {
    const blueprint = makeBlueprint(7, 5, [
      [0, 0, TileType.Base],
      [2, 0, TileType.Base],
      [4, 0, TileType.Base],
      [6, 0, TileType.Base],
    ]);
    const config = { ...DEFAULT_GAME_CONFIG, width: 50, height: 50, startingArmy: 7 };
    const state = createGame(config, players, 101, blueprint);

    expect(state.width).toBe(7);
    expect(state.height).toBe(5);
    expect(state.config.width).toBe(7);
    expect(state.config.height).toBe(5);
    expect(state.terrain).toHaveLength(35);
    // The blueprint object is only a source; creating a game never mutates it.
    expect(Array.from(blueprint.terrain).filter((t) => t === TileType.Base)).toHaveLength(4);

    const bases = baseIndices(state);
    expect(bases).toHaveLength(2);
    expect(bases.map((idx) => state.owner[idx]).sort((a, b) => a - b)).toEqual([1, 2]);
    for (const idx of bases) {
      expect(state.army[idx]).toBe(7);
      expect(state.presetIntel!.terrain[idx]).toBe(TileType.Empty);
    }
    const candidates = [0, 2, 4, 6].map((x) => tileIndex(x, 0, 7));
    for (const idx of candidates) {
      if (!bases.includes(idx)) expect(state.terrain[idx]).toBe(TileType.Empty);
      expect(state.presetIntel!.terrain[idx]).toBe(TileType.Empty);
    }
    const counts = new Map<number, number>();
    for (const tile of state.terrain) counts.set(tile, (counts.get(tile) ?? 0) + 1);
    expect(counts.get(TileType.Base)).toBe(2);
    expect(counts.get(TileType.Empty)).toBe(33);
    expect(counts.get(TileType.City)).toBeUndefined();
    expect(Array.from(state.presetIntel!.terrain).includes(TileType.Base)).toBe(false);
    expect(state.presetIntel!.cityArmy.every((value) => value === 0)).toBe(true);

    const again = createGame(config, players, 101, blueprint);
    expect(stateHash(again)).toBe(stateHash(state));
  });

  it('fills missing capitals from distinct Empty tiles when candidates are insufficient', () => {
    const blueprint = makeBlueprint(6, 4, [[0, 0, TileType.Base]]);
    const threePlayers = allPlayers.slice(0, 3);
    const state = createGame(
      { ...DEFAULT_GAME_CONFIG, width: 32, height: 32, startingArmy: 4 },
      threePlayers,
      401,
      blueprint,
    );
    const bases = baseIndices(state);
    expect(bases).toHaveLength(3);
    expect(bases.map((idx) => state.owner[idx]).sort((a, b) => a - b)).toEqual([1, 2, 3]);
    for (const idx of bases) {
      expect(state.army[idx]).toBe(4);
      expect(state.presetIntel!.terrain[idx]).toBe(TileType.Empty);
    }
    // 24 cells: 3 bases, 21 empty; every promoted tile was ordinary land.
    const counts = new Map<number, number>();
    for (const tile of state.terrain) counts.set(tile, (counts.get(tile) ?? 0) + 1);
    expect(counts.get(TileType.Base)).toBe(3);
    expect(counts.get(TileType.Empty)).toBe(21);
  });

  it('throws a Chinese MapTooSmallError when land cannot seat every player', () => {
    const sealed = makeBlueprint(3, 3, [
      [0, 0, TileType.Base],
      [1, 0, TileType.Mountain],
      [2, 0, TileType.Mountain],
      [0, 1, TileType.Mountain],
      [1, 1, TileType.Mountain],
      [2, 1, TileType.Mountain],
      [0, 2, TileType.Mountain],
      [1, 2, TileType.Mountain],
      [2, 2, TileType.Mountain],
    ]);
    let caught: unknown;
    try {
      createGame(DEFAULT_GAME_CONFIG, players, 1, sealed);
    } catch (error) {
      caught = error;
    }
    expect(caught).toBeInstanceOf(MapTooSmallError);
    expect((caught as Error).message).toMatch(/可站立格不足/);

    // One base + one empty only fits two players, not three.
    const nearly = makeBlueprint(2, 2, [
      [0, 0, TileType.Base],
      [1, 0, TileType.Mountain],
      [0, 1, TileType.Mountain],
      [1, 1, TileType.Empty],
    ]);
    expect(() =>
      createGame(DEFAULT_GAME_CONFIG, allPlayers.slice(0, 3), 1, nearly),
    ).toThrowError(MapTooSmallError);
  });

  it('builds explored terrain intel and neutral city armies without leaking owners or current armies', () => {
    const blueprint = makeBlueprint(9, 9, [
      [0, 0, TileType.Base],
      [8, 8, TileType.Base],
      [4, 4, TileType.Base],
      [2, 2, TileType.City, 47],
      [3, 3, TileType.City, 9999],
      [6, 6, TileType.City, 0],
      [5, 5, TileType.Mountain],
      [7, 1, TileType.Ocean],
    ]);
    const state = createGame({ ...DEFAULT_GAME_CONFIG, startingArmy: 3 }, players, 501, blueprint);
    const intel = state.presetIntel!;
    expect(intel).not.toBeNull();

    const c47 = tileIndex(2, 2, 9);
    const c9999 = tileIndex(3, 3, 9);
    const cDefault = tileIndex(6, 6, 9);
    expect(cell(state, 2, 2)).toEqual({ terrain: TileType.City, owner: 0, army: 47 });
    expect(cell(state, 3, 3)).toEqual({ terrain: TileType.City, owner: 0, army: 9999 });
    expect(state.army[cDefault]).toBeGreaterThanOrEqual(20);
    expect(state.army[cDefault]).toBeLessThanOrEqual(39);
    expect(intel.cityArmy[c47]).toBe(47);
    expect(intel.cityArmy[c9999]).toBe(9999);
    expect(intel.cityArmy[cDefault]).toBe(state.army[cDefault]);
    for (let idx = 0; idx < state.terrain.length; idx += 1) {
      if (state.terrain[idx] === TileType.City) continue;
      expect(intel.cityArmy[idx]).toBe(0);
    }
    expect(intel.terrain[c47]).toBe(TileType.City);
    expect(intel.terrain[c9999]).toBe(TileType.City);
    expect(intel.terrain[tileIndex(5, 5, 9)]).toBe(TileType.Mountain);
    expect(intel.terrain[tileIndex(7, 1, 9)]).toBe(TileType.Ocean);
    for (const [x, y] of [[0, 0], [8, 8], [4, 4]] as const) {
      expect(intel.terrain[tileIndex(x, y, 9)]).toBe(TileType.Empty);
    }
    expect(Array.from(intel.terrain).includes(TileType.Base)).toBe(false);

    const memory = new Map<number, Uint8Array>();
    const views = createViews(state, memory);
    const view1 = views.get(1)!;
    // (2,2) and (6,6) are at Chebyshev distance >= 2 from every throne candidate.
    expect(viewCell(view1, 2, 2)).toEqual({
      terrain: TileType.City,
      owner: 0,
      army: 47,
      visible: 0,
    });
    expect(viewCell(view1, 6, 6).terrain).toBe(TileType.City);
    expect(viewCell(view1, 6, 6).army).toBe(state.army[cDefault]);
    expect(viewCell(view1, 6, 6).owner).toBe(0);
    expect(viewCell(view1, 6, 6).visible).toBe(0);
    expect(viewCell(view1, 5, 5)).toEqual({
      terrain: TileType.Mountain,
      owner: 0,
      army: 0,
      visible: 0,
    });
    expect(viewCell(view1, 7, 1)).toEqual({
      terrain: TileType.Ocean,
      owner: 0,
      army: 0,
      visible: 0,
    });
    expect(memory.get(1)![c47]).toBe(TileType.City);

    const p1Base = getBasePosition(state, 1)!;
    const p2Base = getBasePosition(state, 2)!;
    expect(viewCell(view1, p1Base.x, p1Base.y)).toMatchObject({
      terrain: TileType.Base,
      owner: 1,
      army: 3,
      visible: 1,
    });
    // The opponent's capital is remembered only as ordinary land with no owner.
    expect(viewCell(view1, p2Base.x, p2Base.y)).toEqual({
      terrain: TileType.Empty,
      owner: 0,
      army: 0,
      visible: 0,
    });

    // Once a city becomes visible its real owner/army win over the static intel.
    const sight = tileIndex(1, 2, 9);
    state.owner[sight] = 1;
    state.army[sight] = 1;
    state.owner[c47] = 1;
    state.army[c47] = 5;
    const seen = createViews(state, memory).get(1)!;
    expect(viewCell(seen, 2, 2)).toEqual({
      terrain: TileType.City,
      owner: 1,
      army: 5,
      visible: 1,
    });
    expect(intel.cityArmy[c47]).toBe(47);
  });

  it('rejects out-of-range editor city and neutral armies', () => {
    const cityHigh = makeBlueprint(5, 5, [[1, 1, TileType.City, 10000]]);
    expect(() => createGame(DEFAULT_GAME_CONFIG, players, 1, cityHigh)).toThrowError(/城初始兵力/);
    const cityLow = makeBlueprint(5, 5, [[1, 1, TileType.City, -10000]]);
    expect(() => createGame(DEFAULT_GAME_CONFIG, players, 1, cityLow)).toThrowError(/城初始兵力/);
    const neutralHigh = makeBlueprint(5, 5, [[1, 1, TileType.Neutral, 10000]]);
    expect(() => createGame(DEFAULT_GAME_CONFIG, players, 1, neutralHigh)).toThrowError(/中立兵力/);
    const neutralLow = makeBlueprint(5, 5, [[1, 1, TileType.Neutral, -10000]]);
    expect(() => createGame(DEFAULT_GAME_CONFIG, players, 1, neutralLow)).toThrowError(/中立兵力/);
  });
});

describe('colored spawn-point selection', () => {
  it('selects at most one candidate from each color group', () => {
    const blueprint = makeBlueprint(4, 4, [
      [0, 0, TileType.Base],
      [1, 0, TileType.Base],
      [2, 0, TileType.Base],
      [3, 0, TileType.Base],
    ]);
    blueprint.baseColors = new Uint8Array(16);
    blueprint.baseColors[tileIndex(0, 0, 4)] = 1;
    blueprint.baseColors[tileIndex(1, 0, 4)] = 1;
    blueprint.baseColors[tileIndex(2, 0, 4)] = 2;
    blueprint.baseColors[tileIndex(3, 0, 4)] = 2;

    const state = createGame(DEFAULT_GAME_CONFIG, players, 42, blueprint);
    const bases = baseIndices(state);
    expect(bases).toHaveLength(2);
    const colorCounts = new Map<number, number>();
    for (const idx of bases) {
      const color = blueprint.baseColors[idx] ?? 0;
      colorCounts.set(color, (colorCounts.get(color) ?? 0) + 1);
    }
    expect(colorCounts.get(1)).toBe(1);
    expect(colorCounts.get(2)).toBe(1);
    for (let x = 0; x < 4; x += 1) {
      const idx = tileIndex(x, 0, 4);
      if (!bases.includes(idx)) expect(state.terrain[idx]).toBe(TileType.Empty);
    }
  });

  it('never reuses an unselected same-color candidate as fallback land', () => {
    const blueprint = makeBlueprint(4, 4, [
      [0, 0, TileType.Base],
      [1, 0, TileType.Base],
      [2, 0, TileType.Base],
      [3, 0, TileType.Base],
    ]);
    blueprint.baseColors = new Uint8Array(16);
    for (let x = 0; x < 4; x += 1) blueprint.baseColors[tileIndex(x, 0, 4)] = 1;

    const state = createGame(DEFAULT_GAME_CONFIG, allPlayers.slice(0, 3), 7, blueprint);
    const bases = baseIndices(state);
    expect(bases).toHaveLength(3);
    // Only one of the four same-color candidates may be selected; the two
    // extra capitals must come from original Empty land (x >= 4).
    expect(bases.filter((idx) => idx < 4)).toHaveLength(1);
    expect(bases.filter((idx) => idx >= 4)).toHaveLength(2);
  });

  it('throws when color mutual exclusion plus empty land cannot seat everyone', () => {
    const blueprint = makeBlueprint(4, 4, [
      [0, 0, TileType.Base],
      [1, 0, TileType.Base],
      [2, 0, TileType.Base],
      [3, 0, TileType.Base],
    ]);
    blueprint.terrain.fill(TileType.Mountain);
    for (let x = 0; x < 4; x += 1) {
      blueprint.terrain[tileIndex(x, 0, 4)] = TileType.Base;
      blueprint.baseColors ??= new Uint8Array(16);
      blueprint.baseColors[tileIndex(x, 0, 4)] = 1;
    }
    expect(() =>
      createGame(DEFAULT_GAME_CONFIG, allPlayers.slice(0, 3), 9, blueprint),
    ).toThrowError(/同色王城最多同时选 1 个/);
  });

  it('takes one representative from every colored group before any default candidate', () => {
    const blueprint = makeBlueprint(5, 5, [
      [0, 0, TileType.Base],
      [1, 0, TileType.Base],
      [2, 0, TileType.Base],
      [3, 0, TileType.Base],
    ]);
    blueprint.baseColors = new Uint8Array(25);
    blueprint.baseColors[tileIndex(0, 0, 5)] = 1;
    blueprint.baseColors[tileIndex(1, 0, 5)] = 2;
    // (2,0) and (3,0) are ungrouped/default candidates and lose this priority.
    const state = createGame(DEFAULT_GAME_CONFIG, allPlayers.slice(0, 2), 7, blueprint);
    expect(baseIndices(state).sort((a, b) => a - b)).toEqual([0, 1]);
    expect(baseIndices(state).every((idx) => blueprint.baseColors![idx] !== 0)).toBe(true);
  });

  it('uses default candidates only after colored groups, then empty land last', () => {
    const blueprint = makeBlueprint(5, 5, [
      [0, 0, TileType.Base],
      [1, 0, TileType.Base],
      [2, 0, TileType.Base],
      [3, 0, TileType.Base],
      [4, 0, TileType.Base],
    ]);
    blueprint.baseColors = new Uint8Array(25);
    blueprint.baseColors[tileIndex(0, 0, 5)] = 1;
    blueprint.baseColors[tileIndex(1, 0, 5)] = 1;
    blueprint.baseColors[tileIndex(2, 0, 5)] = 2;
    blueprint.baseColors[tileIndex(3, 0, 5)] = 2;
    // (4,0) is the only default candidate; x=0..4 above are all candidates.
    const state = createGame(DEFAULT_GAME_CONFIG, allPlayers.slice(0, 4), 13, blueprint);
    const bases = baseIndices(state);
    expect(bases).toHaveLength(4);
    expect(bases.filter((idx) => blueprint.baseColors![idx] === 1)).toHaveLength(1);
    expect(bases.filter((idx) => blueprint.baseColors![idx] === 2)).toHaveLength(1);
    expect(bases).toContain(4);
    // The fourth seat is filled from original Empty land after the default.
    expect(bases.filter((idx) => idx >= 5)).toHaveLength(1);
  });

  it('shuffles the chosen base set before assigning player seats', () => {
    const blueprint = makeBlueprint(5, 5, [
      [0, 0, TileType.Base],
      [1, 0, TileType.Base],
      [2, 0, TileType.Base],
      [3, 0, TileType.Base],
    ]);
    blueprint.baseColors = new Uint8Array(25);
    blueprint.baseColors[tileIndex(0, 0, 5)] = 1;
    const specialOwners = new Set<number>();
    for (let seed = 1; seed <= 32; seed += 1) {
      const state = createGame(DEFAULT_GAME_CONFIG, allPlayers, seed, blueprint);
      specialOwners.add(state.owner[tileIndex(0, 0, 5)]!);
    }
    // Priority picks the special base; seat assignment must stay fair rather
    // than always handing it to the first player in the room.
    expect(specialOwners.size).toBeGreaterThan(1);
    expect(specialOwners.has(0)).toBe(false);
  });
});

describe('spectator full views', () => {
  it('creates an un-fogged independent copy for spectators at any time', () => {
    const state = createGame(
      { ...DEFAULT_GAME_CONFIG, width: 6, height: 6, mountainRatio: 0, cityRatio: 0 },
      players,
      88,
    );
    state.terrain.fill(TileType.Empty);
    state.owner.fill(0);
    state.army.fill(0);
    put(state, 0, 0, TileType.Base, 1, 4);
    put(state, 5, 5, TileType.City, 2, 9);
    put(state, 3, 3, TileType.Mountain, 0, 0);
    put(state, 4, 4, TileType.Ocean, 0, 0);

    const full = createFullView(state);
    expect(full.width).toBe(6);
    expect(full.height).toBe(6);
    expect(Array.from(full.terrain)).toEqual(Array.from(state.terrain));
    expect(Array.from(full.owner)).toEqual(Array.from(state.owner));
    expect(Array.from(full.army)).toEqual(Array.from(state.army));
    expect(Array.from(full.visible).every((value) => value === 1)).toBe(true);
    full.terrain[0] = 99;
    full.owner[0] = 99;
    full.army[0] = 99;
    full.visible[0] = 0;
    expect(state.terrain[0]).toBe(TileType.Base);
    expect(state.owner[0]).toBe(1);
    expect(state.army[0]).toBe(4);
    expect(Array.from(state.owner)).toEqual(Array.from(createFullView(state).owner));

    const memory = new Map<number, Uint8Array>();
    const views = createViews(state, memory, new Set([2]));
    const spectator = views.get(2)!;
    expect(Array.from(spectator.visible).every((value) => value === 1)).toBe(true);
    expect(viewCell(spectator, 0, 0)).toEqual({
      terrain: TileType.Base,
      owner: 1,
      army: 4,
      visible: 1,
    });
    expect(viewCell(spectator, 5, 5)).toEqual({
      terrain: TileType.City,
      owner: 2,
      army: 9,
      visible: 1,
    });
    expect(viewCell(spectator, 4, 4)).toEqual({
      terrain: TileType.Ocean,
      owner: 0,
      army: 0,
      visible: 1,
    });
    // The other player still sees only their own neighborhood.
    expect(viewCell(views.get(1)!, 5, 5)).toEqual({
      terrain: TileType.Unknown,
      owner: 0,
      army: 0,
      visible: 0,
    });
    expect(memory.has(2)).toBe(false);
  });
});

describe('random map capital capacity', () => {
  const sixteenPlayers: GamePlayer[] = Array.from({ length: 16 }, (_, index) => ({
    id: index + 1,
    nickname: `P${index + 1}`,
    color: '#888888',
  }));

  it('throws MapTooSmallError instead of silently leaving players without a base', () => {
    let caught: unknown;
    try {
      createGame(
        {
          ...DEFAULT_GAME_CONFIG,
          width: 4,
          height: 4,
          maxPlayers: 16,
          mountainRatio: 0.4,
          cityRatio: 0.2,
        },
        sixteenPlayers,
        123,
      );
    } catch (error) {
      caught = error;
    }
    expect(caught).toBeInstanceOf(MapTooSmallError);
    expect((caught as Error).message).toMatch(/地图空位不足/);
    expect((caught as Error).message).toMatch(/需要 16 个王城/);
    expect((caught as Error).message).toMatch(/个可用空位/);
  });

  it('still seats all 16 players on maps with enough Empty slots', () => {
    const state = createGame(
      {
        ...DEFAULT_GAME_CONFIG,
        width: 20,
        height: 20,
        maxPlayers: 16,
        mountainRatio: 0.1,
        cityRatio: 0.1,
      },
      sixteenPlayers,
      123,
    );
    const bases = baseIndices(state);
    expect(bases).toHaveLength(16);
    expect(new Set(bases.map((idx) => state.owner[idx])).size).toBe(16);
    for (const idx of bases) expect(state.army[idx]).toBe(state.config.startingArmy);

    const defaultMap = createGame(
      { ...DEFAULT_GAME_CONFIG, width: 50, height: 50, maxPlayers: 16 },
      sixteenPlayers,
      5,
    );
    expect(baseIndices(defaultMap)).toHaveLength(16);
  });
});
