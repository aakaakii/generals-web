import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  NICKNAME_MAX_LENGTH,
  NICKNAME_STORAGE_KEY,
  isNicknameConfirmed,
  isValidNickname,
  normalizeNickname,
  persistNickname,
  safeStorage,
  savedNickname,
} from './nickname.js';

afterEach(() => {
  vi.unstubAllGlobals();
  vi.resetModules();
});

function memoryStorage(initial: Record<string, string> = {}) {
  const values = new Map(Object.entries(initial));
  return {
    values,
    getItem: (key: string) => (values.has(key) ? values.get(key)! : null),
    setItem: (key: string, value: string) => {
      values.set(key, value);
    },
  };
}

describe('nickname first-visit policy', () => {
  it('trims and caps nicknames at the protocol limit', () => {
    expect(NICKNAME_MAX_LENGTH).toBe(24);
    expect(normalizeNickname('  赤焰  ')).toBe('赤焰');
    expect(normalizeNickname('  ')).toBe('');
    expect(normalizeNickname('a'.repeat(30))).toHaveLength(24);
    expect(isValidNickname('')).toBe(false);
    expect(isValidNickname('   ')).toBe(false);
    expect(isValidNickname('  赤焰 ')).toBe(true);
  });

  it('confirms only a non-empty saved nickname', () => {
    const key = NICKNAME_STORAGE_KEY;
    expect(savedNickname(memoryStorage())).toBeNull();
    expect(savedNickname(memoryStorage({ [key]: '' }))).toBeNull();
    expect(savedNickname(memoryStorage({ [key]: '   ' }))).toBeNull();
    expect(savedNickname(memoryStorage({ [key]: '  赤焰  ' }))).toBe('赤焰');
    expect(savedNickname(memoryStorage({ [key]: 'x'.repeat(50) }))).toHaveLength(24);
    expect(isNicknameConfirmed(memoryStorage({ [key]: '老兵' }))).toBe(true);
    expect(isNicknameConfirmed(memoryStorage({ [key]: '  ' }))).toBe(false);
    expect(isNicknameConfirmed(memoryStorage())).toBe(false);
  });
});

describe('hostile storage (blocked / full)', () => {
  const securityError = () => {
    throw new Error('SecurityError: storage is blocked');
  };
  const blocked = { getItem: securityError, setItem: securityError };

  it('treats a throwing getItem as "no saved nickname" instead of crashing', () => {
    expect(savedNickname(blocked)).toBeNull();
    expect(isNicknameConfirmed(blocked)).toBe(false);
    expect(savedNickname(null)).toBeNull();
    expect(savedNickname(undefined)).toBeNull();
    expect(savedNickname({})).toBeNull();
  });

  it('treats a throwing window.localStorage getter as unavailable', () => {
    expect(safeStorage(() => { throw new Error('SecurityError: localStorage getter denied'); })).toBeNull();
    expect(safeStorage(() => undefined)).toBeNull();
    const storage = memoryStorage();
    expect(safeStorage(() => storage)).toBe(storage);
  });

  it('persists valid nicknames best-effort and never throws', () => {
    const key = NICKNAME_STORAGE_KEY;
    const writable = memoryStorage();
    expect(persistNickname(writable, '  赤焰  ')).toBe(true);
    expect(writable.values.get(key)).toBe('赤焰');

    const quotaError = () => { throw new Error('QuotaExceededError'); };
    expect(() => persistNickname({ setItem: quotaError }, '阿明')).not.toThrow();
    expect(persistNickname({ setItem: quotaError }, '阿明')).toBe(false);
    expect(persistNickname(blocked, '阿明')).toBe(false);
    expect(persistNickname(null, '阿明')).toBe(false);
    expect(persistNickname(writable, '   ')).toBe(false);
  });

  it('boots the real store with throwing storage getters and still enters the lobby', async () => {
    vi.resetModules();
    const hostileWindow = {
      get localStorage(): Storage {
        throw new Error('SecurityError: localStorage denied');
      },
      get sessionStorage(): Storage {
        throw new Error('SecurityError: sessionStorage denied');
      },
    };
    vi.stubGlobal('window', hostileWindow);
    const { useAppStore } = await import('../store.js');
    // Module initialization must not throw: read failure = first visit.
    expect(useAppStore.getState().nicknameConfirmed).toBe(false);
    expect(useAppStore.getState().nickname).toMatch(/^玩家-\d{3}$/);

    useAppStore.getState().setNickname('  阿明  ');
    // Write failure must not block entry; the player is told it is session-only.
    expect(useAppStore.getState().nickname).toBe('阿明');
    expect(useAppStore.getState().nicknameConfirmed).toBe(true);
    expect(useAppStore.getState().error).toContain('昵称无法保存在本设备');

    // Session storage is also best-effort (join/leave must not throw).
    expect(() => useAppStore.getState().joinRoom('ABCD')).not.toThrow();
    expect(() => useAppStore.getState().leaveRoom()).not.toThrow();
  });

  it('boots the store when only setItem throws and keeps the nickname for this session', async () => {
    vi.resetModules();
    const memory = new Map<string, string>();
    const partial = {
      getItem: (key: string) => (memory.has(key) ? memory.get(key)! : null),
      setItem: () => {
        throw new Error('QuotaExceededError');
      },
    };
    vi.stubGlobal('window', {
      get localStorage() {
        return partial;
      },
      get sessionStorage() {
        return partial;
      },
    });
    const { useAppStore } = await import('../store.js');
    expect(useAppStore.getState().nicknameConfirmed).toBe(false);
    useAppStore.getState().setNickname('老兵');
    expect(useAppStore.getState().nickname).toBe('老兵');
    expect(useAppStore.getState().nicknameConfirmed).toBe(true);
    expect(useAppStore.getState().error).toBe('昵称无法保存在本设备，本次会话有效');
  });
});
