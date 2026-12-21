import type { MatchHistoryItem, RoomSummary } from '@generals/protocol';
import { useAppStore } from '../store.js';
import { Icon } from './Icon.js';
import { PlayerLabel } from './PlayerLabel.js';
import { RatingLeaderboard } from './RatingLeaderboard.js';
import { Wordmark } from './Wordmark.js';
import { formatRatingDelta } from './ratingColors.js';
import '../styles/lobby-room.css';

function byRecentStart(a: RoomSummary, b: RoomSummary): number {
  const at = a.startedAt ?? a.createdAt;
  const bt = b.startedAt ?? b.createdAt;
  return bt - at || b.createdAt - a.createdAt || a.id.localeCompare(b.id);
}

function byRecentCreated(a: RoomSummary, b: RoomSummary): number {
  return b.createdAt - a.createdAt || a.id.localeCompare(b.id);
}

function pad2(value: number): string {
  return String(value).padStart(2, '0');
}

function formatMatchDuration(ms: number): string {
  if (!Number.isFinite(ms) || ms <= 0) return '0:00';
  const total = Math.round(ms / 1000);
  const hours = Math.floor(total / 3600);
  const minutes = Math.floor((total % 3600) / 60);
  const seconds = total % 60;
  return hours > 0
    ? `${hours}:${pad2(minutes)}:${pad2(seconds)}`
    : `${minutes}:${pad2(seconds)}`;
}

function LobbyRoomRow({
  room,
  connection,
  onOpen,
}: {
  room: RoomSummary;
  connection: 'connecting' | 'open' | 'closed';
  onOpen: (room: RoomSummary) => void;
}) {
  const playing = room.phase === 'playing';
  return (
    <button
      type="button"
      className={`room-row lobby-room-row ${playing ? 'lobby-room-playing' : 'lobby-room-waiting'}`}
      onClick={() => onOpen(room)}
      disabled={connection !== 'open'}
      aria-label={`${playing ? '旁观' : '加入'}房间 ${room.id}`}
    >
      <span className="room-code">[{room.id}]</span>
      <span className="lobby-room-players">
        {room.players.map((player) => (
          <span className="lobby-room-player" key={player.id}>
            <PlayerLabel username={player.username} rating={player.rating} size="xs" />
          </span>
        ))}
      </span>
      <span className="lobby-room-tail">
        <span className={`lobby-rated-tag ${room.rated ? 'is-rated' : 'is-casual'}`}>
          {room.rated ? '计分' : '休闲'}
        </span>
        <span className="lobby-room-action">{playing ? '旁观' : '加入'}</span>
        <Icon name="arrow" size={16} />
      </span>
    </button>
  );
}

function RoomGroup({
  title,
  tone,
  rooms,
  emptyText,
  connection,
  onOpen,
}: {
  title: string;
  tone: 'playing' | 'waiting';
  rooms: RoomSummary[];
  emptyText: string;
  connection: 'connecting' | 'open' | 'closed';
  onOpen: (room: RoomSummary) => void;
}) {
  return (
    <section className={`lobby-room-group lobby-room-group-${tone}`} aria-label={title}>
      <div className="lobby-room-group-head">
        <span className="lobby-room-group-title">
          <i className={`lobby-group-dot is-${tone}`} aria-hidden="true" />
          <h3>{title}</h3>
        </span>
        <span className="lobby-group-count">{rooms.length}</span>
      </div>
      {rooms.length === 0 ? (
        <p className="lobby-group-empty">{emptyText}</p>
      ) : (
        <div className="lobby-room-group-list">
          {rooms.map((room) => (
            <LobbyRoomRow
              key={room.id}
              room={room}
              connection={connection}
              onOpen={onOpen}
            />
          ))}
        </div>
      )}
    </section>
  );
}

function EndedMatchRow({
  match,
  myId,
  onOpenProfile,
}: {
  match: MatchHistoryItem;
  myId: number | null;
  onOpenProfile?: (userId: number) => void;
}) {
  const participants = [...match.participants].sort(
    (a, b) => a.rank - b.rank || a.userId - b.userId,
  );
  const roomLabel = match.roomId ?? match.id.slice(0, 4).toUpperCase();
  return (
    <article className="lobby-ended-match" aria-label={`已结束对局 ${roomLabel}`}>
      <div className="lobby-ended-head">
        <span className="room-code">[{roomLabel}]</span>
        <span className="lobby-ended-map">{match.mapName ?? '随机地图'}</span>
        <span className={`lobby-rated-tag ${match.rated ? 'is-rated' : 'is-casual'}`}>
          {match.rated ? '计分' : '休闲'}
        </span>
        <span className="lobby-ended-time">{formatMatchDuration(match.durationMs)}</span>
      </div>
      <div className="lobby-ended-players">
        {participants.map((participant) => {
          // 大厅历史没有“页面主人”，只标出当前登录用户自己。
          const isSelf = myId !== null && participant.userId === myId;
          const label = (
            <PlayerLabel
              username={participant.username}
              rating={participant.ratingAfter}
              banned={participant.banned}
              size="xs"
            />
          );
          return (
            <div className="lobby-ended-player" key={participant.userId}>
              <span
                className={`lobby-ended-rank${isSelf ? ' is-self' : ''}`}
                title={isSelf ? '你' : undefined}
                aria-label={isSelf ? `rk${participant.rank}，你` : undefined}
              >
                rk{participant.rank}
                {isSelf && (
                  <span className="lobby-ended-rank-you" aria-hidden="true">
                    你
                  </span>
                )}
              </span>
              {onOpenProfile ? (
                <button
                  type="button"
                  className="lobby-ended-player-button"
                  onClick={() => onOpenProfile(participant.userId)}
                  aria-label={`查看 ${participant.username} 的主页`}
                >
                  {label}
                </button>
              ) : (
                label
              )}
              {match.rated && (
                <span
                  className={`lobby-ended-delta ${
                    participant.ratingDelta > 0
                      ? 'is-up'
                      : participant.ratingDelta < 0
                        ? 'is-down'
                        : 'is-flat'
                  }`.trim()}
                >
                  {formatRatingDelta(participant.ratingDelta)}
                </span>
              )}
            </div>
          );
        })}
      </div>
    </article>
  );
}

