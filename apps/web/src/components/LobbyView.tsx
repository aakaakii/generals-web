import { useState, type FormEvent } from 'react';
import { useAppStore } from '../store.js';
import { Icon } from './Icon.js';

export function LobbyView() {
  const rooms = useAppStore((state) => state.rooms);
  const connection = useAppStore((state) => state.connection);
  const refreshRooms = useAppStore((state) => state.refreshRooms);
  const createRoom = useAppStore((state) => state.createRoom);
  const joinRoom = useAppStore((state) => state.joinRoom);

  const [roomName, setRoomName] = useState('迷雾指挥部');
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
        <div className="hero-copy">
          <span className="eyebrow">迷雾信号 / 01</span>
          <h1>
            掌控迷雾，
            <br />
            守住信号。
          </h1>
          <p>
            快节奏多人在线将军对战。读懂地图，扩张领地，击败所有对手。
          </p>
          <div className="hero-chips">
            <span className="chip">5 Hz 模拟</span>
            <span className="chip">50 × 50 棋盘</span>
            <span className="chip">最多 8 人</span>
          </div>
        </div>
      </section>

      <section className="glass-card rooms-card">
        <div className="panel-heading">
          <div>
            <span className="eyebrow">大厅</span>
            <h2>可加入房间</h2>
          </div>
          <button className="icon-button" onClick={refreshRooms} title="刷新房间" aria-label="刷新房间" type="button">
            <Icon name="refresh" size={18} />
          </button>
        </div>

        <div className="room-list">
          {rooms.length === 0 ? (
            <div className="empty-state">
              <div className="empty-icon">
                <Icon name="signal" size={22} />
              </div>
              <strong>暂无可加入的房间</strong>
              <span>创建一个房间，并把房间号分享给好友。</span>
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
              <span className="eyebrow">新建房间</span>
              <h3>创建作战房间</h3>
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
              placeholder="迷雾指挥部"
            />
            <button type="submit" className="primary-button" disabled={connection !== 'open'}>
              创建
            </button>
          </div>
        </form>

        <form className="glass-card action-card" onSubmit={handleJoin}>
          <div className="panel-heading compact-heading">
            <div>
              <span className="eyebrow">邀请码</span>
              <h3>通过房间号加入</h3>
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

        <section className="glass-card status-card">
          <div className="status-line">
            <span className="status-dot" data-state={connection} />
            <div>
              <strong>{connection === 'open' ? '信号已连接' : connection === 'connecting' ? '正在连接中继' : '中继离线'}</strong>
              <span>房间保存在服务器内存中，可随时刷新。</span>
            </div>
          </div>
        </section>
      </aside>
    </div>
  );
}
