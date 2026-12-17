import { describe, expect, it } from 'vitest';
import {
  DEFAULT_GAME_CONFIG,
  TileType,
  advanceTick,
  applyDiffs,
  applyMove,
  computeView,
  createGame,
  createRng,
  diffViews,
  eliminatePlayer,
  getBasePosition,
  resolveMoves,
  stateHash,
  tileIndex,
} from './index.js';

const players = [
  { id: 1, nickname: 'Alpha', color: '#1cc8e8' },
  { id: 2, nickname: 'Beta', color: '#6c4cff' },
];

describe('game-core', () => {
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

  it('hides unseen enemy bases as mountains in fog view', () => {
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

    const view = computeView(state, 1);
    expect(view.terrain[tileIndex(1, 1, 10)]).toBe(TileType.Base);
    expect(view.terrain[tileIndex(8, 8, 10)]).toBe(TileType.Mountain);
    expect(view.visible[tileIndex(8, 8, 10)]).toBe(0);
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
