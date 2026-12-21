import type { ProfileHistoryState } from './ProfileShared.js';

/**
 * One stop on the profile trail. `scrollY` is the window position to restore
 * when navigation comes back to this entry (the trail is a stack, not a map by
 * user id, so A -> B -> A keeps an independent scroll position for each visit).
 */
export interface ProfileTrailEntry {
  userId: number;
  scrollY: number;
}

export function startProfileTrail(userId: number): ProfileTrailEntry[] {
  return [{ userId, scrollY: 0 }];
}

export function currentProfileTrailUserId(trail: readonly ProfileTrailEntry[]): number | null {
  return trail.length > 0 ? trail[trail.length - 1]!.userId : null;
}

/** Records where the visitor is leaving the current profile. */
export function updateProfileTrailScroll(
  trail: readonly ProfileTrailEntry[],
  scrollY: number,
): ProfileTrailEntry[] {
  if (trail.length === 0) return [];
  const top = trail[trail.length - 1]!;
  const next = Math.max(0, Number.isFinite(scrollY) ? Math.round(scrollY) : 0);
  return [...trail.slice(0, -1), { ...top, scrollY: next }];
}

/** Opens another profile on top of the current one; the new stop starts at the top. */
export function pushProfileTrail(
  trail: readonly ProfileTrailEntry[],
  userId: number,
): ProfileTrailEntry[] {
  return [...trail, { userId, scrollY: 0 }];
}

/** Removes the current stop. Returns [] when the base view (lobby / room) is next. */
export function popProfileTrail(trail: readonly ProfileTrailEntry[]): ProfileTrailEntry[] {
  return trail.length > 1 ? trail.slice(0, -1) : [];
}

/**
 * Keyset-paged match history per user. Kept at module level so leaving a
 * profile (to another profile, admin, …) and coming back does not throw away
 * older pages that were already fetched. Cleared on logout.
 */
const profileHistoryCache = new Map<number, ProfileHistoryState>();

export function getCachedProfileHistory(userId: number): ProfileHistoryState | undefined {
  return profileHistoryCache.get(userId);
}

export function setCachedProfileHistory(userId: number, state: ProfileHistoryState): void {
  profileHistoryCache.set(userId, state);
}

/** Test isolation and logout cleanup. */
export function clearProfileNavigationCache(): void {
  profileHistoryCache.clear();
}
