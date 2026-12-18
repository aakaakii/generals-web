import type { KeyboardEvent as ReactKeyboardEvent, RefObject } from 'react';

interface SpectatorBannerProps {
  /** `eliminated`: knocked out while the match continues. `ended`: match finished. */
  mode: 'eliminated' | 'ended';
  onBack: () => void;
  /** Receives focus after the result card closes, so focus never falls back to body. */
  leaveButtonRef?: RefObject<HTMLButtonElement | null>;
}

function keepActivationKeys(event: ReactKeyboardEvent<HTMLButtonElement>): void {
  // Space/Enter belong to the focused button; keep the board's global Space
  // (recenter) shortcut from swallowing the activation.
  if (event.key === ' ' || event.key === 'Enter') event.stopPropagation();
}

/**
 * Slim strip shown while the board is in full-map spectate, centred by a
 * full-width flex lane so its vertical entrance animation can never disturb
 * the horizontal centring. It never blocks the canvas (pointer events pass
 * through except on its button); the dock/control hints are adapted
 * separately so no troop-order hint or queue count remains on screen.
 */
export function SpectatorBanner({ mode, onBack, leaveButtonRef }: SpectatorBannerProps) {
  const label = mode === 'ended' ? '对局结束 · 旁观中' : '已阵亡 · 旁观中';
  return (
    <div className="game-hud spectator-banner-slot">
      <aside
        className={`spectator-banner spectator-banner-${mode}`}
        aria-label="旁观状态"
      >
        <span className="spectator-banner-pip" aria-hidden="true" />
        <strong className="spectator-banner-label">{label}</strong>
        <span className="spectator-banner-hint">
          点击或方向键巡视焦点
          <span className="spectator-banner-keys"> · C 回焦点 · 滚轮缩放</span>
        </span>
        <button
          ref={leaveButtonRef}
          type="button"
          className="spectator-banner-leave"
          onClick={onBack}
          onKeyDown={keepActivationKeys}
        >
          返回大厅
        </button>
      </aside>
    </div>
  );
}
