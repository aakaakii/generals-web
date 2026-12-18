export const NICKNAME_STORAGE_KEY = 'generals-nickname';
export const NICKNAME_MAX_LENGTH = 24;

/**
 * The small slice of the Web Storage API this module needs. Every member is
 * optional because browsers can hand back a storage object whose *methods*
 * throw (SecurityError / QuotaExceededError) and blocked-storage contexts can
 * make even reading `window.localStorage` throw.
 */
export interface StorageLike {
  getItem?(key: string): string | null;
  setItem?(key: string, value: string): void;
  removeItem?(key: string): void;
}

/** Resolve a storage getter (e.g. `() => window.localStorage`) without throwing. */
export function safeStorage(source: () => StorageLike | null | undefined): StorageLike | null {
  try {
    return source() ?? null;
  } catch {
    return null;
  }
}

/** Trim and cap to the 24-character protocol limit. Empty means "not usable". */
export function normalizeNickname(raw: string): string {
  return raw.trim().slice(0, NICKNAME_MAX_LENGTH);
}

export function isValidNickname(raw: string): boolean {
  return normalizeNickname(raw).length > 0;
}

/**
 * A returning player has a non-empty saved nickname. Anything else (missing,
 * whitespace-only, or an unreadable/broken storage) counts as a first visit
 * and must pass the NamePrompt.
 */
export function savedNickname(storage: StorageLike | null | undefined): string | null {
  if (!storage || typeof storage.getItem !== 'function') return null;
  let raw: string | null;
  try {
    raw = storage.getItem(NICKNAME_STORAGE_KEY);
  } catch {
    return null;
  }
  if (!raw) return null;
  const normalized = normalizeNickname(raw);
  return normalized.length > 0 ? normalized : null;
}

/**
 * Best-effort persistence. Returns false when storage is missing, locked or
 * full; callers must still let the player in with the in-memory nickname.
 */
export function persistNickname(storage: StorageLike | null | undefined, nickname: string): boolean {
  const normalized = normalizeNickname(nickname);
  if (!normalized) return false;
  if (!storage || typeof storage.setItem !== 'function') return false;
  try {
    storage.setItem(NICKNAME_STORAGE_KEY, normalized);
    return true;
  } catch {
    return false;
  }
}

export function isNicknameConfirmed(storage: StorageLike | null | undefined): boolean {
  return savedNickname(storage) !== null;
}
