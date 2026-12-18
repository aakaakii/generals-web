import { useState, type CSSProperties, type FormEvent } from 'react';
import { useAppStore } from '../store.js';
import { Icon } from './Icon.js';

interface LobbyViewProps {
  onOpenEditor: () => void;
}

export function LobbyView({ onOpenEditor }: LobbyViewProps) {
  const rooms = useAppStore((state) => state.rooms);
  const connection = useAppStore((state) => state.connection);
  const refreshRooms = useAppStore((state) => state.refreshRooms);
  const createRoom = useAppStore((state) => state.createRoom);
  const joinRoom = useAppStore((state) => state.joinRoom);

  const [roomName, setRoomName] = useState('新对局');
  const [roomCode, setRoomCode] = useState('');

  const handleCreate = (event: FormEvent) => {
    event.preventDefault();
    createRoom(roomName);
  };

  const handleJoin = (event: FormEvent) => {
    event.preventDefault();
    joinRoom(roomCode);
  };

  return (
    <div className="dashboard-grid">
      <section className="glass-card hero-card">
        <div className="hero-wordmark-stage">
          <h1 className="hero-wordmark" aria-label="GENERALS">
            {Array.from('GENERALS').map((letter, index) => (
              <span
                key={`${letter}-${index}`}
                className="hero-wordmark-letter"
                style={{ '--letter-index': index } as CSSProperties}
                aria-hidden="true"
              >
                {letter}
              </span>
            ))}
          </h1>
        </div>
      </section>

      <section className="glass-card rooms-card">
        <div className="panel-heading">
          <div>
            <h2>房间</h2>
          </div>
          <div className="heading-actions">
            <button
              className="ghost-button compact editor-entry"
              onClick={onOpenEditor}
              title="绘制并发布自定义地图"
              type="button"
            >
              <Icon name="pencil" size={14} />
              地图编辑器
            </button>
            <button className="icon-button" onClick={refreshRooms} title="刷新房间" aria-label="刷新房间" type="button">
              <Icon name="refresh" size={18} />
            </button>
          </div>
        </div>

        <div className="room-list">
          {rooms.length === 0 ? (
            <div className="empty-state">
              <div className="empty-icon">
                <Icon name="signal" size={22} />
              </div>
              <strong>还没有房间</strong>
              <span>创建一个，或输入房间号加入。</span>
            </div>
          ) : (
            rooms.map((room) => (
              <button
                key={room.id}
                type="button"
                className="room-row"
                onClick={() => joinRoom(room.id)}
              >
                <span className="room-code">{room.id}</span>
                <span className="room-main">
                  <strong>{room.name}</strong>
                  <small>
                    房主 {room.hostName} · {room.players}/{room.maxPlayers} 人
                  </small>
                </span>
                <span className={`phase-badge phase-${room.phase}`}>
                  {room.phase === 'waiting' ? '开放' : room.phase}
                </span>
                <Icon name="arrow" size={18} />
              </button>
            ))
          )}
        </div>
      </section>

      <aside className="side-stack">
        <form className="glass-card action-card" onSubmit={handleCreate}>
          <div className="panel-heading compact-heading">
            <div>
              <h3>创建房间</h3>
            </div>
            <span className="round-icon">
              <Icon name="plus" size={18} />
            </span>
          </div>
          <label className="field-label" htmlFor="room-name">
            房间名称
          </label>
          <div className="field-row">
            <input
              id="room-name"
              value={roomName}
              onChange={(event) => setRoomName(event.target.value)}
              maxLength={32}
              placeholder="房间名称"
            />
            <button type="submit" className="primary-button" disabled={connection !== 'open'}>
              创建
            </button>
          </div>
        </form>

        <form className="glass-card action-card" onSubmit={handleJoin}>
          <div className="panel-heading compact-heading">
            <div>
              <h3>加入房间</h3>
            </div>
            <span className="round-icon violet">
              <Icon name="users" size={18} />
            </span>
          </div>
          <label className="field-label" htmlFor="room-code">
            房间号
          </label>
          <div className="field-row">
            <input
              id="room-code"
              value={roomCode}
              onChange={(event) => setRoomCode(event.target.value.toUpperCase())}
              maxLength={8}
              placeholder="ABCD"
              className="code-input"
            />
            <button type="submit" className="secondary-button" disabled={connection !== 'open'}>
              加入
            </button>
          </div>
        </form>
      </aside>
    </div>
  );
}
