import { useEffect, useId, useRef } from 'react';
import {
  MAX_CONTINUOUS_MOVE_RATE,
  MIN_CONTINUOUS_MOVE_RATE,
  useQualityStore,
  type QualityLevel,
} from '../quality.js';
import { Icon } from './Icon.js';

export type QualityMenuVariant = 'topbar' | 'editor' | 'game';

const OPTIONS: Array<{ value: QualityLevel; label: string; detail: string }> = [
  { value: 'standard', label: '标准', detail: '完整渲染与动效' },
  { value: 'low', label: '低画质', detail: '降分辨率并关闭泛光/粒子' },
];

export interface QualityPopoverProps {
  quality: QualityLevel;
  continuousMoveRate: number;
  onQualityChange: (quality: QualityLevel) => void;
  onRateChange: (rate: number) => void;
  menuId: string;
  rateId: string;
}

/**
 * The popover body, split out as a pure presentational component so its two
 * local-only groups can be rendered and asserted without a DOM. All state and
 * persistence stay in the shared quality store.
 */
export function QualityPopover({
  quality,
  continuousMoveRate,
  onQualityChange,
  onRateChange,
  menuId,
  rateId,
}: QualityPopoverProps) {
  return (
    <div
      id={menuId}
      className="quality-popover"
      role="dialog"
      aria-label="画面与操作"
    >
      <div className="quality-popover-head">
        <strong>画面与操作</strong>
        <span>仅保存在本机浏览器，立即应用</span>
      </div>

      <section className="quality-section" aria-labelledby={`${menuId}-render`}>
        <div className="quality-section-head">
          <span id={`${menuId}-render`}>渲染强度</span>
          <small>本机生效</small>
        </div>
        <div className="quality-options" role="group" aria-label="渲染强度">
          {OPTIONS.map((option) => (
            <button
              key={option.value}
              type="button"
              className={`quality-option ${quality === option.value ? 'is-active' : ''}`}
              aria-pressed={quality === option.value}
              onClick={() => onQualityChange(option.value)}
            >
              <span className="quality-option-mark" aria-hidden="true" />
              <span className="quality-option-text">
                <strong>{option.label}</strong>
                <small>{option.detail}</small>
              </span>
            </button>
          ))}
        </div>
      </section>

      <section className="quality-section" aria-labelledby={`${menuId}-move`}>
        <div className="quality-section-head">
          <span id={`${menuId}-move`}>连续移动</span>
          <small>本机生效</small>
        </div>
        <div className="quality-rate">
          <div className="quality-rate-row">
            <label htmlFor={rateId}>按住 IJKL 的连发速度</label>
            <output className="quality-rate-value" htmlFor={rateId}>
              {continuousMoveRate}
              <small> 次/秒</small>
            </output>
          </div>
          <div className="quality-rate-controls">
            <button
              type="button"
              className="quality-rate-step"
              aria-label="减慢连续移动"
              disabled={continuousMoveRate <= MIN_CONTINUOUS_MOVE_RATE}
              onClick={() => onRateChange(continuousMoveRate - 1)}
            >
              −
            </button>
            <input
              id={rateId}
              className="quality-rate-slider"
              type="range"
              min={MIN_CONTINUOUS_MOVE_RATE}
              max={MAX_CONTINUOUS_MOVE_RATE}
              step={1}
              value={continuousMoveRate}
              aria-label="连续移动频率"
              aria-valuetext={`每秒 ${continuousMoveRate} 步`}
              onChange={(event) => onRateChange(Number(event.currentTarget.value))}
            />
            <button
              type="button"
              className="quality-rate-step"
              aria-label="加快连续移动"
              disabled={continuousMoveRate >= MAX_CONTINUOUS_MOVE_RATE}
              onClick={() => onRateChange(continuousMoveRate + 1)}
            >
              +
            </button>
          </div>
          <div className="quality-rate-scale" aria-hidden="true">
            <span>{MIN_CONTINUOUS_MOVE_RATE}</span>
            <span>每秒步数</span>
            <span>{MAX_CONTINUOUS_MOVE_RATE}</span>
          </div>
          <p className="quality-rate-hint">
            按住 I / J / K / L 连发，两轴交替仍保持总速率；按住 Shift 时只移动焦点。
          </p>
        </div>
      </section>

      <p className="quality-note">
        低画质：降低分辨率、关闭泛光与粒子、简化远景；地形、迷雾、王城与操作提示保持清晰。
      </p>
    </div>
  );
}

/**
 * Shared gear control for every desktop surface. It owns two local-only
 * preferences: the two-stop render intensity (standard / low) and the
 * continuous IJKL movement rate (1–50 steps per second, default 10). The menu
 * state lives in the shared store so the game board can suspend shortcuts
 * while it is open.
 */
export function QualityMenu({ variant = 'topbar' }: { variant?: QualityMenuVariant }) {
  const quality = useQualityStore((state) => state.quality);
  const continuousMoveRate = useQualityStore((state) => state.continuousMoveRate);
  const open = useQualityStore((state) => state.menuOpen);
  const setQuality = useQualityStore((state) => state.setQuality);
  const setContinuousMoveRate = useQualityStore((state) => state.setContinuousMoveRate);
  const setMenuOpen = useQualityStore((state) => state.setMenuOpen);
  const rootRef = useRef<HTMLDivElement>(null);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const menuId = useId();
  const rateId = useId();

  useEffect(() => {
    if (!open) return;
    const closeOnOutside = (event: PointerEvent) => {
      if (!rootRef.current?.contains(event.target as Node)) setMenuOpen(false);
    };
    const closeOnEscape = (event: KeyboardEvent) => {
      if (event.key !== 'Escape') return;
      event.preventDefault();
      setMenuOpen(false);
      triggerRef.current?.focus({ preventScroll: true });
    };
    document.addEventListener('pointerdown', closeOnOutside, true);
    document.addEventListener('keydown', closeOnEscape, true);
    return () => {
      document.removeEventListener('pointerdown', closeOnOutside, true);
      document.removeEventListener('keydown', closeOnEscape, true);
    };
  }, [open, setMenuOpen]);

  useEffect(() => {
    if (!open) return;
    // Move keyboard focus into the dialog so a Tab/Enter user immediately
    // lands on the first control instead of staying on the trigger behind it.
    const frame = window.requestAnimationFrame(() => {
      const first = rootRef.current?.querySelector<HTMLElement>(
        '.quality-popover button:not(:disabled), .quality-popover input:not(:disabled)',
      );
      first?.focus({ preventScroll: true });
    });
    return () => window.cancelAnimationFrame(frame);
  }, [open]);

  useEffect(() => () => setMenuOpen(false), [setMenuOpen]);

  return (
    <div className={`quality-menu quality-menu-${variant}`} ref={rootRef}>
      <button
        ref={triggerRef}
        type="button"
        className={`quality-trigger ${open ? 'is-open' : ''}`}
        aria-label="设置"
        aria-haspopup="dialog"
        aria-expanded={open}
        aria-controls={menuId}
        title="画面与操作设置"
        onClick={() => setMenuOpen(!open)}
        onKeyDown={(event) => {
          if (event.key === 'Escape' && open) {
            event.stopPropagation();
            setMenuOpen(false);
          }
        }}
      >
        <Icon name="settings" size={17} />
        {variant === 'topbar' && <span>设置</span>}
      </button>
      {open && (
        <QualityPopover
          quality={quality}
          continuousMoveRate={continuousMoveRate}
          onQualityChange={setQuality}
          onRateChange={setContinuousMoveRate}
          menuId={menuId}
          rateId={rateId}
        />
      )}
    </div>
  );
}
