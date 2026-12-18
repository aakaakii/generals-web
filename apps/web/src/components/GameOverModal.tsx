import { useEffect, useRef } from 'react';
import type { GamePlayer } from '@generals/game-core';
import type { GameEndedState } from '../store.js';
import { nextDialogFocusIndex } from './dialogFocus.js';
import { Icon } from './Icon.js';

interface GameOverModalProps {
  ended: GameEndedState;
  players: GamePlayer[];
  localPlayerId: number | null;
  /** Dismiss the result card and keep watching the full map. */
  onSpectate: () => void;
  onBack: () => void;
}

function reasonLabel(reason: string): string {
  switch (reason) {
    case 'lastPlayerStanding':
      return '最后存活的指挥官';
    case 'noPlayers':
      return '地图上已无指挥官';
    case 'allDisconnected':
      return '所有指挥官均已断线';
    case 'reconnect':
      return '对局结束';
    default:
      return '对局结束';
  }
}

export function GameOverModal({
  ended,
  players,
  localPlayerId,
  onSpectate,
  onBack,
}: GameOverModalProps) {
  const winner = players.find((player) => player.id === ended.winnerId);
  const isWinner = ended.winnerId !== null && ended.winnerId === localPlayerId;
  const title = isWinner ? '胜利' : '对局结束';
  const primaryRef = useRef<HTMLButtonElement>(null);
  const secondaryRef = useRef<HTMLButtonElement>(null);
  const onSpectateRef = useRef(onSpectate);
  onSpectateRef.current = onSpectate;

  // Dialog focus management: focus the primary action as soon as the result
  // card opens, keep Tab / Shift+Tab cycling between its two buttons, and
  // treat Escape as the non-destructive "继续旁观". On close, return focus to
  // the element that opened it when that element still exists; GameView then
  // moves focus onto the spectator strip after "继续旁观".
  useEffect(() => {
    const previous = document.activeElement;
    const previousElement = previous instanceof HTMLElement ? previous : null;
    primaryRef.current?.focus({ preventScroll: true });

    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.isComposing) return;
      if (event.key === 'Escape') {
        event.preventDefault();
        event.stopPropagation();
        onSpectateRef.current();
        return;
      }
      if (event.key !== 'Tab') return;
      const buttons = [primaryRef.current, secondaryRef.current].filter(
        (button): button is HTMLButtonElement => button !== null,
      );
      if (buttons.length === 0) return;
      event.preventDefault();
      event.stopPropagation();
      const currentIndex = buttons.findIndex((button) => button === document.activeElement);
      const nextIndex = nextDialogFocusIndex(currentIndex, event.shiftKey, buttons.length);
      buttons[nextIndex]?.focus({ preventScroll: true });
    };

    document.addEventListener('keydown', handleKeyDown, true);
    return () => {
      document.removeEventListener('keydown', handleKeyDown, true);
      if (
        previousElement
        && previousElement.isConnected
        && previousElement !== document.body
        && previousElement !== document.documentElement
      ) {
        previousElement.focus({ preventScroll: true });
      }
    };
  }, []);

  return (
    <div className="modal-backdrop game-result-backdrop">
      <div
        className="game-over-card game-over-result glass-card"
        role="dialog"
        aria-modal="true"
        aria-labelledby="game-result-title"
      >
        <div className={`trophy-orb ${isWinner ? 'winner' : ''}`}>
          <Icon name="trophy" size={34} />
        </div>
        <span className="eyebrow">对局结果 · 回合 {ended.tick}</span>
        <h2 id="game-result-title">{title}</h2>
        {winner ? (
          <div className="winner-line">
            <span className="winner-dot" style={{ background: winner.color }} />
            <strong>{winner.nickname}</strong>
            <span>掌控了信号</span>
          </div>
        ) : (
          <p className="winner-empty">没有指挥官保有领地。</p>
        )}
        <p className="end-reason">{reasonLabel(ended.reason)}</p>
        <div className="game-over-actions">
          <button
            ref={primaryRef}
            type="button"
            className="primary-button large game-over-spectate"
            onClick={onSpectate}
          >
            继续旁观
          </button>
          <button ref={secondaryRef} type="button" className="game-over-secondary" onClick={onBack}>
            返回大厅
          </button>
        </div>
        <p className="game-over-spectate-hint">关闭结果卡后保留全图视角，可继续巡视战场。</p>
      </div>
    </div>
  );
}
