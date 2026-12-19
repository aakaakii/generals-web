import {
  DEFAULT_ELO_WEIGHT,
  DEFAULT_FIRST_PLACE_BONUS,
  DEFAULT_INVITE_PRICE,
  type RatingSettings,
  type RatingSettingsInput,
} from '@generals/protocol';
import { PersistenceError } from './errors.js';

export const RATING_SETTINGS_META_KEY = 'rating_settings_v1';
export const MAX_FIRST_PLACE_BONUS = 10;
export const MAX_INVITE_PRICE = 10;

export const DEFAULT_RATING_SETTINGS: RatingSettings = {
  eloWeight: DEFAULT_ELO_WEIGHT,
  firstPlaceBonus: DEFAULT_FIRST_PLACE_BONUS,
  invitePrice: DEFAULT_INVITE_PRICE,
  updatedAt: 0,
};

function finiteInRange(value: unknown, label: string, min: number, max: number): number {
  if (typeof value !== 'number' || !Number.isFinite(value) || value < min || value > max) {
    throw new PersistenceError('INVALID_INPUT', `${label}必须在 ${min} 到 ${max} 之间`);
  }
  return value;
}

function round4(value: number): number {
  const rounded = Math.round(value * 10_000) / 10_000;
  return Object.is(rounded, -0) ? 0 : rounded;
}

/** Validates an admin update; values are rounded to the same 4-decimal scale as rating. */
export function normalizeRatingSettingsInput(input: unknown): RatingSettingsInput {
  if (!input || typeof input !== 'object') {
    throw new PersistenceError('INVALID_INPUT', '后台设置参数无效');
  }
  const raw = input as Record<string, unknown>;
  return {
    eloWeight: round4(finiteInRange(raw.eloWeight, 'ELO 权重', 0, 1)),
    firstPlaceBonus: round4(
      finiteInRange(raw.firstPlaceBonus, '第一名加分', 0, MAX_FIRST_PLACE_BONUS),
    ),
    invitePrice: round4(finiteInRange(raw.invitePrice, '邀请码价格', 0, MAX_INVITE_PRICE)),
  };
}

/** Corrupt stored settings fall back to defaults instead of making settlement unusable. */
export function decodeRatingSettings(text: string | null | undefined): RatingSettings {
  if (!text) return { ...DEFAULT_RATING_SETTINGS };
  try {
    const parsed = JSON.parse(text) as Record<string, unknown>;
    const input = normalizeRatingSettingsInput(parsed);
    const updatedAt =
      typeof parsed.updatedAt === 'number' &&
      Number.isSafeInteger(parsed.updatedAt) &&
      parsed.updatedAt >= 0
        ? parsed.updatedAt
        : 0;
    return { ...input, updatedAt };
  } catch {
    return { ...DEFAULT_RATING_SETTINGS };
  }
}

export function encodeRatingSettings(settings: RatingSettings): string {
  return JSON.stringify(settings);
}
