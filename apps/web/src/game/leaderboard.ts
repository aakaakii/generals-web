export interface LeaderboardSortable {
  id: number;
  army: number;
  land: number;
}

/** Leaderboard order: total army first, then land, then stable player id. */
export function compareLeaderboard(a: LeaderboardSortable, b: LeaderboardSortable): number {
  return b.army - a.army || b.land - a.land || a.id - b.id;
}

export function sortLeaderboard<T extends LeaderboardSortable>(entries: readonly T[]): T[] {
  return [...entries].sort(compareLeaderboard);
}
