import { useMemo, type CSSProperties, type KeyboardEvent as ReactKeyboardEvent } from 'react';
import type {
  MatchRankingEntry,
  ReplayTimelineEntry,
  ReplayTimelineKind,
} from '@generals/protocol';
import { formatRatingDelta } from './ratingColors.js';
import { PlayerLabel } from './PlayerLabel.js';

export interface ReplayTimelinePlayer {
  id: number;
  nickname: string;
  rating?: number;
  color?: string;
}

export interface ReplayTimelineProps {
  entries: readonly ReplayTimelineEntry[];
  players: readonly ReplayTimelinePlayer[];
  selectedSnapshotId: string | null;
  onSelect: (snapshotId: string) => void;
  /** Optional exit affordance; GameView uses it for “返回实时 / 终局”. */
  onClearSelection?: () => void;
  ended?: boolean;
  loadingSnapshotId?: string | null;
  ranking?: readonly MatchRankingEntry[];
  rated?: boolean;
}

export interface ReplayTimelineGroup {
  snapshotId: string;
  tick: number;
  kind: ReplayTimelineKind;
  entries: ReplayTimelineEntry[];
}

/**
 * Group entries that share one server snapshot. The server deliberately uses
 * one pre-tick snapshot for every player eliminated during the same tick, so
 * they become parallel casualties under one auditable timeline node. Distinct
 * snapshots at the same tick stay adjacent in the sorted list.
 */
export function groupReplayTimeline(
  entries: readonly ReplayTimelineEntry[],
): ReplayTimelineGroup[] {
  const groups = new Map<string, ReplayTimelineGroup>();
  for (const entry of entries) {
    const key = `${entry.kind}:${entry.snapshotId}`;
    const existing = groups.get(key);
    if (existing) {
      existing.entries.push(entry);
      continue;
    }
    groups.set(key, {
      snapshotId: entry.snapshotId,
      tick: entry.tick,
      kind: entry.kind,
      entries: [entry],
    });
  }
  return [...groups.values()].sort((left, right) => {
    if (left.kind === 'final' && right.kind === 'final') return 0;
    if (left.kind === 'final') return 1;
    if (right.kind === 'final') return -1;
    return left.tick - right.tick;
  });
}

export function replayReasonLabel(
  reason: string | undefined,
  kind: ReplayTimelineKind,
): string {
  switch (reason) {
    case 'throneCaptured':
      return '王城被攻占';
    case 'territoryLost':
      return '失去最后领地';
    case 'disconnected':
      return '断线淘汰';
    case 'lastPlayerStanding':
      return '最后存活的指挥官';
    case 'noPlayers':
      return '地图上已无指挥官';
    case 'allDisconnected':
      return '所有指挥官均已断线';
    case 'reconnect':
    case 'ended':
      return '对局结束';
    default:
      return reason?.trim() ? reason : kind === 'final' ? '对局结束' : '淘汰';
  }
}

/** Keep Space/Enter on a focused control from becoming the board's Space shortcut. */
function keepActivationKeys(event: ReactKeyboardEvent<HTMLButtonElement>): void {
  if (event.key === ' ' || event.key === 'Enter') event.stopPropagation();
}

function PlayerIdentity({
  player,
  fallback,
}: {
  player: ReplayTimelinePlayer | undefined;
  fallback: string;
}) {
  const name = player?.nickname.trim() || fallback;
  if (player && typeof player.rating === 'number') {
    return <PlayerLabel username={name} rating={player.rating} size="xs" />;
  }
  return (
    <span
      className="replay-player-plain"
      style={player?.color ? ({ color: player.color } as CSSProperties) : undefined}
    >
      {name}
    </span>
  );
}

function deltaTone(delta: number): string {
  if (delta > 0) return 'is-up';
  if (delta < 0) return 'is-down';
  return 'is-even';
}