function EndedRoomGroup({
  matches,
  total,
  hasMore,
  loading,
  error,
  onLoadMore,
  myId,
  onOpenProfile,
}: {
  matches: MatchHistoryItem[];
  total: number;
  hasMore: boolean;
  loading: boolean;
  error: string | null;
  onLoadMore: () => void;
  myId: number | null;
  onOpenProfile?: (userId: number) => void;
}) {
  return (
    <section className="lobby-room-group lobby-room-group-ended" aria-label="已结束">
      <div className="lobby-room-group-head">
        <span className="lobby-room-group-title">
          <i className="lobby-group-dot is-ended" aria-hidden="true" />
          <h3>已结束</h3>
        </span>
        <span className="lobby-group-count">{hasMore ? `${matches.length} / ${Math.max(total, matches.length)}` : Math.max(total, matches.length)}</span>
      </div>
      {matches.length === 0 ? (
        <p className="lobby-group-empty">还没有已结束的对局。</p>
      ) : (
        <div className="lobby-ended-list">
          {matches.map((match) => (
            <EndedMatchRow
              key={match.id}
              match={match}
              myId={myId}
              onOpenProfile={onOpenProfile}
            />
          ))}
        </div>
      )}
      {hasMore && (
        <button
          type="button"
          className="lobby-ended-more"
          onClick={onLoadMore}
          disabled={loading}
        >
          {loading ? '加载中…' : '加载更多'}
        </button>
      )}
      {error && (
        <p className="lobby-ended-error" role="alert">
          {error}
        </p>
      )}
    </section>
  );
}

export interface LobbyViewProps {
  onOpenProfile?: (userId: number) => void;
}

export function LobbyView({ onOpenProfile }: LobbyViewProps = {}) {
  const rooms = useAppStore((state) => state.rooms);
  const endedMatches = useAppStore((state) => state.endedMatches);
  const endedMatchesTotal = useAppStore((state) => state.endedMatchesTotal);
  const endedMatchesHasMore = useAppStore((state) => state.endedMatchesHasMore);
  const endedMatchesLoading = useAppStore((state) => state.endedMatchesLoading);
  const endedMatchesError = useAppStore((state) => state.endedMatchesError);
  const loadMoreEndedMatches = useAppStore((state) => state.loadMoreEndedMatches);
  const connection = useAppStore((state) => state.connection);
  const createRoom = useAppStore((state) => state.createRoom);
  const joinRoom = useAppStore((state) => state.joinRoom);
  const watchRoom = useAppStore((state) => state.watchRoom);
  const myId = useAppStore((state) => state.profile?.id ?? null);

  const playingRooms = rooms.filter((room) => room.phase === 'playing').sort(byRecentStart);
  const waitingRooms = rooms.filter((room) => room.phase === 'waiting').sort(byRecentCreated);

  const openRoom = (room: RoomSummary) => {
    if (room.phase === 'playing') watchRoom(room.id);
    else joinRoom(room.id);
  };

  return (
    <div className="dashboard-grid lobby-dashboard">
      <section className="glass-card rooms-card" aria-label="房间列表">
        <div className="panel-heading lobby-rooms-heading">
          <div>
            <span className="eyebrow">实时大厅</span>
            <h2>房间</h2>
          </div>
          <div className="heading-actions">
            <button
              className="primary-button compact lobby-create-button"
              type="button"
              onClick={createRoom}
              disabled={connection !== 'open'}
              title="创建等待房间"
            >
              <Icon name="plus" size={15} />
              创建房间
            </button>
          </div>
        </div>

        <div className="lobby-room-groups" aria-live="polite">
          <RoomGroup
            title="正在进行的游戏"
            tone="playing"
            rooms={playingRooms}
            emptyText="暂无进行中的游戏。"
            connection={connection}
            onOpen={openRoom}
          />
          <RoomGroup
            title="等待中"
            tone="waiting"
            rooms={waitingRooms}
            emptyText="暂无等待中的房间，点右上角创建一个。"
            connection={connection}
            onOpen={openRoom}
          />
          <EndedRoomGroup
            matches={endedMatches}
            total={endedMatchesTotal}
            hasMore={endedMatchesHasMore}
            loading={endedMatchesLoading}
            error={endedMatchesError}
            myId={myId}
            onOpenProfile={onOpenProfile}
            onLoadMore={() => {
              void loadMoreEndedMatches();
            }}
          />
        </div>
      </section>

      <div className="lobby-side">
        <section className="glass-card hero-card">
          <Wordmark />
        </section>
        <RatingLeaderboard onOpenProfile={onOpenProfile} />
      </div>
    </div>
  );
}
