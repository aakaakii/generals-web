/**
 * The small slice of the Web Storage API needed by the app. Every member is
 * optional because browsers can return a storage object whose methods throw
 * (SecurityError / QuotaExceededError), while blocked contexts can throw when
 * `window.localStorage` itself is read.
 */
export interface StorageLike {
  getItem?(key: string): string | null;
  setItem?(key: string, value: string): void;
  removeItem?(key: string): void;
}

/** Resolve a storage getter (for example `() => window.localStorage`) safely. */
export function safeStorage(source: () => StorageLike | null | undefined): StorageLike | null {
  try {
    return source() ?? null;
  } catch {
    return null;
  }
}
