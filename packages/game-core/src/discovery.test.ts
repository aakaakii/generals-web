import { describe, expect, it } from 'vitest';
import {
  DEFAULT_GAME_CONFIG,
  TileType,
  advanceTick,
  createGame,
  kingDiscoveryPairKey,
  resolveKingDiscoveries,
  tileIndex,
  type GameConfig,
  type GameEvent,
  type GameState,
} from './index.js';

const players = [
  { id: 1, nickname: 'Alpha', color: '#1cc8e8' },
  { id: 2, nickname: 'Beta', color: '#6c4cff' },
  { id: 3, nickname: 'Gamma', color: '#38d39f' },
];

function board(playerIds = [1, 2]): GameState {
  const config: GameConfig = {
    ...DEFAULT_GAME_CONFIG,
    width: 7,
    height: 7,
    mountainRatio: 0,
    cityRatio: 0,
    startingArmy: 1,
    baseIncome: 1,
    cityIncome: 1,
    globalIncomeEveryTicks: 1000,
  };
  const state = createGame(
    config,
    playerIds.map((id) => ({ ...players.find((player) => player.id === id)! })),
    1,
  );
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
): number {
  const idx = tileIndex(x, y, state.width);
  state.terrain[idx] = terrain;
  state.owner[idx] = owner;
  state.army[idx] = army;
  return idx;
}

function discoveries(events: readonly GameEvent[]) {
  return events.filter(
    (event): event is Extract<GameEvent, { type: 'kingDiscovered' }> =>
      event.type === 'kingDiscovered',
  );
}

