import { create } from 'zustand';
import { safeStorage, type StorageLike } from './components/nickname.js';

export type QualityLevel = 'standard' | 'low';

export const QUALITY_STORAGE_KEY = 'generals-quality';

export function normalizeQuality(value: unknown): QualityLevel {
  return value === 'low' ? 'low' : 'standard';
}

export function readQuality(storage: StorageLike | null | undefined): QualityLevel {
  if (!storage || typeof storage.getItem !== 'function') return 'standard';
  try {
    return normalizeQuality(storage.getItem(QUALITY_STORAGE_KEY));
  } catch {
    return 'standard';
  }
}

export function persistQuality(
  storage: StorageLike | null | undefined,
  quality: QualityLevel,
): boolean {
  if (!storage || typeof storage.setItem !== 'function') return false;
  try {
    storage.setItem(QUALITY_STORAGE_KEY, quality);
    return true;
  } catch {
    return false;
  }
}

function browserStorage(): StorageLike | null {
  if (typeof window === 'undefined') return null;
  return safeStorage(() => window.localStorage);
}

interface QualityState {
  quality: QualityLevel;
  menuOpen: boolean;
  setQuality: (quality: QualityLevel) => void;
  setMenuOpen: (open: boolean) => void;
}

export const useQualityStore = create<QualityState>((set) => ({
  quality: readQuality(browserStorage()),
  menuOpen: false,
  setQuality: (quality) => {
    const next = normalizeQuality(quality);
    persistQuality(browserStorage(), next);
    set({ quality: next });
  },
  setMenuOpen: (menuOpen) => set({ menuOpen }),
}));
