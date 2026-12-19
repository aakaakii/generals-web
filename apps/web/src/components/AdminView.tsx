import { useCallback, useEffect, useRef, useState } from 'react';
import type { RatingSettings, RatingSettingsInput } from '@generals/protocol';
import {
  fetchAdminRatingSettingsRequest,
  saveAdminRatingSettingsRequest,
} from '../api.js';
import { Icon } from './Icon.js';
import '../styles/admin.css';

export interface AdminViewProps {
  onBack(): void;
  onSaved?(settings: RatingSettings): void;
}

export interface Draft {
  eloPercent: string;
  firstPlaceBonus: string;
  invitePrice: string;
}

type ParseResult = { ok: true; value: number } | { ok: false; error: string };

type FieldErrors = Partial<Record<keyof Draft, string>>;

/** ELO% is weight * 100, so a 4-decimal weight maps to at most 2 decimals. */
const PERCENT_PATTERN = /^\d+(\.\d{1,2})?$/;
/** firstPlaceBonus / invitePrice keep the server's 4-decimal scale. */
const RATING_PATTERN = /^\d+(\.\d{1,4})?$/;

const ELO_MIN = 0;
const ELO_MAX = 100;
const BONUS_MIN = 0;
const BONUS_MAX = 10;
const PRICE_MIN = 0;
const PRICE_MAX = 10;

function round2(value: number): number {
  const rounded = Math.round(value * 100) / 100;
  return Object.is(rounded, -0) ? 0 : rounded;
}

function round4(value: number): number {
  const rounded = Math.round(value * 10000) / 10000;
  return Object.is(rounded, -0) ? 0 : rounded;
}

/** 摘要去尾零：70 而不是 70.00，72.5 保留一位，0.1234 保留四位。 */
function trim2(value: number): string {
  return String(round2(value));
}

/** Rating settings always read with at least 2 decimals and up to the stored 4. */
function formatRatingSetting(value: number): string {
  const fixed = round4(value).toFixed(4).replace(/0+$/, '');
  const [whole, fraction = ''] = fixed.split('.');
  return `${whole}.${fraction.padEnd(2, '0')}`;
}

function pad2(value: number): string {
  return String(value).padStart(2, '0');
}

function formatDateTime(ts: number): string {
  if (!Number.isFinite(ts) || ts <= 0) return '未知';
  const date = new Date(ts);
  return (
    `${date.getFullYear()}-${pad2(date.getMonth() + 1)}-${pad2(date.getDate())} ` +
    `${pad2(date.getHours())}:${pad2(date.getMinutes())}`
  );
}

function parseField(
  raw: string,
  min: number,
  max: number,
  label: string,
  maxDecimals: number,
): ParseResult {
  const text = raw.trim();
  if (!text) return { ok: false, error: `请填写${label}` };
  const pattern = maxDecimals === 4 ? RATING_PATTERN : PERCENT_PATTERN;
  if (!pattern.test(text)) {
    return { ok: false, error: `${label}需为非负数字，最多${maxDecimals === 4 ? '四' : '两'}位小数` };
  }
  const value = Number(text);
  if (!Number.isFinite(value)) return { ok: false, error: `${label}需为有效数字` };
  if (value < min || value > max) {
    return { ok: false, error: `${label}需在 ${min}–${max} 之间` };
  }
  return { ok: true, value };
}

export function adminDraftFromSettings(settings: RatingSettings): Draft {
  return {
    eloPercent: trim2(settings.eloWeight * 100),
    firstPlaceBonus: formatRatingSetting(settings.firstPlaceBonus),
    invitePrice: formatRatingSetting(settings.invitePrice),
  };
}

export function adminBaseline(settings: RatingSettings): {
  eloPercent: number;
  firstPlaceBonus: number;
  invitePrice: number;
} {
  return {
    eloPercent: round2(settings.eloWeight * 100),
    firstPlaceBonus: round4(settings.firstPlaceBonus),
    invitePrice: round4(settings.invitePrice),
  };
}

