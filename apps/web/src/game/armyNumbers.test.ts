import { describe, expect, it } from 'vitest';
import {
  ARMY_NUMBER_MAX_WIDTH,
  armyNumberScale,
  estimateArmyLabelWidth,
  formatArmyNumber,
} from './armyNumbers.js';

describe('signed army number captions', () => {
  it('keeps the existing positive formatting', () => {
    expect(formatArmyNumber(0)).toBe('0');
    expect(formatArmyNumber(7)).toBe('7');
    expect(formatArmyNumber(42)).toBe('42');
    expect(formatArmyNumber(9999)).toBe('9999');
    expect(formatArmyNumber(12399)).toBe('12.3K');
    expect(formatArmyNumber(1_234_567)).toBe('1.2M');
    expect(formatArmyNumber(2_500_000_000)).toBe('2.5B');
  });

  it('shows negatives with a leading minus instead of clamping them to zero', () => {
    expect(formatArmyNumber(-1)).toBe('-1');
    expect(formatArmyNumber(-5)).toBe('-5');
    expect(formatArmyNumber(-9999)).toBe('-9999');
    expect(formatArmyNumber(-12399)).toBe('-12.3K');
    expect(formatArmyNumber(-1_234_567)).toBe('-1.2M');
    expect(formatArmyNumber(-2_500_000_000)).toBe('-2.5B');
    expect(formatArmyNumber(-0.9)).toBe('0');
  });

  it('never returns NaN/Infinity text for broken values', () => {
    expect(formatArmyNumber(Number.NaN)).toBe('0');
    expect(formatArmyNumber(Number.POSITIVE_INFINITY)).toBe('0');
    expect(formatArmyNumber(Number.NEGATIVE_INFINITY)).toBe('0');
  });
});

describe('long signed captions fit the tile', () => {
  it('leaves short captions at full size', () => {
    expect(armyNumberScale('42', 16)).toBe(1);
    expect(armyNumberScale('-42', 16)).toBe(1);
    expect(armyNumberScale('初999', 15)).toBe(1);
    expect(armyNumberScale('初-5', 14)).toBe(1);
  });

  it('shrinks a six-character 初-9999 caption to the 46 px budget', () => {
    const fontSize = 14;
    const scale = armyNumberScale('初-9999', fontSize);
    expect(scale).toBeLessThan(1);
    expect(scale).toBeGreaterThan(0.75);
    expect(estimateArmyLabelWidth('初-9999', fontSize) * scale).toBeLessThanOrEqual(ARMY_NUMBER_MAX_WIDTH + 1e-9);
    // The plain 5-character caption already fits the 48 px tile.
    expect(armyNumberScale('初9999', fontSize)).toBe(1);
    expect(armyNumberScale('初9999', fontSize) * estimateArmyLabelWidth('初9999', fontSize))
      .toBeLessThanOrEqual(ARMY_NUMBER_MAX_WIDTH);
  });

  it('shrinks wide compact live numbers instead of letting them cross the tile edge', () => {
    const scale = armyNumberScale('12.3K', 20.5);
    expect(scale).toBeLessThan(1);
    expect(estimateArmyLabelWidth('12.3K', 20.5) * scale).toBeLessThanOrEqual(ARMY_NUMBER_MAX_WIDTH + 1e-9);
    expect(armyNumberScale('', 14)).toBe(1);
    expect(armyNumberScale('123', 0)).toBe(1);
  });
});
