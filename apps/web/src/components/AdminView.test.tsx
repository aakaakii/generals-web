import { describe, expect, it } from 'vitest';
import type { RatingSettings } from '@generals/protocol';
import {
  adminBaseline,
  adminDraftFromSettings,
  evaluateAdminDraft,
  formatAdminRuleSummary,
  isAdminDraftDirty,
} from './AdminView.js';

const FOUR_DECIMAL_SETTINGS: RatingSettings = {
  eloWeight: 0.7123,
  firstPlaceBonus: 0.1234,
  invitePrice: 0.5678,
  updatedAt: 1_700_000_000_000,
};

describe('AdminView 4-decimal precision', () => {
  it('loads the four-decimal baseline into the draft without rounding', () => {
    const draft = adminDraftFromSettings(FOUR_DECIMAL_SETTINGS);
    expect(draft).toEqual({
      eloPercent: '71.23',
      firstPlaceBonus: '0.1234',
      invitePrice: '0.5678',
    });
    // Merely opening the form must not look like a pending rewrite.
    expect(isAdminDraftDirty(draft, FOUR_DECIMAL_SETTINGS)).toBe(false);
    expect(adminBaseline(FOUR_DECIMAL_SETTINGS)).toEqual({
      eloPercent: 71.23,
      firstPlaceBonus: 0.1234,
      invitePrice: 0.5678,
    });
    const evaluation = evaluateAdminDraft(draft);
    expect(evaluation.errors).toEqual({});
    expect(evaluation.input).toEqual({
      eloWeight: 0.7123,
      firstPlaceBonus: 0.1234,
      invitePrice: 0.5678,
    });
  });

  it('submits four-decimal bonus and price unchanged and keeps at least two decimals in the summary', () => {
    const draft = {
      eloPercent: '72.5',
      firstPlaceBonus: '0.0004',
      invitePrice: '0.0004',
    };
    const evaluation = evaluateAdminDraft(draft);
    expect(evaluation.errors).toEqual({});
    // round2 here would silently erase 0.0004 to 0; the payload keeps 4 decimals.
    expect(evaluation.input).toEqual({
      eloWeight: 0.725,
      firstPlaceBonus: 0.0004,
      invitePrice: 0.0004,
    });
    expect(isAdminDraftDirty(draft, FOUR_DECIMAL_SETTINGS)).toBe(true);
    expect(formatAdminRuleSummary(draft, FOUR_DECIMAL_SETTINGS)).toBe(
      'Elo 72.5% + 第一名 +0.0004（仅 rk1），邀请码 0.0004 rating',
    );
  });

  it('formats the loaded four-decimal values with their precision and no redundant zeros', () => {
    const draft = adminDraftFromSettings(FOUR_DECIMAL_SETTINGS);
    expect(formatAdminRuleSummary(draft, FOUR_DECIMAL_SETTINGS)).toBe(
      'Elo 71.23% + 第一名 +0.1234（仅 rk1），邀请码 0.5678 rating',
    );
    const whole = adminDraftFromSettings({
      ...FOUR_DECIMAL_SETTINGS,
      eloWeight: 0.7,
      firstPlaceBonus: 0.5,
      invitePrice: 1,
    });
    expect(whole).toEqual({ eloPercent: '70', firstPlaceBonus: '0.50', invitePrice: '1.00' });
    expect(
      formatAdminRuleSummary(whole, {
        ...FOUR_DECIMAL_SETTINGS,
        eloWeight: 0.7,
        firstPlaceBonus: 0.5,
        invitePrice: 1,
      }),
    ).toBe('Elo 70% + 第一名 +0.50（仅 rk1），邀请码 1.00 rating');
  });

  it('accepts up to four decimals for bonus and price, two for Elo percent, and rejects more', () => {
    const ok = evaluateAdminDraft({
      eloPercent: '71.23',
      firstPlaceBonus: '0.1234',
      invitePrice: '0.1234',
    });
    expect(ok.errors).toEqual({});
    expect(ok.input).toEqual({
      eloWeight: 0.7123,
      firstPlaceBonus: 0.1234,
      invitePrice: 0.1234,
    });

    const eloTooPrecise = evaluateAdminDraft({
      eloPercent: '71.234',
      firstPlaceBonus: '0.1',
      invitePrice: '0.1',
    });
    expect(eloTooPrecise.input).toBeNull();
    expect(eloTooPrecise.errors.eloPercent).toContain('最多两位小数');

    const bonusTooPrecise = evaluateAdminDraft({
      eloPercent: '70',
      firstPlaceBonus: '0.12345',
      invitePrice: '0.1',
    });
    expect(bonusTooPrecise.input).toBeNull();
    expect(bonusTooPrecise.errors.firstPlaceBonus).toContain('最多四位小数');

    const priceTooPrecise = evaluateAdminDraft({
      eloPercent: '70',
      firstPlaceBonus: '0.1',
      invitePrice: '0.12345',
    });
    expect(priceTooPrecise.input).toBeNull();
    expect(priceTooPrecise.errors.invitePrice).toContain('最多四位小数');
  });

  it('treats equivalent trailing zeros as clean for 2-decimal settings', () => {
    const settings: RatingSettings = {
      eloWeight: 0.5,
      firstPlaceBonus: 0.12,
      invitePrice: 0.3,
      updatedAt: 0,
    };
    expect(
      isAdminDraftDirty(
        { eloPercent: '50.00', firstPlaceBonus: '0.1200', invitePrice: '0.3000' },
        settings,
      ),
    ).toBe(false);
  });
});
