import type { RoomSummary } from '@generals/protocol';
import { useAppStore } from '../store.js';
import { Icon } from './Icon.js';
import { PlayerLabel } from './PlayerLabel.js';
import { RatingLeaderboard } from './RatingLeaderboard.js';
import { Wordmark } from './Wordmark.js';
import '../styles/lobby-room.css';

function byRecentStart(a: RoomSummary, b: RoomSummary): number {
  const at = a.startedAt ?? a.createdAt;
  const bt = b.startedAt ?? b.createdAt;
  return bt - at || b.createdAt - a.createdAt || a.id.localeCompare(b.id);
}

function byRecentCreated(a: RoomSummary, b: RoomSummary): number {
  return b.createdAt - a.createdAt || a.id.localeCompare(b.id);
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

export function LobbyView() {
  const rooms = useAppStore((state) => state.rooms);
  const connection = useAppStore((state) => state.connection);
  const createRoom = useAppStore((state) => state.createRoom);
  const joinRoom = useAppStore((state) => state.joinRoom);
  const watchRoom = useAppStore((state) => state.watchRoom);

  const playingRooms = rooms.filter((room) => room.phase === 'playing').sort(byRecentStart);
  const waitingRooms = rooms.filter((room) => room.phase === 'waiting').sort(byRecentCreated);

  const openRoom = (room: RoomSummary) => {
    if (room.phase === 'playing') watchRoom(room.id);
    else joinRoom(room.id);
  };

  return (
    <div className="dashboard-grid lobby-dashboard">
      <section className="glass-card hero-card">
        <Wordmark />
      </section>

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
        </div>
      </section>

      <RatingLeaderboard />
    </div>
  );
}
