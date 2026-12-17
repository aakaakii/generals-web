import { useEffect, useState } from 'react';
import { useAppStore } from './store.js';
import { GameView } from './components/GameView.js';
import { Icon } from './components/Icon.js';
import { LobbyView } from './components/LobbyView.js';
import { RoomView } from './components/RoomView.js';

function IconRail({ active }: { active: 'lobby' | 'room' | 'game' }) {
  const items = [
    { key: 'lobby', icon: 'grid', label: '大厅' },
    { key: 'room', icon: 'users', label: '房间' },
    { key: 'game', icon: 'play', label: '对局' },
    { key: 'comms', icon: 'chat', label: '通讯' },
    { key: 'rank', icon: 'trophy', label: '排行' },
    { key: 'signal', icon: 'signal', label: '信号' },
    { key: 'settings', icon: 'settings', label: '设置' },
  ];
  return (
    <nav className="icon-rail glass-card" aria-label="主导航">
      <div className="rail-logo">G</div>
      <div className="rail-items">
        {items.map((item) => (
          <button
            key={item.key}
            type="button"
            className={`rail-button ${active === item.key ? 'active' : ''}`}
            title={item.label}
            aria-label={item.label}
          >
            <Icon name={item.icon} size={21} />
          </button>
        ))}
      </div>
      <div className="rail-footer">
        <span className="rail-pulse" />
      </div>
    </nav>
  );
}

export default function App() {
  const init = useAppStore((state) => state.init);
  const connection = useAppStore((state) => state.connection);
  const nickname = useAppStore((state) => state.nickname);
  const setNickname = useAppStore((state) => state.setNickname);
  const room = useAppStore((state) => state.room);
  const error = useAppStore((state) => state.error);
  const clearError = useAppStore((state) => state.clearError);
  const [nicknameDraft, setNicknameDraft] = useState(nickname);

  useEffect(() => {
    init();
  }, [init]);

  useEffect(() => {
    setNicknameDraft(nickname);
  }, [nickname]);

  useEffect(() => {
    if (!error) return;
    const timer = window.setTimeout(() => clearError(), 4200);
    return () => window.clearTimeout(timer);
  }, [error, clearError]);

  const activeView: 'lobby' | 'room' | 'game' = !room ? 'lobby' : room.phase === 'waiting' ? 'room' : 'game';
  const pageTitle = !room ? '大厅' : room.phase === 'waiting' ? `房间 ${room.id}` : '对局进行中';

  const commitNickname = () => {
    const trimmed = nicknameDraft.trim();
    if (trimmed && trimmed !== nickname) setNickname(trimmed);
    else setNicknameDraft(nickname);
  };

  return (
    <div className="app-background">
      <div className="ambient-orb orb-one" />
      <div className="ambient-orb orb-two" />
      <div className="ambient-orb orb-three" />

      <div className="app-shell">
        <IconRail active={activeView} />

        <div className="app-main">
          <header className="topbar glass-card">
            <div className="brand">
              <div className="brand-mark">
                <span />
                <span />
                <span />
              </div>
              <div>
                <span className="eyebrow">迷雾信号</span>
                <h1>迷雾将军</h1>
              </div>
            </div>

            <div className="topbar-center">
              <span className="topbar-section">{pageTitle}</span>
              {room && <span className="topbar-code">{room.id}</span>}
            </div>

            <div className="topbar-actions">
              <div className="nickname-field">
                <span className="nickname-dot" />
                <input
                  value={nicknameDraft}
                  onChange={(event) => setNicknameDraft(event.target.value)}
                  onBlur={commitNickname}
                  onKeyDown={(event) => {
                    if (event.key === 'Enter') event.currentTarget.blur();
                  }}
                  maxLength={24}
                  aria-label="昵称"
                />
              </div>
              <div className="connection-pill" data-state={connection}>
                <span className="status-dot" data-state={connection} />
                {connection === 'open' ? '在线' : connection === 'connecting' ? '连接中' : '离线'}
              </div>
            </div>
          </header>

          {error && (
            <div className="toast error-toast" role="alert">
              <span>{error}</span>
              <button type="button" onClick={clearError} aria-label="关闭错误提示">
                ×
              </button>
            </div>
          )}

          <main className="content-area">
            {activeView === 'lobby' && <LobbyView />}
            {activeView === 'room' && <RoomView />}
            {activeView === 'game' && <GameView />}
          </main>
        </div>
      </div>
    </div>
  );
}
