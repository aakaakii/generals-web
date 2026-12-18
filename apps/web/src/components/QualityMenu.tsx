import { useEffect, useId, useRef } from 'react';
import { useQualityStore, type QualityLevel } from '../quality.js';
import { Icon } from './Icon.js';

export type QualityMenuVariant = 'topbar' | 'editor' | 'game';

const OPTIONS: Array<{ value: QualityLevel; label: string; detail: string }> = [
  { value: 'standard', label: '标准', detail: '完整渲染与动效' },
  { value: 'low', label: '低画质', detail: '降分辨率并关闭泛光/粒子' },
];

/**
 * Shared gear control for every desktop surface. It only owns a two-stop
 * global preference: standard (default) or low quality. The menu state lives
 * in the shared store so the game board can suspend shortcuts while open.
 */
export function QualityMenu({ variant = 'topbar' }: { variant?: QualityMenuVariant }) {
  const quality = useQualityStore((state) => state.quality);
  const open = useQualityStore((state) => state.menuOpen);
  const setQuality = useQualityStore((state) => state.setQuality);
  const setMenuOpen = useQualityStore((state) => state.setMenuOpen);
  const rootRef = useRef<HTMLDivElement>(null);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const menuId = useId();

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

  useEffect(() => () => setMenuOpen(false), [setMenuOpen]);

  return (
    <div className={`quality-menu quality-menu-${variant}`} ref={rootRef}>
      <button
        ref={triggerRef}
        type="button"
        className={`quality-trigger ${open ? 'is-open' : ''}`}
        aria-label="画面设置"
        aria-haspopup="dialog"
        aria-expanded={open}
        aria-controls={menuId}
        title="画面质量设置"
        onClick={() => setMenuOpen(!open)}
        onKeyDown={(event) => {
          if (event.key === 'Escape' && open) {
            event.stopPropagation();
            setMenuOpen(false);
          }
        }}
      >
        <Icon name="settings" size={17} />
        {variant === 'topbar' && <span>画质</span>}
      </button>
      {open && (
        <div
          id={menuId}
          className="quality-popover"
          role="dialog"
          aria-label="画面质量"
        >
          <div className="quality-popover-head">
            <strong>画面质量</strong>
            <span>全局生效，立即应用</span>
          </div>
          <div className="quality-options" role="group" aria-label="选择画面质量">
            {OPTIONS.map((option) => (
              <button
                key={option.value}
                type="button"
                className={`quality-option ${quality === option.value ? 'is-active' : ''}`}
                aria-pressed={quality === option.value}
                onClick={() => setQuality(option.value)}
              >
                <span className="quality-option-mark" aria-hidden="true" />
                <span className="quality-option-text">
                  <strong>{option.label}</strong>
                  <small>{option.detail}</small>
                </span>
              </button>
            ))}
          </div>
          <p className="quality-note">
            低画质会降低渲染分辨率、关闭泛光与粒子并减少远景标签；地形、迷雾、王城与操作 HUD 保持清晰。
          </p>
        </div>
      )}
    </div>
  );
}
