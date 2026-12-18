import { useEffect, useState } from 'react';
import { useAppStore } from './store.js';
import { GameView } from './components/GameView.js';
import { LobbyView } from './components/LobbyView.js';
import { MapEditorView } from './components/MapEditorView.js';
import { NamePrompt } from './components/NamePrompt.js';
import { RoomView } from './components/RoomView.js';

const FLOW_STEPS = ['集结', '备战', '对局'] as const;

/**
 * The top-level journey is genuinely linear: lobby -> waiting room -> game.
 * Show only that real progression. The old icon rail exposed seven buttons
 * with hover/pressed styling but no behaviour, which implied parallel pages
 * that never existed.
 */
function FlowProgress({ active }: { active: 'lobby' | 'room' }) {
  const activeIndex = active === 'lobby' ? 0 : 1;
  return (
    <ol className="flow-steps" aria-label="开局流程：集结、备战、对局">
      {FLOW_STEPS.map((label, index) => (
        <li
          key={label}
          className={`flow-step ${index === activeIndex ? 'active' : ''} ${index < activeIndex ? 'done' : ''}`}
          aria-current={index === activeIndex ? 'step' : undefined}
        >
          <span className="flow-step-index">{String(index + 1).padStart(2, '0')}</span>
          <span>{label}</span>
        </li>
      ))}
    </ol>
  );
}

function ErrorToast({
  error,
  onClose,
  className = '',
}: {
  error: string;
  onClose: () => void;
  className?: string;
}) {
  return (
    <div className={`toast error-toast ${className}`.trim()} role="alert">
      <span>{error}</span>
      <button type="button" onClick={onClose} aria-label="关闭错误提示">
        ×
      </button>
    </div>
  );
}

export default function App() {
  const init = useAppStore((state) => state.init);
  const connection = useAppStore((state) => state.connection);
  const nickname = useAppStore((state) => state.nickname);
  const nicknameConfirmed = useAppStore((state) => state.nicknameConfirmed);
  const setNickname = useAppStore((state) => state.setNickname);
  const room = useAppStore((state) => state.room);
  const error = useAppStore((state) => state.error);
  const clearError = useAppStore((state) => state.clearError);
  const [nicknameDraft, setNicknameDraft] = useState(nickname);
  const [editorOpen, setEditorOpen] = useState(false);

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

  useEffect(() => {
    document.body.classList.toggle('in-game', activeView === 'game');
    return () => document.body.classList.remove('in-game');
  }, [activeView]);

  useEffect(() => {
    if (activeView !== 'lobby' && editorOpen) setEditorOpen(false);
  }, [activeView, editorOpen]);

  const commitNickname = () => {
    const trimmed = nicknameDraft.trim();
    if (trimmed && trimmed !== nickname) setNickname(trimmed);
    else setNicknameDraft(nickname);
  };

  if (!nicknameConfirmed) return <NamePrompt />;

  if (activeView === 'game') {
    return (
      <>
        <GameView />
        {error && <ErrorToast error={error} onClose={clearError} className="game-error-toast" />}
      </>
    );
  }

  if (activeView === 'lobby' && editorOpen) {
    // The editor renders store errors inside its own feedback stack (near the
    // publish island), so it is a complete full-viewport route by itself.
    return <MapEditorView onBack={() => setEditorOpen(false)} />;
  }

  return (
    <div className="app-background">
      <div className="ambient-orb orb-one" />
      <div className="ambient-orb orb-two" />
      <div className="ambient-orb orb-three" />

      <div className="app-shell">
        <div className="app-main">
          <header className="topbar glass-card">
            <div className="brand">
              <span className="brand-wordmark">GENERALS</span>
            </div>

            <div className="topbar-center">
              <FlowProgress active={activeView} />
            </div>

            <div className="topbar-actions">
              {room && (
                <div className="topbar-room">
                  <span>房间</span>
                  <span className="topbar-code">{room.id}</span>
                </div>
              )}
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

          {error && <ErrorToast error={error} onClose={clearError} />}

          <main className="content-area">
            {activeView === 'lobby' && <LobbyView onOpenEditor={() => setEditorOpen(true)} />}
            {activeView === 'room' && <RoomView />}
          </main>
        </div>
      </div>
    </div>
  );
}
