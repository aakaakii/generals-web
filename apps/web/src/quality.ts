import { create } from 'zustand';
import { safeStorage, type StorageLike } from './storage.js';

export type QualityLevel = 'standard' | 'low';

export const QUALITY_STORAGE_KEY = 'generals-quality';

/** Continuous IJKL movement is a local-only input preference. */
export const CONTINUOUS_MOVE_RATE_STORAGE_KEY = 'generals-continuous-move-rate';
export const DEFAULT_CONTINUOUS_MOVE_RATE = 10;
export const MIN_CONTINUOUS_MOVE_RATE = 1;
export const MAX_CONTINUOUS_MOVE_RATE = 50;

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

/**
 * Coerce a stored or user-provided continuous-move rate into an integer in
 * [1, 50]. Numeric strings are accepted because localStorage only stores
 * strings; NaN, empty strings, booleans and objects fall back to the default.
 * Out-of-range finite values are clamped and decimals are rounded.
 */
export function normalizeContinuousMoveRate(value: unknown): number {
  let numeric: number;
  if (typeof value === 'number') numeric = value;
  else if (typeof value === 'string' && value.trim() !== '') numeric = Number(value);
  else return DEFAULT_CONTINUOUS_MOVE_RATE;
  if (!Number.isFinite(numeric)) return DEFAULT_CONTINUOUS_MOVE_RATE;
  return Math.min(
    MAX_CONTINUOUS_MOVE_RATE,
    Math.max(MIN_CONTINUOUS_MOVE_RATE, Math.round(numeric)),
  );
}

export function readContinuousMoveRate(storage: StorageLike | null | undefined): number {
  if (!storage || typeof storage.getItem !== 'function') return DEFAULT_CONTINUOUS_MOVE_RATE;
  try {
    return normalizeContinuousMoveRate(storage.getItem(CONTINUOUS_MOVE_RATE_STORAGE_KEY));
  } catch {
    return DEFAULT_CONTINUOUS_MOVE_RATE;
  }
}

export function persistContinuousMoveRate(
  storage: StorageLike | null | undefined,
  rate: number,
): boolean {
  if (!storage || typeof storage.setItem !== 'function') return false;
  try {
    storage.setItem(
      CONTINUOUS_MOVE_RATE_STORAGE_KEY,
      String(normalizeContinuousMoveRate(rate)),
    );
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
  continuousMoveRate: number;
  menuOpen: boolean;
  setQuality: (quality: QualityLevel) => void;
  setContinuousMoveRate: (rate: number) => void;
  setMenuOpen: (open: boolean) => void;
}

export const useQualityStore = create<QualityState>((set) => ({
  quality: readQuality(browserStorage()),
  continuousMoveRate: readContinuousMoveRate(browserStorage()),
  menuOpen: false,
  setQuality: (quality) => {
    const next = normalizeQuality(quality);
    persistQuality(browserStorage(), next);
    set({ quality: next });
  },
  setContinuousMoveRate: (rate) => {
    const next = normalizeContinuousMoveRate(rate);
    persistContinuousMoveRate(browserStorage(), next);
    set({ continuousMoveRate: next });
  },
  setMenuOpen: (menuOpen) => set({ menuOpen }),
}));
