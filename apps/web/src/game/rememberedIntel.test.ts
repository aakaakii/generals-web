import { describe, expect, it } from 'vitest';
import { TileType } from '@generals/game-core';
import {
  displayArmyNumber,
  INTEL_NUMBER_PREFIX,
  tileNumberKindAt,
  type TileIntelState,
} from './rememberedIntel.js';

function board(): {
  state: TileIntelState & {
    terrain: Uint8Array;
    owner: Uint32Array;
    army: Int32Array;
    visible: Uint8Array;
  };
  at: (x: number, y: number) => number;
} {
  const width = 4;
  const height = 3;
  const terrain = new Uint8Array(width * height).fill(TileType.Empty);
  const owner = new Uint32Array(width * height);
  const army = new Int32Array(width * height);
  const visible = new Uint8Array(width * height).fill(1);
  return {
    state: { terrain, owner, army, visible },
    at: (x, y) => y * width + x,
  };
}

describe('remembered intel numeral rule', () => {
  it('shows live numerals on visible tiles with army > 0, including neutral cities', () => {
    const { state, at } = board();
    const owned = at(1, 1);
    state.owner[owned] = 1;
    state.army[owned] = 42;
    expect(tileNumberKindAt(state, owned)).toBe('live');

    const neutralCity = at(2, 1);
    state.terrain[neutralCity] = TileType.City;
    state.army[neutralCity] = 30;
    expect(tileNumberKindAt(state, neutralCity)).toBe('live');
  });

  it('shows a dim intel numeral for a remembered neutral City with preset army', () => {
    const { state, at } = board();
    const city = at(2, 1);
    state.terrain[city] = TileType.City;
    state.visible[city] = 0; // explored, outside current sight
    state.owner[city] = 0; // memory never carries an owner
    state.army[city] = 47; // core computeView(intelArmy) starting garrison
    expect(tileNumberKindAt(state, city)).toBe('intel');
  });

  it('keeps ordinary out-of-sight cells numeral-free', () => {
    const { state, at } = board();
    for (let idx = 0; idx < state.terrain.length; idx += 1) {
      state.visible[idx] = 0;
      expect(tileNumberKindAt(state, idx)).toBe('none'); // random-map memory: army 0
    }

    const rememberedPlain = at(1, 1);
    state.terrain[rememberedPlain] = TileType.Empty;
    state.army[rememberedPlain] = 55; // memory never keeps a live army
    expect(tileNumberKindAt(state, rememberedPlain)).toBe('none');

    const rememberedMountain = at(0, 1);
    state.terrain[rememberedMountain] = TileType.Mountain;
    state.army[rememberedMountain] = 9;
    expect(tileNumberKindAt(state, rememberedMountain)).toBe('none');

    const rememberedBase = at(1, 2);
    state.terrain[rememberedBase] = TileType.Base;
    state.army[rememberedBase] = 30;
    expect(tileNumberKindAt(state, rememberedBase)).toBe('none'); // Base is never intel in memory

    const rememberedCityNoArmy = at(2, 2);
    state.terrain[rememberedCityNoArmy] = TileType.City;
    state.army[rememberedCityNoArmy] = 0;
    expect(tileNumberKindAt(state, rememberedCityNoArmy)).toBe('none');
  });

  it('never shows a number on a hidden tile carrying an owner, ocean or unknown fog', () => {
    const { state, at } = board();
    const hiddenOwnedCity = at(1, 1);
    state.terrain[hiddenOwnedCity] = TileType.City;
    state.visible[hiddenOwnedCity] = 0;
    state.owner[hiddenOwnedCity] = 2;
    state.army[hiddenOwnedCity] = 80;
    expect(tileNumberKindAt(state, hiddenOwnedCity)).toBe('none');

    const visibleOcean = at(2, 1);
    state.terrain[visibleOcean] = TileType.Ocean;
    state.army[visibleOcean] = 12;
    expect(tileNumberKindAt(state, visibleOcean)).toBe('none');

    const unknown = at(3, 1);
    state.terrain[unknown] = TileType.Unknown;
    state.visible[unknown] = 0;
    state.army[unknown] = 47;
    expect(tileNumberKindAt(state, unknown)).toBe('none');

    const visibleWithoutArmy = at(1, 2);
    state.army[visibleWithoutArmy] = 1;
    expect(tileNumberKindAt(state, visibleWithoutArmy)).toBe('live');
    state.army[visibleWithoutArmy] = 0;
    expect(tileNumberKindAt(state, visibleWithoutArmy)).toBe('none');
  });

  it('switches the same memory City between intel and live when sight returns', () => {
    const { state, at } = board();
    const city = at(2, 1);
    state.terrain[city] = TileType.City;
    state.owner[city] = 0;
    state.army[city] = 47;
    state.visible[city] = 0;
    expect(tileNumberKindAt(state, city)).toBe('intel');
    expect(displayArmyNumber('47', tileNumberKindAt(state, city))).toBe('初47');
    // The owner arrives and sees the neutral city: real current army, live style.
    state.visible[city] = 1;
    expect(tileNumberKindAt(state, city)).toBe('live');
    expect(displayArmyNumber('47', tileNumberKindAt(state, city))).toBe('47');
    // It leaves sight again and returns to static intel only.
    state.visible[city] = 0;
    expect(tileNumberKindAt(state, city)).toBe('intel');
    expect(displayArmyNumber('47', tileNumberKindAt(state, city))).toBe('初47');
  });

  it('prefixes only remembered intel captions so they never read as current troops', () => {
    expect(INTEL_NUMBER_PREFIX).toBe('初');
    expect(displayArmyNumber('777', 'intel')).toBe('初777');
    expect(displayArmyNumber('777', 'live')).toBe('777');
    expect(displayArmyNumber('777', 'none')).toBe('777');
    // Worst preset garrison: prefix + four digits is still a short tile label.
    expect(displayArmyNumber('9999', 'intel')).toBe('初9999');
  });
});