export interface AdminDraftEvaluation {
  fields: Record<keyof Draft, ParseResult>;
  errors: FieldErrors;
  /** Validated server payload with the full configured precision; null if invalid. */
  input: RatingSettingsInput | null;
}

/** Parses the form once; the same values drive validation, dirty state, summary and submit. */
export function evaluateAdminDraft(draft: Draft): AdminDraftEvaluation {
  const fields: Record<keyof Draft, ParseResult> = {
    eloPercent: parseField(draft.eloPercent, ELO_MIN, ELO_MAX, 'ELO 权重', 2),
    firstPlaceBonus: parseField(draft.firstPlaceBonus, BONUS_MIN, BONUS_MAX, '第一名加分', 4),
    invitePrice: parseField(draft.invitePrice, PRICE_MIN, PRICE_MAX, '邀请码价格', 4),
  };
  const errors: FieldErrors = {};
  for (const key of Object.keys(fields) as (keyof Draft)[]) {
    const result = fields[key];
    if (!result.ok) errors[key] = result.error;
  }
  const input: RatingSettingsInput | null =
    fields.eloPercent.ok && fields.firstPlaceBonus.ok && fields.invitePrice.ok
      ? {
          eloWeight: round4(fields.eloPercent.value / 100),
          firstPlaceBonus: round4(fields.firstPlaceBonus.value),
          invitePrice: round4(fields.invitePrice.value),
        }
      : null;
  return { fields, errors, input };
}

/** A loaded 4-decimal value must not look dirty (or get rewritten) just from opening the form. */
export function isAdminDraftDirty(draft: Draft, settings: RatingSettings): boolean {
  const { fields } = evaluateAdminDraft(draft);
  const baseline = adminBaseline(settings);
  return (
    (fields.eloPercent.ok ? round2(fields.eloPercent.value) !== baseline.eloPercent : true) ||
    (fields.firstPlaceBonus.ok
      ? round4(fields.firstPlaceBonus.value) !== baseline.firstPlaceBonus
      : true) ||
    (fields.invitePrice.ok ? round4(fields.invitePrice.value) !== baseline.invitePrice : true)
  );
}

/** Summary text uses the same values as submit, with trailing zeros trimmed. */
export function formatAdminRuleSummary(draft: Draft, settings: RatingSettings): string {
  const { fields } = evaluateAdminDraft(draft);
  const baseline = adminBaseline(settings);
  const eloPercent = fields.eloPercent.ok ? fields.eloPercent.value : baseline.eloPercent;
  const firstPlaceBonus = fields.firstPlaceBonus.ok
    ? fields.firstPlaceBonus.value
    : baseline.firstPlaceBonus;
  const invitePrice = fields.invitePrice.ok ? fields.invitePrice.value : baseline.invitePrice;
  return `Elo ${trim2(eloPercent)}% + 第一名 +${formatRatingSetting(firstPlaceBonus)}（仅 rk1），邀请码 ${formatRatingSetting(invitePrice)} rating`;
}

function errorMessage(error: unknown, fallback: string): string {
  if (error instanceof Error && error.message) return error.message;
  return fallback;
}

