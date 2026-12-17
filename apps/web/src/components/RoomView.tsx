import { useState } from 'react';
import { useAppStore } from '../store.js';
import { ChatPanel } from './ChatPanel.js';
import { Icon } from './Icon.js';

export function RoomView() {
  const room = useAppStore((state) => state.room);
  const playerId = useAppStore((state) => state.playerId);
  const chat = useAppStore((state) => state.chat);
  const connection = useAppStore((state) => state.connection);
  const setVote = useAppStore((state) => state.setVote);
  const startGame = useAppStore((state) => state.startGame);
  const leaveRoom = useAppStore((state) => state.leaveRoom);
  const sendChat = useAppStore((state) => state.sendChat);
  const [copied, setCopied] = useState(false);

  if (!room) return null;

  const myPlayer = room.players.find((player) => player.id === playerId);
  const myVoted = Boolean(myPlayer?.voted);
  const isHost = room.hostId === playerId;
  const connectedPlayers = room.players.filter((player) => player.connected);
  const votePercent = room.votes.total > 0 ? (room.votes.voted / room.votes.total) * 100 : 0;
  const canForceStart = isHost && room.canStart;

  const copyCode = async () => {
    try {
      await navigator.clipboard.writeText(room.id);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1500);
    } catch {
      setCopied(false);
    }
  };

  return (
    <div className="room-grid">
      <section className="glass-card lobby-panel">
        <div className="room-header">
          <div>
            <span className="eyebrow">等待房间</span>
            <h2>{room.name}</h2>
          </div>
          <div className="room-header-actions">
            <button type="button" className="code-pill" onClick={copyCode} title="复制房间号">
              <span>{room.id}</span>
              <Icon name={copied ? 'spark' : 'copy'} size={16} />
            </button>
            <button type="button" className="ghost-button" onClick={leaveRoom}>
              离开
            </button>
          </div>
        </div>

        <div className="room-meta-row">
          <span className="chip">{connectedPlayers.length}/{room.maxPlayers} 人</span>
          <span className="chip">{room.tickMs} 毫秒/回合</span>
          <span className="chip">房主 {room.players.find((p) => p.isHost)?.nickname ?? '—'}</span>
        </div>

        <div className="players-grid">
          {room.players.map((player) => (
            <div key={player.id} className={`player-card ${!player.connected ? 'offline' : ''}`}>
              <div className="player-avatar" style={{ background: player.color }}>
                {player.nickname.slice(0, 1).toUpperCase()}
              </div>
              <div className="player-info">
                <div className="player-name-row">
                  <strong>{player.nickname}</strong>
                  {player.isHost && (
                    <span className="mini-badge host-badge">
                      <Icon name="crown" size={12} />
                      房主
                    </span>
                  )}
                </div>
                <span className="player-status">
                  {player.connected ? '已连接' : '重连中...'}
                </span>
              </div>
              <span className={`vote-mark ${player.voted ? 'voted' : ''}`}>
                {player.voted ? '已准备' : '等待'}
              </span>
            </div>
          ))}
        </div>

        <div className="vote-panel">
          <div className="vote-header">
            <div>
              <span className="eyebrow">开局投票</span>
              <h3>
                {room.votes.voted}/{room.votes.total} 已准备
              </h3>
            </div>
            <span className="vote-big">{Math.round(votePercent)}%</span>
          </div>
          <div className="progress-track">
            <div className="progress-fill" style={{ width: `${votePercent}%` }} />
          </div>
          <p className="vote-hint">
            {room.votes.total < 2
              ? '至少邀请一名好友，才能开始对局。'
              : room.votes.voted === room.votes.total
                ? '所有指挥官已准备，正在启动对局...'
                : '所有在线玩家都投票后，对局才会开始。'}
          </p>
          <div className="vote-actions">
            <button
              type="button"
              className={myVoted ? 'ghost-button large' : 'primary-button large'}
              onClick={() => setVote(!myVoted)}
              disabled={connection !== 'open'}
            >
              {myVoted ? '取消投票' : '投票开局'}
            </button>
            {isHost && (
              <button
                type="button"
                className="secondary-button large"
                onClick={startGame}
                disabled={!canForceStart || connection !== 'open'}
                title={
                  canForceStart
                    ? '开始对局'
                    : room.votes.total < 2
                      ? '至少需要两名玩家'
                      : '需要所有玩家先投票'
                }
              >
                开始对局
              </button>
            )}
          </div>
        </div>
      </section>

      <section className="glass-card chat-card">
        <ChatPanel messages={chat} currentPlayerId={playerId} onSend={sendChat} />
      </section>
    </div>
  );
}
