import { describe, expect, it } from 'vitest';
import { safeStorage, type StorageLike } from './storage.js';

describe('safeStorage', () => {
  it('returns a usable storage object', () => {
    const storage: StorageLike = { getItem: () => 'value' };
    expect(safeStorage(() => storage)).toBe(storage);
  });

  it('returns null when reading storage throws or the source is empty', () => {
    expect(safeStorage(() => { throw new Error('blocked'); })).toBeNull();
    expect(safeStorage(() => null)).toBeNull();
    expect(safeStorage(() => undefined)).toBeNull();
  });
});