describe('first-sighting capital defense', () => {
  it('pins the first row-major eligible observer tile to 1 and returns one deterministic event', () => {
    const state = board();
    put(state, 0, 0, TileType.Base, 1, 10);
    const scoutIdx = put(state, 2, 1, TileType.Empty, 1, 8);
    put(state, 3, 1, TileType.Empty, 1, 7);
    put(state, 2, 2, TileType.City, 1, 9);
    put(state, 3, 2, TileType.Base, 2, 12);
    const seen = new Set<string>();

    const events = resolveKingDiscoveries(state, seen);

    expect(discoveries(events)).toEqual([
      {
        type: 'kingDiscovered',
        tick: 0,
        observerId: 1,
        ownerId: 2,
        king: { x: 3, y: 2 },
        triggerTile: { x: 2, y: 1 },
        armyBefore: 8,
        armyAfter: 1,
      },
    ]);
    expect(state.army[scoutIdx]).toBe(1);
    expect(seen.has(kingDiscoveryPairKey(1, 2))).toBe(true);
    // Other observing cities and ordinary tiles are untouched.
    expect(state.army[tileIndex(2, 2, 7)]).toBe(9);
    expect(state.army[tileIndex(3, 1, 7)]).toBe(7);

    // Same pair, same match: a later adjacency or another tick never repeats.
    put(state, 4, 2, TileType.Empty, 1, 30);
    expect(resolveKingDiscoveries(state, seen)).toEqual([]);
    expect(state.army[tileIndex(4, 2, 7)]).toBe(30);
  });

  it('keeps a City as a City and lets an occupied Ocean follow the normal next-tick decay', () => {
    const cityBoard = board();
    put(cityBoard, 0, 0, TileType.Base, 1, 5);
    const cityIdx = put(cityBoard, 1, 0, TileType.City, 1, 12);
    put(cityBoard, 1, 1, TileType.Base, 2, 9);

    const cityEvents = discoveries(resolveKingDiscoveries(cityBoard, new Set())).filter(
      (event) => event.observerId === 1,
    );

    expect(cityEvents).toHaveLength(1);
    expect(cityEvents[0]).toMatchObject({
      triggerTile: { x: 1, y: 0 },
      armyBefore: 12,
      armyAfter: 1,
    });
    expect(cityBoard.terrain[cityIdx]).toBe(TileType.City);
    expect(cityBoard.owner[cityIdx]).toBe(1);
    expect(cityBoard.army[cityIdx]).toBe(1);

    const oceanBoard = board();
    put(oceanBoard, 0, 0, TileType.Base, 1, 10);
    const oceanIdx = put(oceanBoard, 1, 1, TileType.Ocean, 1, 4);
    put(oceanBoard, 2, 2, TileType.Base, 2, 10);

    const oceanEvents = discoveries(resolveKingDiscoveries(oceanBoard, new Set()));
    expect(oceanEvents).toHaveLength(1);
    expect(oceanEvents[0]).toMatchObject({
      triggerTile: { x: 1, y: 1 },
      armyBefore: 4,
      armyAfter: 1,
    });
    expect(oceanBoard.terrain[oceanIdx]).toBe(TileType.Ocean);
    expect(oceanBoard.owner[oceanIdx]).toBe(1);
    expect(oceanBoard.army[oceanIdx]).toBe(1);

    advanceTick(oceanBoard);
    expect(oceanBoard.terrain[oceanIdx]).toBe(TileType.Ocean);
    expect(oceanBoard.owner[oceanIdx]).toBe(0);
    expect(oceanBoard.army[oceanIdx]).toBe(0);
  });

  it("counts the observer's own throne as sight but never reduces it", () => {
    const state = board();
    const ownBaseIdx = put(state, 1, 1, TileType.Base, 1, 10);
    put(state, 2, 2, TileType.Base, 2, 10);
    const seen = new Set<string>();

    const onlyBaseEvents = discoveries(resolveKingDiscoveries(state, seen)).filter(
      (event) => event.observerId === 1,
    );
    expect(onlyBaseEvents).toEqual([
      expect.objectContaining({
        observerId: 1,
        ownerId: 2,
        triggerTile: null,
        armyBefore: 0,
        armyAfter: 0,
      }),
    ]);
    expect(state.army[ownBaseIdx]).toBe(10);
    expect(seen.has(kingDiscoveryPairKey(1, 2))).toBe(true);

    // A later ordinary scout sees the same already-discovered king. The pair
    // was consumed by the opening sight, so the scout is not retroactively hit.
    const scoutIdx = put(state, 1, 2, TileType.Empty, 1, 8);
    expect(resolveKingDiscoveries(state, seen)).toEqual([]);
    expect(state.army[scoutIdx]).toBe(8);
  });

  it('requires current 3x3 sight, not distance-two memory, and never fires after the match ends', () => {
    const state = board();
    put(state, 0, 0, TileType.Base, 1, 10);
    put(state, 1, 1, TileType.Empty, 1, 8);
    put(state, 3, 3, TileType.Base, 2, 10);
    const seen = new Set<string>();
    expect(resolveKingDiscoveries(state, seen)).toEqual([]);
    expect(seen.size).toBe(0);

    // Moving the scout adjacent makes the next resolution the first sighting.
    put(state, 2, 2, TileType.Empty, 1, 8);
    state.owner[tileIndex(1, 1, 7)] = 0;
    state.army[tileIndex(1, 1, 7)] = 0;
    const events = discoveries(resolveKingDiscoveries(state, seen));
    expect(events).toHaveLength(1);
    expect(events[0]).toMatchObject({
      triggerTile: { x: 2, y: 2 },
      armyBefore: 8,
      armyAfter: 1,
    });

    const endedBoard = board();
    put(endedBoard, 0, 0, TileType.Base, 1, 10);
    put(endedBoard, 1, 1, TileType.Empty, 1, 8);
    put(endedBoard, 2, 2, TileType.Base, 2, 10);
    endedBoard.ended = true;
    expect(resolveKingDiscoveries(endedBoard, new Set())).toEqual([]);
  });

  it('tracks each observer/owner pair independently in stable order', () => {
    const state = board([1, 2, 3]);
    put(state, 0, 0, TileType.Base, 1, 10);
    put(state, 2, 2, TileType.Empty, 1, 8);
    put(state, 3, 3, TileType.Base, 2, 10);
    put(state, 6, 6, TileType.Base, 3, 10);
    put(state, 4, 3, TileType.Empty, 3, 6);
    const seen = new Set<string>();

    const events = discoveries(resolveKingDiscoveries(state, seen));

    expect(events.map((event) => [event.observerId, event.ownerId, event.armyBefore])).toEqual([
      [1, 2, 8],
      [3, 2, 6],
    ]);
    expect(seen).toEqual(new Set([kingDiscoveryPairKey(1, 2), kingDiscoveryPairKey(3, 2)]));
    expect(state.army[tileIndex(2, 2, 7)]).toBe(1);
    expect(state.army[tileIndex(4, 3, 7)]).toBe(1);
    expect(resolveKingDiscoveries(state, seen)).toEqual([]);
  });
});
