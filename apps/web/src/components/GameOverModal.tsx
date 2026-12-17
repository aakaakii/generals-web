import type { GamePlayer } from '@generals/game-core';
import type { GameEndedState } from '../store.js';
import { Icon } from './Icon.js';

interface GameOverModalProps {
  ended: GameEndedState;
  players: GamePlayer[];
  localPlayerId: number | null;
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

export function GameOverModal({ ended, players, localPlayerId, onBack }: GameOverModalProps) {
  const winner = players.find((player) => player.id === ended.winnerId);
  const isWinner = ended.winnerId !== null && ended.winnerId === localPlayerId;
  const title = isWinner ? '胜利' : ended.winnerId ? '对局结束' : '信号中断';

  return (
    <div className="modal-backdrop">
      <div className="game-over-card glass-card">
        <div className={`trophy-orb ${isWinner ? 'winner' : ''}`}>
          <Icon name="trophy" size={34} />
        </div>
        <span className="eyebrow">对局结果 · 回合 {ended.tick}</span>
        <h2>{title}</h2>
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
        <button type="button" className="primary-button large" onClick={onBack}>
          返回大厅
        </button>
      </div>
    </div>
  );
}
