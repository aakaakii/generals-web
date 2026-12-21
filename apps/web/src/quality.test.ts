import { describe, expect, it } from 'vitest';
import {
  CONTINUOUS_MOVE_RATE_STORAGE_KEY,
  DEFAULT_CONTINUOUS_MOVE_RATE,
  MAX_CONTINUOUS_MOVE_RATE,
  MIN_CONTINUOUS_MOVE_RATE,
  QUALITY_STORAGE_KEY,
  normalizeContinuousMoveRate,
  persistContinuousMoveRate,
  persistQuality,
  readContinuousMoveRate,
  readQuality,
  useQualityStore,
} from './quality.js';
import type { StorageLike } from './storage.js';

function memoryStorage(initial: Record<string, string> = {}): StorageLike & {
  data: Record<string, string>;
} {
  const data = { ...initial };
  return {
    data,
    getItem: (key) => (Object.hasOwn(data, key) ? data[key] : null),
    setItem: (key, value) => {
      data[key] = String(value);
    },
  };
}

describe('continuous move rate normalization', () => {
  it('keeps the quality storage key compatible and uses a separate local key', () => {
    expect(QUALITY_STORAGE_KEY).toBe('generals-quality');
    expect(CONTINUOUS_MOVE_RATE_STORAGE_KEY).toBe('generals-continuous-move-rate');
    expect(CONTINUOUS_MOVE_RATE_STORAGE_KEY).not.toBe(QUALITY_STORAGE_KEY);
    expect(DEFAULT_CONTINUOUS_MOVE_RATE).toBe(10);
    expect(MIN_CONTINUOUS_MOVE_RATE).toBe(1);
    expect(MAX_CONTINUOUS_MOVE_RATE).toBe(50);
  });

  it('normalizes NaN, non-numeric strings, booleans and objects to the default', () => {
    expect(normalizeContinuousMoveRate(Number.NaN)).toBe(10);
    expect(normalizeContinuousMoveRate(Number.POSITIVE_INFINITY)).toBe(10);
    expect(normalizeContinuousMoveRate(Number.NEGATIVE_INFINITY)).toBe(10);
    expect(normalizeContinuousMoveRate('not-a-number')).toBe(10);
    expect(normalizeContinuousMoveRate('')).toBe(10);
    expect(normalizeContinuousMoveRate('   ')).toBe(10);
    expect(normalizeContinuousMoveRate(null)).toBe(10);
    expect(normalizeContinuousMoveRate(undefined)).toBe(10);
    expect(normalizeContinuousMoveRate(true)).toBe(10);
    expect(normalizeContinuousMoveRate({ rate: 12 })).toBe(10);
  });

  it('accepts numeric strings from localStorage and clamps/rounds finite values', () => {
    expect(normalizeContinuousMoveRate('12')).toBe(12);
    expect(normalizeContinuousMoveRate(' 7 ')).toBe(7);
    expect(normalizeContinuousMoveRate('14.4')).toBe(14);
    expect(normalizeContinuousMoveRate(0)).toBe(1);
    expect(normalizeContinuousMoveRate(-5)).toBe(1);
    expect(normalizeContinuousMoveRate(99)).toBe(50);
    expect(normalizeContinuousMoveRate(12.4)).toBe(12);
    expect(normalizeContinuousMoveRate(12.5)).toBe(13);
    expect(normalizeContinuousMoveRate(1)).toBe(1);
    expect(normalizeContinuousMoveRate(20)).toBe(20);
    expect(normalizeContinuousMoveRate(50)).toBe(50);
  });
});

describe('continuous move rate local persistence', () => {
  it('reads a stored value and falls back to the default when absent', () => {
    expect(readContinuousMoveRate(memoryStorage())).toBe(10);
    expect(readContinuousMoveRate(memoryStorage({ [CONTINUOUS_MOVE_RATE_STORAGE_KEY]: '14' }))).toBe(14);
    expect(readContinuousMoveRate(memoryStorage({ [CONTINUOUS_MOVE_RATE_STORAGE_KEY]: 'bogus' }))).toBe(10);
    expect(readContinuousMoveRate(memoryStorage({ [CONTINUOUS_MOVE_RATE_STORAGE_KEY]: '0' }))).toBe(1);
    expect(readContinuousMoveRate(memoryStorage({ [CONTINUOUS_MOVE_RATE_STORAGE_KEY]: '99' }))).toBe(50);
    expect(readContinuousMoveRate(memoryStorage({ [CONTINUOUS_MOVE_RATE_STORAGE_KEY]: '3.6' }))).toBe(4);
    expect(readContinuousMoveRate(null)).toBe(10);
    expect(readContinuousMoveRate({ getItem: () => { throw new Error('blocked'); } })).toBe(10);
  });

  it('persists the normalized integer without touching the quality key', () => {
    const storage = memoryStorage({ [QUALITY_STORAGE_KEY]: 'low' });
    expect(persistContinuousMoveRate(storage, 15)).toBe(true);
    expect(storage.data[CONTINUOUS_MOVE_RATE_STORAGE_KEY]).toBe('15');
    expect(storage.data[QUALITY_STORAGE_KEY]).toBe('low');

    expect(persistContinuousMoveRate(storage, 7.6)).toBe(true);
    expect(storage.data[CONTINUOUS_MOVE_RATE_STORAGE_KEY]).toBe('8');
    expect(persistContinuousMoveRate(storage, 99)).toBe(true);
    expect(storage.data[CONTINUOUS_MOVE_RATE_STORAGE_KEY]).toBe('50');
    expect(persistContinuousMoveRate(storage, Number.NaN)).toBe(true);
    expect(storage.data[CONTINUOUS_MOVE_RATE_STORAGE_KEY]).toBe('10');

    expect(persistContinuousMoveRate(null, 12)).toBe(false);
    expect(persistContinuousMoveRate({ setItem: () => { throw new Error('quota'); } }, 12)).toBe(false);
  });

  it('keeps the existing render-quality persistence unchanged', () => {
    const storage = memoryStorage();
    expect(readQuality(storage)).toBe('standard');
    expect(persistQuality(storage, 'low')).toBe(true);
    expect(storage.data[QUALITY_STORAGE_KEY]).toBe('low');
    expect(readQuality(storage)).toBe('low');
    expect(storage.data[CONTINUOUS_MOVE_RATE_STORAGE_KEY]).toBeUndefined();
    expect(persistContinuousMoveRate(storage, 12)).toBe(true);
    expect(storage.data[QUALITY_STORAGE_KEY]).toBe('low');
    expect(readQuality(storage)).toBe('low');
  });
});

describe('quality store continuous move rate', () => {
  it('starts at the default and stores a normalized rate', () => {
    useQualityStore.setState({ continuousMoveRate: 10, quality: 'standard', menuOpen: false });
    expect(useQualityStore.getState().continuousMoveRate).toBe(10);

    useQualityStore.getState().setContinuousMoveRate(15);
    expect(useQualityStore.getState().continuousMoveRate).toBe(15);

    useQualityStore.getState().setContinuousMoveRate(99);
    expect(useQualityStore.getState().continuousMoveRate).toBe(50);

    useQualityStore.getState().setContinuousMoveRate(Number.NaN);
    expect(useQualityStore.getState().continuousMoveRate).toBe(10);

    useQualityStore.getState().setContinuousMoveRate(3.6);
    expect(useQualityStore.getState().continuousMoveRate).toBe(4);

    // The render-quality setter and menu flag are untouched by the rate setter.
    expect(useQualityStore.getState().quality).toBe('standard');
    expect(useQualityStore.getState().menuOpen).toBe(false);
  });
});