export function ReplayTimeline({
  entries,
  players,
  selectedSnapshotId,
  onSelect,
  onClearSelection,
  ended = false,
  loadingSnapshotId = null,
  ranking = [],
  rated = true,
}: ReplayTimelineProps) {
  const groups = useMemo(() => groupReplayTimeline(entries), [entries]);
  const playerById = useMemo(
    () => new Map(players.map((player) => [player.id, player])),
    [players],
  );
  const selectedGroup = selectedSnapshotId
    ? groups.find((group) => group.snapshotId === selectedSnapshotId)
    : undefined;
  const loadingTick = loadingSnapshotId
    ? groups.find((group) => group.snapshotId === loadingSnapshotId)?.tick
    : undefined;

  return (
    <section className="replay-timeline" aria-label="复盘时间轴">
      <header className="replay-timeline-head">
        <div className="replay-timeline-title">
          <span className="replay-timeline-mark" aria-hidden="true" />
          <strong>复盘时间轴</strong>
          {groups.length > 0 && (
            <span className="replay-timeline-count">{groups.length}</span>
          )}
          {ended && (
            <span className={`replay-mode-chip ${rated ? 'is-rated' : 'is-casual'}`}>
              <i aria-hidden="true" />
              {rated ? '计分' : '休闲'}
            </span>
          )}
        </div>
        {selectedSnapshotId && onClearSelection ? (
          <button
            type="button"
            className="replay-return-button"
            onClick={onClearSelection}
            onKeyDown={keepActivationKeys}
          >
            {ended ? '返回终局' : '返回实时'}
          </button>
        ) : (
          <span className="replay-timeline-hint">只读回看</span>
        )}
      </header>

      {loadingSnapshotId && (
        <div className="replay-timeline-loading" role="status" aria-live="polite">
          <span className="replay-loading-pip" aria-hidden="true" />
          正在读取{typeof loadingTick === 'number' ? `第 ${loadingTick} 回合` : ''}快照…
        </div>
      )}

      <div className="replay-timeline-scroll">
        {groups.length === 0 ? (
          <div className="replay-timeline-empty">
            <strong>暂无复盘节点</strong>
            <span>有玩家王城被攻占时，会在这里保留前一刻的全图快照。</span>
          </div>
        ) : (
          <div className="replay-timeline-list">
            {groups.map((group) => {
              const selected = group.snapshotId === selectedSnapshotId;
              const loading = group.snapshotId === loadingSnapshotId;
              if (group.kind === 'final') {
                const entry = group.entries[0];
                const winner = entry.playerId === null
                  ? undefined
                  : playerById.get(entry.playerId);
                const rankingRows = ranking.length > 0 ? ranking : [];
                return (
                  <button
                    key={`${group.kind}:${group.snapshotId}`}
                    type="button"
                    className={`replay-entry replay-entry-final ${selected ? 'is-selected' : ''}`}
                    aria-pressed={selected}
                    aria-busy={loading}
                    onClick={() => onSelect(group.snapshotId)}
                    onKeyDown={keepActivationKeys}
                  >
                    <span className="replay-entry-top">
                      <span className="replay-kind-tag replay-kind-final">终局</span>
                      <span className="replay-tick">回合 {entry.tick}</span>
                      {loading && <span className="replay-inline-loading">读取中</span>}
                    </span>
                    <span className="replay-final-winner">
                      {winner ? (
                        <>
                          <PlayerIdentity
                            player={winner}
                            fallback={`玩家 ${entry.playerId ?? '?'}`}
                          />
                          <span className="replay-final-winner-copy">获胜</span>
                        </>
                      ) : (
                        <span className="replay-player-plain">无人获胜</span>
                      )}
                    </span>
                    <span className="replay-final-meta">
                      {replayReasonLabel(entry.reason, 'final')}
                      <span aria-hidden="true">·</span>
                      击杀 {entry.kills ?? 0}
                    </span>
                    {rankingRows.length > 0 && (
                      <span className="replay-final-ranking" aria-label="终局排名">
                        {rankingRows.map((row) => (
                          <span
                            className="replay-ranking-row"
                            key={`${row.playerId}:${row.rank}`}
                          >
                            <span className="replay-ranking-rank">{row.rank}</span>
                            <PlayerLabel
                              username={row.username}
                              rating={row.ratingAfter}
                              size="xs"
                            />
                            <span className="replay-ranking-kills">{row.kills} 杀</span>
                            <span
                              className={`replay-ranking-delta ${rated ? deltaTone(row.ratingDelta) : 'is-unrated'}`}
                            >
                              {rated ? formatRatingDelta(row.ratingDelta) : '不计分'}
                            </span>
                          </span>
                        ))}
                      </span>
                    )}
                  </button>
                );
              }

              return (
                <button
                  key={`${group.kind}:${group.snapshotId}`}
                  type="button"
                  className={`replay-entry replay-entry-elimination ${selected ? 'is-selected' : ''}`}
                  aria-pressed={selected}
                  aria-busy={loading}
                  onClick={() => onSelect(group.snapshotId)}
                  onKeyDown={keepActivationKeys}
                >
                  <span className="replay-entry-top">
                    <span className="replay-kind-tag replay-kind-elimination">淘汰</span>
                    <span className="replay-tick">回合 {group.tick}</span>
                    {group.entries.length > 1 && (
                      <span className="replay-group-count">{group.entries.length} 人同回合</span>
                    )}
                    {loading && <span className="replay-inline-loading">读取中</span>}
                  </span>
                  <span className="replay-casualties">
                    {group.entries.map((entry, index) => {
                      const victim = entry.playerId === null
                        ? undefined
                        : playerById.get(entry.playerId);
                      const killer = entry.killerId == null
                        ? undefined
                        : playerById.get(entry.killerId);
                      const deathTick = entry.deathTick ?? entry.tick;
                      return (
                        <span
                          className="replay-casualty"
                          key={`${entry.playerId ?? 'unknown'}:${index}`}
                        >
                          <span
                            className="replay-casualty-mark"
                            style={{
                              '--replay-player-color': victim?.color ?? '#7e94b6',
                            } as CSSProperties}
                            aria-hidden="true"
                          />
                          <span className="replay-casualty-body">
                            <PlayerIdentity
                              player={victim}
                              fallback={`玩家 ${entry.playerId ?? '?'}`}
                            />
                            <span className="replay-casualty-meta">
                              <span>第 {deathTick} 回合</span>
                              <span>
                                {killer ? `击杀者 ${killer.nickname}` : '无击杀者'}
                              </span>
                              <span>本局击杀 {entry.kills ?? 0}</span>
                              <span>{replayReasonLabel(entry.reason, 'elimination')}</span>
                            </span>
                          </span>
                        </span>
                      );
                    })}
                  </span>
                </button>
              );
            })}
          </div>
        )}
      </div>
    </section>
  );
}
