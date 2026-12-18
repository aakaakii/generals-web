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
    // Signed garrisons keep the sign after the intel prefix.
    expect(displayArmyNumber('-5', 'intel')).toBe('初-5');
    expect(displayArmyNumber('-9999', 'intel')).toBe('初-9999');
    expect(displayArmyNumber('-5', 'live')).toBe('-5');
  });

  it('shows signed live numerals for visible City and Neutral garrisons', () => {
    const { state, at } = board();
    const negativeCity = at(1, 1);
    state.terrain[negativeCity] = TileType.City;
    state.army[negativeCity] = -5;
    expect(tileNumberKindAt(state, negativeCity)).toBe('live');

    const positiveNeutral = at(2, 1);
    state.terrain[positiveNeutral] = TileType.Neutral;
    state.owner[positiveNeutral] = 0;
    state.army[positiveNeutral] = 12;
    expect(tileNumberKindAt(state, positiveNeutral)).toBe('live');

    const negativeNeutral = at(2, 2);
    state.terrain[negativeNeutral] = TileType.Neutral;
    state.army[negativeNeutral] = -7;
    expect(tileNumberKindAt(state, negativeNeutral)).toBe('live');

    state.army[negativeNeutral] = 0; // a 0-garrison Neutral still shows its current value
    expect(tileNumberKindAt(state, negativeNeutral)).toBe('live'); // 0 is a real current garrison
    state.army[negativeCity] = 0;
    expect(tileNumberKindAt(state, negativeCity)).toBe('none');
  });

  it('shows a dim signed intel numeral for remembered Neutral and City garrisons', () => {
    const { state, at } = board();
    const neutral = at(1, 1);
    state.terrain[neutral] = TileType.Neutral;
    state.visible[neutral] = 0;
    state.owner[neutral] = 0;
    state.army[neutral] = -5;
    expect(tileNumberKindAt(state, neutral)).toBe('intel');
    expect(displayArmyNumber('-5', tileNumberKindAt(state, neutral))).toBe('初-5');

    const city = at(2, 1);
    state.terrain[city] = TileType.City;
    state.visible[city] = 0;
    state.army[city] = -47;
    expect(tileNumberKindAt(state, city)).toBe('intel');

    // Visible again → current signed army, no 初 prefix.
    state.visible[city] = 1;
    expect(tileNumberKindAt(state, city)).toBe('live');
    expect(displayArmyNumber('-47', tileNumberKindAt(state, city))).toBe('-47');

    // Zero memory intel and owned memory cells never get a numeral.
    state.visible[city] = 0;
    state.army[city] = 0;
    expect(tileNumberKindAt(state, city)).toBe('none');
    state.army[city] = -9;
    state.owner[city] = 2;
    expect(tileNumberKindAt(state, city)).toBe('none');

    // A remembered Neutral always carries preset intel, even when that
    // initial garrison is zero (`初0`), while a remembered City at 0 has none.
    const zeroNeutral = at(3, 1);
    state.terrain[zeroNeutral] = TileType.Neutral;
    state.visible[zeroNeutral] = 0;
    state.owner[zeroNeutral] = 0;
    state.army[zeroNeutral] = 0;
    expect(tileNumberKindAt(state, zeroNeutral)).toBe('intel');
    expect(displayArmyNumber('0', tileNumberKindAt(state, zeroNeutral))).toBe('初0');
  });

  it('shows an Ocean numeral only while a player occupies it with troops', () => {
    const { state, at } = board();
    const ocean = at(1, 1);
    state.terrain[ocean] = TileType.Ocean;
    state.owner[ocean] = 2;
    state.army[ocean] = 3;
    expect(tileNumberKindAt(state, ocean)).toBe('live');

    state.owner[ocean] = 0; // unowned water is never numbered
    expect(tileNumberKindAt(state, ocean)).toBe('none');
    state.owner[ocean] = 2;
    state.army[ocean] = 0; // drained to zero → core turns it into Empty land
    expect(tileNumberKindAt(state, ocean)).toBe('none');
    state.army[ocean] = 3;
    state.visible[ocean] = 0; // remembered water carries no live army
    expect(tileNumberKindAt(state, ocean)).toBe('none');
  });
});
