import { useCallback, useEffect, useState } from 'react';
import { useAppStore } from './store.js';
import { AdminView } from './components/AdminView.js';
import { AuthView } from './components/AuthView.js';
import { GameView } from './components/GameView.js';
import { LobbyView } from './components/LobbyView.js';
import { MapEditorView } from './components/MapEditorView.js';
import { MapLibraryView, type MapEditorInitial } from './components/MapLibraryView.js';
import { PlayerLabel } from './components/PlayerLabel.js';
import { ProfileView } from './components/ProfileView.js';
import { PublicProfileView } from './components/PublicProfileView.js';
import {
  clearProfileNavigationCache,
  popProfileTrail,
  pushProfileTrail,
  startProfileTrail,
  updateProfileTrailScroll,
  type ProfileTrailEntry,
} from './components/profileNavigation.js';
import { QualityMenu } from './components/QualityMenu.js';
import { RoomView } from './components/RoomView.js';
import { Wordmark } from './components/Wordmark.js';
import { Icon } from './components/Icon.js';

const FLOW_STEPS = ['集结', '备战', '对局'] as const;

type BaseView = 'lobby' | 'room';

type ShellRoute =
  | { kind: 'library'; returnTo: BaseView }
  // trail is a navigation stack: lobby -> A -> B, Back pops B and restores A
  // (including A's saved scroll position). The last entry is the visible page.
  | { kind: 'profile'; trail: ProfileTrailEntry[]; returnTo: BaseView }
  // Admin opened from a profile carries that profile trail back with it.
  | { kind: 'admin'; returnTo: BaseView; profileTrail: ProfileTrailEntry[] | null }
  | { kind: 'editor'; initial?: MapEditorInitial }
  | null;

