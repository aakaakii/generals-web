import { useEffect } from 'react';
import { useAppStore } from '../store.js';
import { Icon } from './Icon.js';
import { PlayerLabel } from './PlayerLabel.js';

function rankLabel(rank: number): string {
  return String(rank).padStart(2, '0');
}

export interface RatingLeaderboardProps {
  onOpenProfile?: (userId: number) => void;
}

export function RatingLeaderboard({ onOpenProfile }: RatingLeaderboardProps = {}) {
  const entries = useAppStore((state) => state.ratingLeaderboard);
  const total = useAppStore((state) => state.ratingLeaderboardTotal);
  const loading = useAppStore((state) => state.ratingLeaderboardLoading);
  const error = useAppStore((state) => state.ratingLeaderboardError);
  const profile = useAppStore((state) => state.profile);
  const refresh = useAppStore((state) => state.refreshRatingLeaderboard);

  useEffect(() => {
    void refresh();
  }, [refresh, profile?.rating]);

  const myId = profile?.id ?? null;
  const count = total > 0 ? total : entries.length;

  return (
    <section
      className="glass-card rating-board-card"
      aria-labelledby="rating-board-title"
      aria-busy={loading}
    >
      <div className="panel-heading rating-board-heading">
        <div>
          <span className="eyebrow">全局天梯</span>
          <h2 id="rating-board-title">Rating 排行榜</h2>
        </div>
        <div className="rating-board-meta">
          <span className="rating-board-count">{count} 位</span>
          <button
            type="button"
            className={`rating-board-refresh ${loading ? 'is-loading' : ''}`.trim()}
            onClick={() => void refresh()}
            disabled={loading}
            aria-label="刷新 rating 排行榜"
            title="刷新排行榜"
          >
            <Icon name="refresh" size={14} />
          </button>
        </div>
      </div>

      {error && entries.length > 0 && (
        <p className="rating-board-stale" role="status">刷新失败，显示上次结果</p>
      )}

      <div className="rating-board-body">
        {entries.length > 0 ? (
          <ol className="rating-board-list" aria-label="全局 rating 排名">
            {entries.map((entry) => {
              const mine = entry.userId === myId;
              return (
                <li
                  key={entry.userId}
                  className={`rating-board-row ${mine ? 'is-me' : ''}`.trim()}
                  aria-current={mine ? 'true' : undefined}
                  title={mine ? '这是你' : undefined}
                >
                  <button
                    type="button"
                    className="rating-board-row-button"
                    onClick={() => onOpenProfile?.(entry.userId)}
                    aria-label={`查看 ${entry.username} 的主页，第 ${entry.rank} 名`}
                  >
                    <span className="rating-board-rank" aria-label={`第 ${entry.rank} 名`}>
                      {rankLabel(entry.rank)}
                    </span>
                    <span className="rating-board-player">
                      <PlayerLabel
                        username={entry.username}
                        rating={entry.rating}
                        size="sm"
                        className="rating-board-player-label"
                      />
                    </span>
                    <span className="rating-board-record">
                      {entry.games > 0 ? `${entry.wins} 胜 / ${entry.games} 场` : '新晋'}
                    </span>
                  </button>
                </li>
              );
            })}
          </ol>
        ) : loading ? (
          <p className="rating-board-state" role="status">正在读取排行榜…</p>
        ) : error ? (
          <div className="rating-board-state" role="status">
            <span>{error}</span>
            <button type="button" className="secondary-button rating-board-retry" onClick={() => void refresh()}>
              重试
            </button>
          </div>
        ) : (
          <div className="rating-board-state">
            <span className="rating-board-state-icon" aria-hidden="true">
              <Icon name="trophy" size={18} />
            </span>
            <span>还没有玩家上榜。</span>
          </div>
        )}
      </div>
    </section>
  );
}