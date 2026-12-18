import { useCallback, useEffect, useState } from 'react';
import { useAppStore } from './store.js';
import { GameView } from './components/GameView.js';
import { LobbyView } from './components/LobbyView.js';
import { MapEditorView } from './components/MapEditorView.js';
import { MapLibraryView, type MapEditorInitial } from './components/MapLibraryView.js';
import { NamePrompt } from './components/NamePrompt.js';
import { QualityMenu } from './components/QualityMenu.js';
import { RoomView } from './components/RoomView.js';
import { Icon } from './components/Icon.js';

const FLOW_STEPS = ['集结', '备战', '对局'] as const;

type BaseView = 'lobby' | 'room';

type ShellRoute =
  | { kind: 'library'; returnTo: BaseView }
  | { kind: 'editor'; initial?: MapEditorInitial }
  | null;

/**
 * The top-level journey is genuinely linear: lobby -> waiting room -> game.
 * Show only that real progression. The map library is an auxiliary workspace
 * that keeps the current step highlighted and preserves the room underneath.
 */
function FlowProgress({ active }: { active: BaseView }) {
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
  const [route, setRoute] = useState<ShellRoute>(null);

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

  const baseView: BaseView | 'game' = !room ? 'lobby' : room.phase === 'waiting' ? 'room' : 'game';

  useEffect(() => {
    document.body.classList.toggle('in-game', baseView === 'game');
    return () => document.body.classList.remove('in-game');
  }, [baseView]);

  useEffect(() => {
    if (baseView === 'game' && route) setRoute(null);
  }, [baseView, route]);

  const openLibrary = useCallback(() => {
    if (baseView === 'game') return;
    setRoute((current) =>
      current?.kind === 'library'
        ? current
        : { kind: 'library', returnTo: baseView === 'room' ? 'room' : 'lobby' },
    );
  }, [baseView]);

  const openEditor = useCallback((initial: MapEditorInitial) => {
    setRoute({ kind: 'editor', initial });
  }, []);

  const commitNickname = () => {
    const trimmed = nicknameDraft.trim();
    if (trimmed && trimmed !== nickname) setNickname(trimmed);
    else setNicknameDraft(nickname);
  };

  if (!nicknameConfirmed) return <NamePrompt />;

  if (baseView === 'game') {
    return (
      <>
        <GameView />
        {error && <ErrorToast error={error} onClose={clearError} className="game-error-toast" />}
      </>
    );
  }

  if (route?.kind === 'editor') {
    // The editor is a complete full-viewport route with its own return target.
    // Returning from an editor launched by the library must land back there.
    return (
      <MapEditorView
        onBack={() => setRoute({ kind: 'library', returnTo: baseView === 'room' ? 'room' : 'lobby' })}
        initial={route.initial}
      />
    );
  }

  const libraryReturnTo: BaseView =
    route?.kind === 'library' && route.returnTo === 'room' && room ? 'room' : 'lobby';
  const flowActive: BaseView = route?.kind === 'library' ? libraryReturnTo : baseView;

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
              <FlowProgress active={flowActive} />
            </div>

            <div className="topbar-actions">
              {room && (
                <div className="topbar-room">
                  <span>房间</span>
                  <span className="topbar-code">{room.id}</span>
                </div>
              )}
              <button
                type="button"
                className={`topbar-library-link ${route?.kind === 'library' ? 'active' : ''}`.trim()}
                onClick={openLibrary}
                aria-current={route?.kind === 'library' ? 'page' : undefined}
                title="打开地图库"
              >
                <Icon name="library" size={16} />
                <span>地图库</span>
              </button>
              <QualityMenu variant="topbar" />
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
            {route?.kind === 'library' ? (
              <MapLibraryView
                onBack={() => setRoute(null)}
                backLabel={libraryReturnTo === 'room' ? '返回房间' : '返回大厅'}
                onOpenEditor={openEditor}
              />
            ) : baseView === 'lobby' ? (
              <LobbyView />
            ) : (
              <RoomView />
            )}
          </main>
        </div>
      </div>
    </div>
  );
}