/**
 * The top-level journey is genuinely linear: lobby -> waiting room -> game.
 * Show only that real progression. The map library and profile are auxiliary
 * workspaces that keep the current step highlighted and preserve the room.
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

function AuthLoading() {
  return (
    <div className="auth-view auth-loading">
      <main className="auth-stage">
        <Wordmark className="auth-wordmark-stage" />
        <p className="ap-status" role="status">
          正在确认登录状态…
        </p>
      </main>
    </div>
  );
}

export default function App() {
  const init = useAppStore((state) => state.init);
  const authChecked = useAppStore((state) => state.authChecked);
  const authAvailable = useAppStore((state) => state.authAvailable);
  const connection = useAppStore((state) => state.connection);
  const profile = useAppStore((state) => state.profile);
  const login = useAppStore((state) => state.login);
  const register = useAppStore((state) => state.register);
  const logout = useAppStore((state) => state.logout);
  const createInvite = useAppStore((state) => state.createInvite);
  const refreshProfile = useAppStore((state) => state.refreshProfile);
  const refreshRatingLeaderboard = useAppStore((state) => state.refreshRatingLeaderboard);
  const room = useAppStore((state) => state.room);
  const error = useAppStore((state) => state.error);
  const clearError = useAppStore((state) => state.clearError);
  const [route, setRoute] = useState<ShellRoute>(null);
  // Scroll target for a profile that is mounting/loading. The profile view
  // applies it only once its content (and cached match pages) is on screen.
  const [pendingScroll, setPendingScroll] = useState<{ userId: number; y: number } | null>(null);

  useEffect(() => {
    void init();
  }, [init]);

  useEffect(() => {
    if (!error) return;
    const timer = window.setTimeout(() => clearError(), 4200);
    return () => window.clearTimeout(timer);
  }, [error, clearError]);

  useEffect(() => {
    if (!profile) {
      setRoute(null);
      setPendingScroll(null);
      // A signed-out session must not leave another account's paged history.
      clearProfileNavigationCache();
      return;
    }
    if (route?.kind === 'admin' && profile?.role !== 'admin') setRoute(null);
  }, [profile, route]);

  const baseView: BaseView | 'game' =
    !room ? 'lobby' : room.phase === 'waiting' ? 'room' : 'game';

  useEffect(() => {
    document.body.classList.toggle('in-game', Boolean(profile) && baseView === 'game');
    return () => document.body.classList.remove('in-game');
  }, [profile, baseView]);

  useEffect(() => {
    // Profile routes restore their own scroll (top for a new entry, the saved
    // position for Back) once their content is ready. Every other route starts
    // at the top; fixed overlays never inherit a stale offset.
    if (route?.kind === 'profile') return;
    window.scrollTo(0, 0);
  }, [baseView, route?.kind]);

  useEffect(() => {
    if (route?.kind !== 'profile') setPendingScroll(null);
  }, [route?.kind]);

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

  const openProfile = useCallback(() => {
    if (baseView === 'game' || !profile) return;
    const returnTo: BaseView = baseView === 'room' ? 'room' : 'lobby';
    if (route?.kind === 'profile') {
      const top = route.trail[route.trail.length - 1];
      if (top?.userId === profile.id) {
        // Already on the own profile: just refresh, do not push or jump to top.
        void refreshProfile();
        return;
      }
      const trail = pushProfileTrail(
        updateProfileTrailScroll(route.trail, window.scrollY),
        profile.id,
      );
      setPendingScroll({ userId: profile.id, y: 0 });
      setRoute({ ...route, trail });
    } else {
      setPendingScroll({ userId: profile.id, y: 0 });
      setRoute({ kind: 'profile', trail: startProfileTrail(profile.id), returnTo });
    }
    window.scrollTo(0, 0);
    void refreshProfile();
  }, [baseView, profile, refreshProfile, route]);

  const openUserProfile = useCallback(
    (userId: number) => {
      if (baseView === 'game' || !profile) return;
      if (userId === profile.id) {
        openProfile();
        return;
      }
      const returnTo: BaseView = baseView === 'room' ? 'room' : 'lobby';
      if (route?.kind === 'profile') {
        const top = route.trail[route.trail.length - 1];
        if (top?.userId === userId) return;
        const trail = pushProfileTrail(
          updateProfileTrailScroll(route.trail, window.scrollY),
          userId,
        );
        setPendingScroll({ userId, y: 0 });
        setRoute({ ...route, trail });
      } else {
        setPendingScroll({ userId, y: 0 });
        setRoute({ kind: 'profile', trail: startProfileTrail(userId), returnTo });
      }
      // A newly opened profile always starts at the top.
      window.scrollTo(0, 0);
    },
    [baseView, openProfile, profile, route],
  );

  const backFromProfile = useCallback(() => {
    if (route?.kind !== 'profile') return;
    const trail = popProfileTrail(updateProfileTrailScroll(route.trail, window.scrollY));
    if (trail.length === 0) {
      setPendingScroll(null);
      setRoute(null);
      return;
    }
    const target = trail[trail.length - 1]!;
    setPendingScroll({ userId: target.userId, y: target.scrollY });
    setRoute({ ...route, trail });
  }, [route]);

  const clearPendingScroll = useCallback(() => setPendingScroll(null), []);

  const openAdmin = useCallback(
    (_fromProfile: boolean) => {
      if (baseView === 'game' || profile?.role !== 'admin') return;
      // Any route into admin that starts on a profile keeps the whole profile
      // trail, including the topbar shortcut (public profiles have no in-page
      // admin button) and a repeated click while already in admin.
      if (route?.kind === 'profile') {
        setPendingScroll(null);
        setRoute({
          kind: 'admin',
          returnTo: route.returnTo,
          profileTrail: updateProfileTrailScroll(route.trail, window.scrollY),
        });
        return;
      }
      if (route?.kind === 'admin') return;
      setRoute({
        kind: 'admin',
        returnTo: baseView === 'room' ? 'room' : 'lobby',
        profileTrail: null,
      });
    },
    [baseView, profile?.role, route],
  );

  const openEditor = useCallback((initial: MapEditorInitial) => {
    setRoute({ kind: 'editor', initial });
  }, []);

  const handleLogout = useCallback(() => {
    clearProfileNavigationCache();
    setPendingScroll(null);
    setRoute(null);
    void logout();
  }, [logout]);

  if (!authChecked) return <AuthLoading />;

  if (!profile) {
    return (
      <AuthView
        onLogin={login}
        onRegister={register}
        connection={connection}
        authAvailable={authAvailable}
      />
    );
  }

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
  const profileUserId =
    route?.kind === 'profile' ? (route.trail[route.trail.length - 1]?.userId ?? null) : null;
  const profileReturnTo: BaseView =
    route?.kind === 'profile' && route.returnTo === 'room' && room ? 'room' : 'lobby';
  const adminReturnTo: BaseView =
    route?.kind === 'admin' && route.returnTo === 'room' && room ? 'room' : 'lobby';
  const flowActive: BaseView =
    route?.kind === 'library'
      ? libraryReturnTo
      : route?.kind === 'profile'
        ? profileReturnTo
        : route?.kind === 'admin'
          ? adminReturnTo
          : baseView;
  const ownProfileActive = route?.kind === 'profile' && profileUserId === profile.id;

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
                  <span className="topbar-code">[{room.id}]</span>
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
              {profile.role === 'admin' && (
                <button
                  type="button"
                  className={`topbar-library-link topbar-admin-link ${
                    route?.kind === 'admin' ? 'active' : ''
                  }`.trim()}
                  onClick={() => openAdmin(false)}
                  aria-current={route?.kind === 'admin' ? 'page' : undefined}
                  title="系统后台"
                >
                  <Icon name="settings" size={15} />
                  <span>后台</span>
                </button>
              )}
              <button
                type="button"
                className={`topbar-profile-button ${ownProfileActive ? 'active' : ''}`.trim()}
                onClick={openProfile}
                aria-current={ownProfileActive ? 'page' : undefined}
                aria-label={`用户主页：${profile.username}`}
                title="用户主页"
              >
                <Icon name="users" size={15} />
                <PlayerLabel
                  username={profile.username}
                  rating={profile.rating}
                  banned={profile.banned}
                  size="sm"
                />
              </button>
              <button
                type="button"
                className="topbar-logout"
                onClick={handleLogout}
                title="退出登录"
              >
                退出
              </button>
              <div className="connection-pill" data-state={connection}>
                <span className="status-dot" data-state={connection} />
                {connection === 'open' ? '在线' : connection === 'connecting' ? '连接中' : '离线'}
              </div>
            </div>
          </header>

          {error && <ErrorToast error={error} onClose={clearError} />}

          <main className="content-area">
            {route?.kind === 'profile' && profileUserId !== null ? (
              profileUserId === profile.id ? (
                <ProfileView
                  profile={profile}
                  onGenerateInvite={createInvite}
                  onLogout={handleLogout}
                  onBack={backFromProfile}
                  onOpenAdmin={profile.role === 'admin' ? () => openAdmin(true) : undefined}
                  onOpenProfile={openUserProfile}
                  restoreScrollY={pendingScroll?.userId === profileUserId ? pendingScroll.y : undefined}
                  onScrollRestored={clearPendingScroll}
                />
              ) : (
                <PublicProfileView
                  key={profileUserId}
                  userId={profileUserId}
                  onBack={backFromProfile}
                  onOpenProfile={openUserProfile}
                  viewerRole={profile.role}
                  viewerUserId={profile.id}
                  onBanned={() => {
                    void refreshRatingLeaderboard();
                  }}
                  restoreScrollY={pendingScroll?.userId === profileUserId ? pendingScroll.y : undefined}
                  onScrollRestored={clearPendingScroll}
                />
              )
            ) : route?.kind === 'admin' && profile.role === 'admin' ? (
              <AdminView
                onBack={() => {
                  if (route.profileTrail && route.profileTrail.length > 0) {
                    const target = route.profileTrail[route.profileTrail.length - 1]!;
                    setPendingScroll({ userId: target.userId, y: target.scrollY });
                    setRoute({
                      kind: 'profile',
                      trail: route.profileTrail,
                      returnTo: route.returnTo,
                    });
                  } else {
                    setRoute(null);
                  }
                }}
                onSaved={() => void refreshProfile()}
              />
            ) : route?.kind === 'library' ? (
              <MapLibraryView
                onBack={() => setRoute(null)}
                backLabel={libraryReturnTo === 'room' ? '返回房间' : '返回大厅'}
                onOpenEditor={openEditor}
              />
            ) : baseView === 'lobby' ? (
              <LobbyView onOpenProfile={openUserProfile} />
            ) : (
              <RoomView />
            )}
          </main>
        </div>
      </div>
    </div>
  );
}