export function AdminView({ onBack, onSaved }: AdminViewProps) {
  const [phase, setPhase] = useState<'loading' | 'ready' | 'load-error'>('loading');
  const [loadError, setLoadError] = useState<string | null>(null);
  const [settings, setSettings] = useState<RatingSettings | null>(null);
  const [draft, setDraft] = useState<Draft>({
    eloPercent: '',
    firstPlaceBonus: '',
    invitePrice: '',
  });
  const [saving, setSaving] = useState(false);
  const [saveError, setSaveError] = useState<string | null>(null);
  const [savedNotice, setSavedNotice] = useState(false);

  const alive = useRef(true);
  useEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
    };
  }, []);

  const load = useCallback(async () => {
    setPhase('loading');
    setLoadError(null);
    setSaveError(null);
    setSavedNotice(false);
    try {
      const body = await fetchAdminRatingSettingsRequest();
      if (!alive.current) return;
      setSettings(body.settings);
      setDraft(adminDraftFromSettings(body.settings));
      setPhase('ready');
    } catch (error) {
      if (!alive.current) return;
      setLoadError(errorMessage(error, '读取系统设置失败，请稍后重试'));
      setPhase('load-error');
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const evaluation = evaluateAdminDraft(draft);
  const { errors, input } = evaluation;
  const valid = input !== null;
  const dirty = settings !== null && isAdminDraftDirty(draft, settings);

  const update = (key: keyof Draft, value: string) => {
    setDraft((prev) => ({ ...prev, [key]: value }));
    setSavedNotice(false);
    setSaveError(null);
  };

  const reset = () => {
    if (!settings) return;
    setDraft(adminDraftFromSettings(settings));
    setSaveError(null);
    setSavedNotice(false);
  };

  const submit = async () => {
    const current = evaluateAdminDraft(draft);
    if (!current.input || !dirty || saving || phase !== 'ready' || !settings) return;
    setSaving(true);
    setSaveError(null);
    setSavedNotice(false);
    try {
      // Submit the full 4-decimal values; no round2 here or the server would
      // silently store different settings than the admin typed.
      const body = await saveAdminRatingSettingsRequest(current.input);
      if (!alive.current) return;
      setSettings(body.settings);
      setDraft(adminDraftFromSettings(body.settings));
      setSavedNotice(true);
      onSaved?.(body.settings);
    } catch (error) {
      if (!alive.current) return;
      setSaveError(errorMessage(error, '保存失败，请稍后重试'));
    } finally {
      if (alive.current) setSaving(false);
    }
  };

  const canSave = phase === 'ready' && valid && dirty && !saving;

  return (
    <div className="admin-view">
      <header className="admin-top">
        <button type="button" className="admin-button" onClick={onBack}>
          <Icon name="back" size={16} />
          返回
        </button>

        <div className="admin-heading">
          <h1>
            <Icon name="settings" size={18} />
            系统后台
          </h1>
          <p className="admin-note">仅影响后续结算/邀请码生成，不重算历史数据。</p>
        </div>
      </header>

      {phase === 'loading' && (
        <p className="admin-status" role="status" aria-live="polite">
          正在读取当前设置…
        </p>
      )}

      {phase === 'load-error' && (
        <div className="admin-error" role="alert">
          <span>{loadError ?? '读取系统设置失败，请稍后重试'}</span>
          <button type="button" className="admin-button" onClick={() => void load()}>
            <Icon name="refresh" size={15} />
            重试
          </button>
        </div>
      )}

      {phase === 'ready' && settings && (
        <>
          <section className="admin-summary" aria-label="当前生效规则">
            <div className="admin-summary-head">
              <span className="admin-eyebrow">当前生效</span>
              {dirty && <span className="admin-tag">有未保存的修改</span>}
            </div>
            <p className="admin-formula">
              {formatAdminRuleSummary(draft, settings)}
            </p>
            <p className="admin-hint">最近更新：{formatDateTime(settings.updatedAt)}</p>
          </section>

          <form
            className="admin-form"
            noValidate
            aria-busy={saving}
            onSubmit={(event) => {
              event.preventDefault();
              void submit();
            }}
          >
            <div className="admin-field">
              <div className="admin-field-text">
                <label htmlFor="admin-elo-weight">ELO 权重（%）</label>
                <p className="admin-hint" id="admin-elo-weight-hint">
                  排名对局的 Elo 结算占比，0–100%，最多两位小数；保存时精确折算为 0–1 权重。
                </p>
              </div>
              <div className="admin-field-control">
                <input
                  id="admin-elo-weight"
                  className="admin-input"
                  type="number"
                  inputMode="decimal"
                  min={ELO_MIN}
                  max={ELO_MAX}
                  step={0.01}
                  value={draft.eloPercent}
                  disabled={saving}
                  aria-invalid={errors.eloPercent ? 'true' : 'false'}
                  aria-describedby={
                    errors.eloPercent
                      ? 'admin-elo-weight-hint admin-elo-weight-error'
                      : 'admin-elo-weight-hint'
                  }
                  onChange={(event) => update('eloPercent', event.target.value)}
                />
                {errors.eloPercent && (
                  <p className="admin-field-error" id="admin-elo-weight-error">
                    {errors.eloPercent}
                  </p>
                )}
              </div>
            </div>

            <div className="admin-field">
              <div className="admin-field-text">
                <label htmlFor="admin-first-place-bonus">第一名加分（rating）</label>
                <p className="admin-hint" id="admin-first-place-bonus-hint">
                  仅 rk1 获得的额外加分，0–10，最多四位小数。
                </p>
              </div>
              <div className="admin-field-control">
                <input
                  id="admin-first-place-bonus"
                  className="admin-input"
                  type="number"
                  inputMode="decimal"
                  min={BONUS_MIN}
                  max={BONUS_MAX}
                  step={0.0001}
                  value={draft.firstPlaceBonus}
                  disabled={saving}
                  aria-invalid={errors.firstPlaceBonus ? 'true' : 'false'}
                  aria-describedby={
                    errors.firstPlaceBonus
                      ? 'admin-first-place-bonus-hint admin-first-place-bonus-error'
                      : 'admin-first-place-bonus-hint'
                  }
                  onChange={(event) => update('firstPlaceBonus', event.target.value)}
                />
                {errors.firstPlaceBonus && (
                  <p className="admin-field-error" id="admin-first-place-bonus-error">
                    {errors.firstPlaceBonus}
                  </p>
                )}
              </div>
            </div>

            <div className="admin-field">
              <div className="admin-field-text">
                <label htmlFor="admin-invite-price">邀请码价格（rating）</label>
                <p className="admin-hint" id="admin-invite-price-hint">
                  生成一个普通邀请码消耗的 rating，0–10，最多四位小数。
                </p>
              </div>
              <div className="admin-field-control">
                <input
                  id="admin-invite-price"
                  className="admin-input"
                  type="number"
                  inputMode="decimal"
                  min={PRICE_MIN}
                  max={PRICE_MAX}
                  step={0.0001}
                  value={draft.invitePrice}
                  disabled={saving}
                  aria-invalid={errors.invitePrice ? 'true' : 'false'}
                  aria-describedby={
                    errors.invitePrice
                      ? 'admin-invite-price-hint admin-invite-price-error'
                      : 'admin-invite-price-hint'
                  }
                  onChange={(event) => update('invitePrice', event.target.value)}
                />
                {errors.invitePrice && (
                  <p className="admin-field-error" id="admin-invite-price-error">
                    {errors.invitePrice}
                  </p>
                )}
              </div>
            </div>

            <div className="admin-actions">
              <button type="submit" className="admin-button is-primary" disabled={!canSave}>
                {saving ? '保存中…' : '保存'}
              </button>
              <button
                type="button"
                className="admin-button"
                onClick={reset}
                disabled={!dirty || saving}
              >
                还原
              </button>

              {savedNotice && (
                <span className="admin-saved" role="status" aria-live="polite">
                  <Icon name="check" size={15} />
                  已保存，仅对后续结算与邀请码生成生效
                </span>
              )}
            </div>

            {saveError && (
              <div className="admin-error" role="alert">
                <span>{saveError}</span>
                <button
                  type="button"
                  className="admin-button"
                  onClick={() => void submit()}
                  disabled={!canSave}
                >
                  <Icon name="refresh" size={15} />
                  重试保存
                </button>
              </div>
            )}
          </form>
        </>
      )}
    </div>
  );
}
