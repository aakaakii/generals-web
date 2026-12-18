import { describe, expect, it } from 'vitest';
import { sortLeaderboard } from './leaderboard.js';

describe('leaderboard ordering', () => {
  it('ranks by total army first, not territory', () => {
    const rows = sortLeaderboard([
      { id: 1, army: 12, land: 99 },
      { id: 2, army: 40, land: 8 },
      { id: 3, army: 25, land: 50 },
    ]);
    expect(rows.map((row) => row.id)).toEqual([2, 3, 1]);
  });

  it('uses land and then id only as tie-breakers', () => {
    const rows = sortLeaderboard([
      { id: 3, army: 20, land: 10 },
      { id: 1, army: 20, land: 15 },
      { id: 2, army: 20, land: 15 },
    ]);
    expect(rows.map((row) => row.id)).toEqual([1, 2, 3]);
  });
});
