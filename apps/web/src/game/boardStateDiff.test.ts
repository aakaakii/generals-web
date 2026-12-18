import { describe, expect, it } from 'vitest';
import { TileType } from '@generals/game-core';
import {
  createBoardStateDelta,
  createBoardStateShadow,
  diffBoardState,
  type BoardVisualState,
} from './boardStateDiff.js';

interface TestBoard extends BoardVisualState {
  terrain: Uint8Array;
  owner: Uint32Array;
  army: Int32Array;
  visible: Uint8Array;
}

function board(width = 5, height = 3): TestBoard {
  return {
    width,
    height,
    terrain: new Uint8Array(width * height).fill(TileType.Empty),
    owner: new Uint32Array(width * height),
    army: new Int32Array(width * height),
    visible: new Uint8Array(width * height).fill(1),
    players: [
      { id: 1, color: '#112233' },
      { id: 2, color: '#445566' },
    ],
  };
}

function put(
  state: TestBoard,
  x: number,
  y: number,
  terrain: number,
  owner: number,
  army: number,
  visible = 1,
): void {
  const idx = y * state.width + x;
  state.terrain[idx] = terrain;
  state.owner[idx] = owner;
  state.army[idx] = army;
  state.visible[idx] = visible;
}

describe('board visual state diff', () => {
  it('marks the initial sync dirty and then detects in-place army edits', () => {
    const state = board();
    const shadow = createBoardStateShadow();
    const delta = createBoardStateDelta();

    diffBoardState(shadow, state, delta);
    expect(delta.mapDirty).toBe(true);
    expect(delta.anyChange).toBe(true);
    expect(delta.bloomDirty).toBe(true);

    diffBoardState(shadow, state, delta);
    expect(delta).toMatchObject({
      mapDirty: false,
      playersChanged: false,
      anyChange: false,
      bloomDirty: false,
      changedArmyCount: 0,
    });

    state.army[7] = 12;
    diffBoardState(shadow, state, delta);
    expect(delta.mapDirty).toBe(false);
    expect(delta.anyChange).toBe(true);
    expect(Array.from(delta.changedArmy.slice(0, delta.changedArmyCount))).toEqual([7]);

    // The shadow was copied, so the same mutated array is quiet next time.
    diffBoardState(shadow, state, delta);
    expect(delta.anyChange).toBe(false);
  });

  it('keeps army-only changes fast for visible and remembered city numerals', () => {
    const state = board();
    put(state, 1, 0, TileType.City, 1, 50);
    put(state, 2, 0, TileType.City, 0, 20, 0);
    put(state, 3, 0, TileType.Base, 1, 0);
    const shadow = createBoardStateShadow();
    const delta = createBoardStateDelta();
    diffBoardState(shadow, state, delta);

    state.army[1] = 51; // live city stays compact
    state.army[2] = 21; // remembered intel stays compact
    state.army[0] = 9; // empty land gains a live numeral, no icon variant
    diffBoardState(shadow, state, delta);
    expect(delta.mapDirty).toBe(false);
    expect(Array.from(delta.changedArmy.slice(0, delta.changedArmyCount))).toEqual([0, 1, 2]);
  });

  it('marks icon variants dirty when city, base or ocean crosses zero', () => {
    const state = board();
    put(state, 1, 0, TileType.City, 1, 0);
    put(state, 2, 0, TileType.Base, 1, 0);
    put(state, 3, 0, TileType.Ocean, 1, 0);
    put(state, 1, 1, TileType.City, 0, 0, 0);
    const shadow = createBoardStateShadow();
    const delta = createBoardStateDelta();
    diffBoardState(shadow, state, delta);

    state.army[1] = 7;
    diffBoardState(shadow, state, delta);
    expect(delta.mapDirty).toBe(true);
    expect(delta.changedArmyCount).toBe(0);

    diffBoardState(shadow, state, delta);
    expect(delta.anyChange).toBe(false);
    state.army[2] = 4;
    diffBoardState(shadow, state, delta);
    expect(delta.mapDirty).toBe(true);

    state.army[2] = 0;
    diffBoardState(shadow, state, delta);
    state.army[3] = 2;
    diffBoardState(shadow, state, delta);
    expect(delta.mapDirty).toBe(true);

    state.army[3] = 3;
    diffBoardState(shadow, state, delta);
    expect(delta.mapDirty).toBe(false);

    state.army[1 * 5 + 1] = -3;
    diffBoardState(shadow, state, delta);
    expect(delta.mapDirty).toBe(true);

    state.army[1 * 5 + 1] = -2;
    diffBoardState(shadow, state, delta);
    expect(delta.mapDirty).toBe(false);
  });

  it('marks terrain, ownership, sight and player colour changes dirty', () => {
    const state = board();
    const shadow = createBoardStateShadow();
    const delta = createBoardStateDelta();
    diffBoardState(shadow, state, delta);

    state.owner[0] = 2;
    diffBoardState(shadow, state, delta);
    expect(delta.mapDirty).toBe(true);

    state.owner[0] = 0;
    state.visible[1] = 0;
    diffBoardState(shadow, state, delta);
    expect(delta.mapDirty).toBe(true);

    state.visible[1] = 1;
    state.terrain[2] = TileType.Mountain;
    diffBoardState(shadow, state, delta);
    expect(delta.mapDirty).toBe(true);

    diffBoardState(shadow, state, delta);
    expect(delta.anyChange).toBe(false);
    state.players = [{ id: 1, color: '#abcdef' }, { id: 2, color: '#445566' }];
    diffBoardState(shadow, state, delta);
    expect(delta.playersChanged).toBe(true);
    expect(delta.mapDirty).toBe(true);

    state.players = [{ id: 1, color: '#abcdef' }, { id: 2, color: '#445566' }];
    diffBoardState(shadow, state, delta);
    expect(delta.playersChanged).toBe(false);
    expect(delta.anyChange).toBe(false);
  });

  it('resizes scratch buffers with the map and drops changed indices on a full redraw', () => {
    const state = board();
    const shadow = createBoardStateShadow();
    const delta = createBoardStateDelta();
    diffBoardState(shadow, state, delta);
    const firstBuffer = delta.changedArmy;

    state.army[0] = 4;
    diffBoardState(shadow, state, delta);
    expect(delta.mapDirty).toBe(false);
    expect(delta.changedArmy).toBe(firstBuffer);

    state.army[1] = 5;
    state.terrain[2] = TileType.City;
    diffBoardState(shadow, state, delta);
    expect(delta.mapDirty).toBe(true);
    expect(delta.changedArmyCount).toBe(0);
  });

  it('marks bloom dirty only for visible territory army changes or palettes', () => {
    const state = board();
    put(state, 0, 0, TileType.Ocean, 1, 2);
    put(state, 1, 0, TileType.Neutral, 0, 5);
    put(state, 2, 0, TileType.Empty, 1, 10);
    const shadow = createBoardStateShadow();
    const delta = createBoardStateDelta();
    diffBoardState(shadow, state, delta);
    expect(delta.bloomDirty).toBe(true);

    state.army[0] = 1; // ocean never emits or joins bloom
    diffBoardState(shadow, state, delta);
    expect(delta.mapDirty).toBe(false);
    expect(delta.bloomDirty).toBe(false);
    expect(delta.changedArmyCount).toBe(1);

    state.army[1] = 4; // neutral garrisons are excluded too
    diffBoardState(shadow, state, delta);
    expect(delta.mapDirty).toBe(false);
    expect(delta.bloomDirty).toBe(false);

    state.army[2] = 11; // visible owned land feeds the connected component
    diffBoardState(shadow, state, delta);
    expect(delta.mapDirty).toBe(false);
    expect(delta.bloomDirty).toBe(true);
    expect(Array.from(delta.changedArmy.slice(0, delta.changedArmyCount))).toEqual([2]);

    diffBoardState(shadow, state, delta);
    expect(delta.bloomDirty).toBe(false);
  });
});
