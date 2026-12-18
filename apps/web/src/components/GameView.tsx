import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type CSSProperties,
  type KeyboardEvent as ReactKeyboardEvent,
} from 'react';
import { PixiBoard } from '../game/PixiBoard.js';
import { onControlEvents } from '../game/effectBus.js';
import {
  focusZoomNotice,
  initialFocusMotion,
  selectionOptionsForMotion,
  type CameraMotion,
} from '../game/gameViewCamera.js';
import {
  abandonMovePlan,
  applyCommandReceipt,
  clearMovePlan,
  createMovePlan,
  planCursorMove,
  planMove,
  refocusMovePlan,
  type MovePlan,
} from '../game/movement.js';
import { useAppStore } from '../store.js';
import { sortLeaderboard } from '../game/leaderboard.js';
import { useQualityStore } from '../quality.js';
import {
  MOVE_KEYS,
  canToggleSplit,
  findOwnBase,
  isEditableTarget,
  sameTile,
  splitModeNotice,
  type GridPoint,
} from '../game/gameViewControls.js';
import '../game/boardExtras.css';
import { ChatPanel } from './ChatPanel.js';
import { GameOverModal } from './GameOverModal.js';
import { Icon } from './Icon.js';
import { SpectatorBanner } from './SpectatorBanner.js';
import { QualityMenu } from './QualityMenu.js';

interface Notice {
  id: number;
  text: string;
  tone: 'info' | 'blocked';
}

/** Keep Space/Enter for a focused button instead of the board's Space recenter. */
function keepButtonKey(event: ReactKeyboardEvent<HTMLButtonElement>): void {
  if (event.key === ' ' || event.key === 'Enter') event.stopPropagation();
}

export function GameView() {
  const room = useAppStore((state) => state.room);
  const game = useAppStore((state) => state.game);
  const playerId = useAppStore((state) => state.playerId);
  const gameEnded = useAppStore((state) => state.gameEnded);
  const chat = useAppStore((state) => state.chat);
  const connection = useAppStore((state) => state.connection);
  const sendMove = useAppStore((state) => state.sendMove);
  const cancelMoves = useAppStore((state) => state.cancelMoves);
  const sendChat = useAppStore((state) => state.sendChat);
  const leaveRoom = useAppStore((state) => state.leaveRoom);
  const quality = useQualityStore((state) => state.quality);
  const qualityMenuOpen = useQualityStore((state) => state.menuOpen);

  const hostRef = useRef<HTMLDivElement>(null);
  const boardRef = useRef<PixiBoard | null>(null);
  const gameRef = useRef(game);
  gameRef.current = game;
  const planRef = useRef<MovePlan>(createMovePlan());
  const noticeIdRef = useRef(0);
  const noticeTimerRef = useRef<number | null>(null);
  const qualityRef = useRef(quality);
  qualityRef.current = quality;
  const qualityMenuOpenRef = useRef(qualityMenuOpen);
  qualityMenuOpenRef.current = qualityMenuOpen;
  const splitModeRef = useRef(false);

  const [selected, setSelected] = useState<GridPoint | null>(null);
  const [splitMode, setSplitMode] = useState(false);
  const [pathSteps, setPathSteps] = useState<MovePlan['steps']>([]);
  const [notice, setNotice] = useState<Notice | null>(null);
  const [chatOpen, setChatOpen] = useState(false);
  const [unread, setUnread] = useState(0);
  const [resultCardDismissed, setResultCardDismissed] = useState(false);
  const chatCountRef = useRef(chat.length);
  const myPlayer = room?.players.find((player) => player.id === playerId);
  const eliminated = Boolean(myPlayer?.eliminated);
  const presetMap = Boolean(room?.mapId);
  // The store now advances game.tick locally at room.tickMs, so projecting
  // this value again would make the HUD outrun the settled economy.
  const displayTick = game?.tick ?? 0;
  // Full-map spectator mode: the server flags eliminated players as
  // spectating and pushes full views; any finished match is spectated as
  // well, including a win. A new match clears gameEnded and the room flag.
  const spectating = myPlayer?.spectating === true || Boolean(gameEnded);
  const spectatingRef = useRef(spectating);
  spectatingRef.current = spectating;
  const showResultCard = Boolean(gameEnded) && !resultCardDismissed;
  const showResultCardRef = useRef(showResultCard);
  showResultCardRef.current = showResultCard;
  const spectatorLeaveRef = useRef<HTMLButtonElement>(null);
  const focusBannerAfterCardRef = useRef(false);

  // A new result re-opens the result card; a new match resets the local
  // spectator chrome too (the store clears gameEnded and the room flag).
  useEffect(() => {
    focusBannerAfterCardRef.current = false;
    setResultCardDismissed(false);
  }, [gameEnded, game?.roomId]);

  const handleContinueSpectating = useCallback(() => {
    focusBannerAfterCardRef.current = true;
    // On compact screens an open chat drawer hides the spectator strip; close
    // it so the strip (and the focus target below) is actually visible.
    setChatOpen(false);
    setResultCardDismissed(true);
  }, []);

  const zoomSpectate = useCallback((factor: number) => {
    boardRef.current?.zoomBy(factor);
  }, []);

  // Closing the result card moves focus onto the strip that replaces it (its
  // 返回大厅 button), never back to <body> or a background HUD control.
  useEffect(() => {
    if (showResultCard || !spectating || !focusBannerAfterCardRef.current) return;
    focusBannerAfterCardRef.current = false;
    spectatorLeaveRef.current?.focus({ preventScroll: true });
  }, [showResultCard, spectating]);

  const showNotice = useCallback((text: string, tone: Notice['tone'] = 'info') => {
    noticeIdRef.current += 1;
    setNotice({ id: noticeIdRef.current, text, tone });
    if (noticeTimerRef.current !== null) window.clearTimeout(noticeTimerRef.current);
    noticeTimerRef.current = window.setTimeout(() => setNotice(null), 2000);
  }, []);

  useEffect(() => {
    return () => {
      if (noticeTimerRef.current !== null) window.clearTimeout(noticeTimerRef.current);
    };
  }, []);

  useEffect(() => {
    const delta = chat.length - chatCountRef.current;
    chatCountRef.current = chat.length;
    if (delta > 0 && !chatOpen) setUnread((count) => count + delta);
  }, [chat.length, chatOpen]);

  useEffect(() => {
    if (chatOpen) setUnread(0);
  }, [chatOpen]);

  const applySplitMode = useCallback((enabled: boolean) => {
    splitModeRef.current = enabled;
    setSplitMode(enabled);
    boardRef.current?.setSplitMode(enabled);
  }, []);

  const applyPlan = useCallback((next: MovePlan, motion: CameraMotion = 'none', boardOverride?: PixiBoard | null) => {
    if (!sameTile(planRef.current.selection, next.selection) && splitModeRef.current) {
      applySplitMode(false);
    }
    planRef.current = next;
    setSelected(next.selection);
    setPathSteps(next.steps);
    const board = boardOverride ?? boardRef.current;
    if (!board) return;
    board.setPath(next.steps);
    if (next.selection) {
      board.setSelected(next.selection.x, next.selection.y, selectionOptionsForMotion(motion));
    }
  }, [applySplitMode]);

  const tileClickRef = useRef<(x: number, y: number) => void>(() => undefined);
  tileClickRef.current = (x, y) => {
    if (spectatingRef.current) {
      // Spectating only moves the inspection focus: no cancel command, no
      // path planning and no planning notice.
      applyPlan(createMovePlan({ x, y }), 'navigate');
      return;
    }
    const currentSelection = planRef.current.selection;
    if (sameTile(currentSelection, { x, y }) && canToggleSplit(gameRef.current, playerId, currentSelection)) {
      const next = !splitModeRef.current;
      applySplitMode(next);
      showNotice(splitModeNotice(next), 'info');
      return;
    }
    if (planRef.current.steps.length > 0) {
      const focused = refocusMovePlan(planRef.current, { x, y });
      if (focused !== planRef.current) {
        applyPlan(focused, 'navigate');
        showNotice('焦点已切换，原路径会继续执行', 'info');
      }
      return;
    }
    applyPlan(createMovePlan({ x, y }), 'navigate');
  };

  // The board lives for the whole match. React only owns the HUD and input
  // intent; movement, camera and all animation stay inside Pixi at 60 fps.
  useEffect(() => {
    const host = hostRef.current;
    if (!host || !playerId || !game) return;

    // A fresh match must never inherit the previous match's selected tile or
    // speculative path, even when this component instance stays mounted.
    planRef.current = createMovePlan();
    splitModeRef.current = false;
    setSplitMode(false);
    setSelected(null);
    setPathSteps([]);

    const board = new PixiBoard(host, {
      localPlayerId: playerId,
      onTileClick: (x, y) => tileClickRef.current(x, y),
      // Preset maps open on the whole remembered world; the normal first
      // framing is the player's capital at the default zoom.
      fitMapOnStart: game.preset === true,
      spectating: spectatingRef.current,
      quality: qualityRef.current,
    });
    board.setSplitMode(false);
    boardRef.current = board;
    board.updateState(game);

    // A spectator may have no base left (eliminated before mounting or after
    // a refresh), so seed the inspection focus at the map centre on mount.
    const ownBase = findOwnBase(game, playerId);
    const base = ownBase ?? (spectatingRef.current
      ? { x: Math.floor(game.width / 2), y: Math.floor(game.height / 2) }
      : null);
    // On preset maps the board has just fitted and centred the whole map: seed
    // the selection on our base without arming the selection-window clamp, or
    // the fit would be pulled straight back to the capital. Non-preset keeps
    // the original hard snap.
    if (base) {
      applyPlan(createMovePlan(base), initialFocusMotion(game.preset === true, Boolean(ownBase)), board);
    }

    return () => {
      board.destroy();
      if (boardRef.current === board) boardRef.current = null;
    };
    // Match identity is the only trigger: routine ticks update the existing board.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [playerId, game?.roomId]);

  // Quality is a live board switch: never remount or reset selection/camera/path.
  useEffect(() => {
    boardRef.current?.setQuality(quality);
  }, [quality]);

  // Split mode belongs only to the currently selected, visible, launchable own
  // tile. Selection changes are reset in applyPlan; spectating/end/ineligible
  // snapshots reset here as a second guard.
  useEffect(() => {
    if (!splitMode) return;
    if (spectating || gameEnded || !canToggleSplit(game, playerId, planRef.current.selection)) {
      applySplitMode(false);
    }
  }, [game, playerId, spectating, gameEnded, splitMode, applySplitMode]);

  // Spectating is a rendering gate, not a remount: hide the candidate frame
  // before paint when a player is eliminated mid-match (or the game ends),
  // and disable the selection-window clamp while keeping drag / wheel / C /
  // keyboard focus.
  useLayoutEffect(() => {
    boardRef.current?.setSpectating(spectating);
  }, [spectating]);

  // Push snapshots/diffs into the renderer and seed the player's capital once.
  useEffect(() => {
    if (!game || !playerId) return;
    const board = boardRef.current;
    if (!board) return;
    board.updateState(game);
    if (!planRef.current.selection) {
      const ownBase = findOwnBase(game, playerId);
      const base = ownBase ?? (spectatingRef.current
        ? { x: Math.floor(game.width / 2), y: Math.floor(game.height / 2) }
        : null);
      if (base) {
        applyPlan(createMovePlan(base), initialFocusMotion(game.preset === true, Boolean(ownBase)), board);
      }
    }
  }, [game, playerId, applyPlan]);

  // Only private command receipts may change a route. World events are for
  // effects, and fog can hide them; a stale receipt for an abandoned route is
  // inert. Terminal closure clears the route without a failure bounce.
  useEffect(() => {
    if (!playerId) return;
    return onControlEvents((event) => {
      if (event.type !== 'commandResult') return;
      // Spectators never get failure bounce or feedback for void routes.
      // Read the store live so a receipt racing the elimination/end message
      // cannot bounce or toast before React has re-rendered the flag.
      const latest = useAppStore.getState();
      const nowSpectating = latest.gameEnded !== null
        || latest.room?.players.some((item) => item.id === playerId && item.spectating) === true;
      if (nowSpectating) return;
      const plan = planRef.current;
      const result = applyCommandReceipt(plan, event);
      if (result.plan === plan) return;
      applyPlan(result.plan, 'none');
      if (result.closed || !result.blocked) return;
      boardRef.current?.focusBlocked(result.blocked.from, result.blocked.to, result.blocked.reason);
      showNotice(
        result.blocked.reason === 'repelled'
          ? '进攻受阻 · 焦点已回弹，后续路径已清除'
          : '移动受阻 · 焦点已回弹，后续路径已清除',
        'blocked',
      );
    });
  }, [playerId, game?.roomId, applyPlan, showNotice]);

  // Disconnects, elimination and match end all drop the speculative route
  // silently. No failure feedback is appropriate when the route is void.
  useEffect(() => {
    if (connection === 'open' && !eliminated && !gameEnded && !spectating) return;
    const plan = planRef.current;
    if (plan.steps.length === 0 && plan.routeId === null) return;
    applyPlan(abandonMovePlan(plan), 'none');
  }, [connection, eliminated, gameEnded, spectating, game?.roomId, applyPlan]);

  // Entering spectate is silent and local only: drop any speculative plan,
  // clear the drawn route immediately, and never send cancelMoves or bounce.
  useEffect(() => {
    if (!spectating) return;
    const plan = planRef.current;
    const next = abandonMovePlan(plan);
    if (next !== plan) applyPlan(next, 'none');
    boardRef.current?.setPath([]);
  }, [spectating, applyPlan]);

  // Spectator focus fallback: a spectator mounting from a game snapshot that
  // arrives before room state has no own base and no selection yet. Once
  // spectating is known (or on any later snapshot while still spectating),
  // seed the map centre silently so arrows and clicks patrol immediately.
  // An existing focus is never moved.
  useEffect(() => {
    if (!spectating || !game) return;
    if (planRef.current.selection !== null) return;
    applyPlan(createMovePlan({
      x: Math.floor(game.width / 2),
      y: Math.floor(game.height / 2),
    }), 'none');
  }, [spectating, game, applyPlan]);

  const cancelRoute = useCallback((): boolean => {
    if (spectatingRef.current) return false;
    if (planRef.current.steps.length === 0) return false;
    applyPlan(clearMovePlan(planRef.current), 'navigate');
    cancelMoves();
    showNotice('已停止行进并清除待执行路径', 'info');
    return true;
  }, [applyPlan, cancelMoves, showNotice]);

  useEffect(() => {
    if (!playerId) return;
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.defaultPrevented || event.ctrlKey || event.metaKey || event.altKey) return;
      if (isEditableTarget(event.target)) return;
      // The quality popover owns all keys while open (including Escape).
      if (qualityMenuOpenRef.current) return;
      // While the result card covers the board, board keys wait for the
      // player to either enter spectate or leave; this matches the old end-of-
      // match lock and resumes with C / arrows / zoom after 继续旁观.
      if (showResultCardRef.current) return;
      const key = event.key.toLowerCase();
      const direction = MOVE_KEYS[key];
      const currentGame = gameRef.current;
      if (!currentGame) return;
      const board = boardRef.current;
      const observing = spectatingRef.current;
      if (direction) {
        event.preventDefault();
        if (observing) {
          // Spectators only glide the inspection focus; this mirrors the
          // cursor branch of planMove and never plans or sends a command.
          const moved = planCursorMove(planRef.current, currentGame, direction[0], direction[1]);
          if (moved) applyPlan(moved, 'navigate');
          return;
        }
        const result = planMove(planRef.current, currentGame, playerId, direction[0], direction[1]);
        if (result.action === 'ignored') return;
        if (result.full) {
          showNotice('路径已排满（最多 128 步），请等待执行', 'info');
          return;
        }
        if (result.command && result.plan.routeId) {
          const sent = sendMove(
            result.command.from,
            result.command.to,
            result.plan.routeId,
            result.command.seq,
            splitModeRef.current,
          );
          if (!sent) {
            showNotice('尚未连接到服务器，移动未发出', 'blocked');
            return;
          }
          applyPlan(result.plan, 'navigate');
          return;
        }
        if (result.action === 'cursor') applyPlan(result.plan, 'navigate');
        return;
      }

      if (key === 'q') {
        if (observing) return; // cancelling a route is a troop-order action
        if (cancelRoute()) event.preventDefault();
        return;
      }
      if (key === 'g') {
        if (observing) return;
        const base = findOwnBase(currentGame, playerId);
        if (!base) return;
        event.preventDefault();
        board?.recenter(base.x, base.y);
        showNotice('镜头已回到王城', 'info');
        return;
      }
      if (key === 'r') {
        if (observing) return;
        const focus = planRef.current.selection;
        if (!canToggleSplit(currentGame, playerId, focus)) return;
        event.preventDefault();
        const next = !splitModeRef.current;
        applySplitMode(next);
        showNotice(splitModeNotice(next), 'info');
        return;
      }
      if (key === 'c') {
        const focus = planRef.current.selection ?? selected;
        if (focus && board) {
          event.preventDefault();
          const tier = board.toggleFocusZoom(focus.x, focus.y);
          showNotice(focusZoomNotice(observing, tier), 'info');
        }
        return;
      }
      if (key === ' ') {
        const focus = planRef.current.selection ?? selected;
        if (focus) {
          event.preventDefault();
          // Space only returns the focus at the current zoom; C owns the
          // 20%/80% near/far toggle, so Space can never break that cycle.
          board?.recenter(focus.x, focus.y);
          showNotice(observing ? '镜头已回到焦点' : '镜头已回到我方焦点', 'info');
        }
        return;
      }
      if (key === '+' || key === '=') {
        event.preventDefault();
        board?.zoomBy(1.16);
        return;
      }
      if (key === '-' || key === '_') {
        event.preventDefault();
        board?.zoomBy(0.86);
      }
    };

    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [playerId, selected, applyPlan, applySplitMode, cancelRoute, sendMove, showNotice]);

  const leaderboard = useMemo(() => {
    if (!game) return [];
    // The renderer only knows tiles inside this player's fog. Use the room's
    // authoritative match-wide totals instead of accidentally ranking by what
    // happens to be visible on one screen.
    const totals = new Map(game.standings.map((standing) => [standing.playerId, standing]));
    const roomPlayers = room?.players ?? [];
    return sortLeaderboard(
      game.players.map((player) => {
        const roomPlayer = roomPlayers.find((item) => item.id === player.id);
        const total = totals.get(player.id) ?? { army: 0, land: 0 };
        return {
          ...player,
          army: total.army,
          land: total.land,
          connected: roomPlayer?.connected ?? true,
          eliminated: roomPlayer?.eliminated ?? false,
        };
      }),
    );
  }, [game, room?.players]);

  if (!game) {
    return (
      <div className="game-screen game-screen-loading">
        <div className="game-loading-card">
          <span className="loading-pip" />
          <span>正在同步战场…</span>
        </div>
      </div>
    );
  }

  const own = leaderboard.find((item) => item.id === playerId);
  const turnLabel = String(displayTick).padStart(2, '0');
  const totalPlayers = game.players.length;
  const connectionLabel = connection === 'open' ? '在线' : connection === 'connecting' ? '连接中' : '离线';

  return (
    <div
      className={`game-screen ${spectating ? 'is-spectating' : ''} ${chatOpen ? 'chat-open' : ''}`}
      data-game-room={game.roomId}
      data-spectating={spectating ? 'true' : 'false'}
      data-split-mode={splitMode ? 'true' : 'false'}
    >
      <div className="game-canvas-host pixi-host" ref={hostRef} />
      <div className="game-atmosphere" aria-hidden="true" />
      <div className="game-frame" aria-hidden="true" />

      <header className="game-hud turn-cluster" aria-label="回合与房间信息">
        <div className="turn-counter">
          <span>回合</span>
          <strong>{turnLabel}</strong>
        </div>
        <div className="turn-meta">
          <div className="room-line">
            <span className="signal-dot" data-state={connection} />
            <strong>{room?.name ?? '战场'}</strong>
            <span className="room-code">{room?.id ?? '——'}</span>
          </div>
          <span className="turn-caption">迷雾将军 · {connectionLabel} · {totalPlayers} 位指挥官</span>
        </div>
      </header>

      <section className="game-hud leaderboard-panel" aria-label="实时排行榜">
        <div className="leaderboard-heading">
          <span><i className="live-pip" aria-hidden="true" />战场排行</span>
          <div className="leaderboard-heading-tools">
            <small>实时战报</small>
            <QualityMenu variant="game" />
          </div>
        </div>
        <div className="leaderboard-scroll">
          <table className="leaderboard-table">
            <caption className="sr-only">实时排行榜，按兵力与土地排序，列包含名字、颜色、兵力和土地</caption>
            <thead>
              <tr>
                <th scope="col" className="player-column">名字</th>
                <th scope="col" className="color-column">颜色</th>
                <th scope="col" className="number-column is-sorted" aria-sort="descending">
                  兵力 <span className="sort-mark" aria-hidden="true">↓</span>
                </th>
                <th scope="col" className="number-column">土地</th>
              </tr>
            </thead>
            <tbody>
              {leaderboard.map((entry, index) => (
                <tr
                  key={entry.id}
                  className={`${entry.id === playerId ? 'is-me' : ''} ${entry.eliminated ? 'is-out' : ''}`}
                  style={{ '--player-color': entry.color } as CSSProperties}
                >
                  <td className="player-name-cell">
                    <span className="rank-index">{String(index + 1).padStart(2, '0')}</span>
                    <span className="player-name-text" title={entry.nickname}>{entry.nickname}</span>
                    {entry.id === playerId && <span className="player-me-tag">你</span>}
                    {!entry.connected && <span className="player-off-tag">离线</span>}
                  </td>
                  <td className="player-color-cell">
                    <span className="player-color-chip" title={entry.color} aria-label={`代表色 ${entry.color}`} />
                  </td>
                  <td className="player-number-cell">{entry.army.toLocaleString('zh-CN')}</td>
                  <td className="player-number-cell">{entry.land.toLocaleString('zh-CN')}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>

      <section
        className={`game-hud player-dock ${spectating ? 'is-spectating' : ''}`}
        aria-label={spectating ? '旁观视角' : '我方状态'}
        style={{
          '--player-color': spectating ? '#7e94b6' : own?.color ?? '#22d3ee',
        } as CSSProperties}
      >
        {spectating ? (
          <>
            <div className="player-dock-head">
              <span className="dock-kicker">{gameEnded ? '对局结束' : '已阵亡'}</span>
              <strong>旁观视角</strong>
            </div>
            <div className="player-dock-metrics spectator-dock-metrics">
              <div><span>范围</span><b>全图</b></div>
              <div><span>焦点 X</span><b>{selected ? selected.x : '—'}</b></div>
              <div><span>焦点 Y</span><b>{selected ? selected.y : '—'}</b></div>
            </div>
            <div className="player-dock-sub">
              <span>只移动焦点，不出兵</span>
              <span>回合 {turnLabel}</span>
            </div>
          </>
        ) : (
          <>
            <div className="player-dock-head">
              <span className="dock-kicker">我方指挥官</span>
              <strong>{own?.nickname ?? '观察中'}</strong>
            </div>
            <div className="player-dock-metrics">
              <div><span>兵力</span><b>{own?.army ?? 0}</b></div>
              <div><span>土地</span><b>{own?.land ?? 0}</b></div>
              <div><span>待执行</span><b>{pathSteps.length}</b></div>
            </div>
            <div className="player-dock-sub">
              <span>焦点格 {selected ? `${selected.x} · ${selected.y}` : '—'}</span>
              {presetMap && (
                <span
                  className="intel-legend"
                  title="记忆数字为预设地图开局已知的守军兵力，并非当前实时兵力，可为负数"
                >
                  记忆守军=开局兵力
                </span>
              )}
              <span>回合 {turnLabel}</span>
            </div>
          </>
        )}
      </section>

      <div className="game-hud control-strip" role="note" aria-label="操作提示">
        {spectating ? (
          <>
            <span className="control-hint">
              <span className="key-group"><kbd>W</kbd><kbd>A</kbd><kbd>S</kbd><kbd>D</kbd></span>巡视焦点
            </span>
            <span className="control-hint"><kbd>拖动</kbd>平移</span>
            <span className="control-hint"><kbd>C</kbd>焦点 · 近/远景</span>
            <span className="control-hint"><kbd>滚轮</kbd>缩放</span>
            <span className="control-hint control-queue spectator-control-note">旁观中 · 不出兵</span>
          </>
        ) : (
          <>
            <span className="control-hint">
              <span className="key-group"><kbd>W</kbd><kbd>A</kbd><kbd>S</kbd><kbd>D</kbd></span>行进
            </span>
            <span className="control-hint"><kbd>Q</kbd>清除队列</span>
            <span className="control-hint"><kbd>R</kbd>50% 出兵</span>
            <span className="control-hint"><kbd>G</kbd>回王城</span>
            <span className="control-hint"><kbd>拖动</kbd>平移</span>
            <span className="control-hint"><kbd>C</kbd>焦点 · 近/远景</span>
            <span className="control-hint"><kbd>滚轮</kbd>缩放</span>
            <span className="control-hint control-queue" data-active={pathSteps.length > 0}>
              队列 <b>{pathSteps.length}</b>
            </span>
          </>
        )}
      </div>

      <div className="game-hud dock-actions">
        <button
          type="button"
          className={`game-action chat-toggle ${chatOpen ? 'is-active' : ''}`}
          onClick={() => setChatOpen((open) => !open)}
          aria-expanded={chatOpen}
          aria-controls="game-chat-drawer"
        >
          <Icon name="chat" size={17} />
          <span>战地通讯</span>
          {unread > 0 && <span className="unread-bubble">{Math.min(unread, 99)}</span>}
        </button>
        <button type="button" className="game-action leave-button" onClick={leaveRoom}>
          <Icon name="arrow" size={16} />
          <span>返回大厅</span>
        </button>
      </div>

      {spectating && !showResultCard && (
        <div className="game-hud spectator-zoom" role="group" aria-label="地图缩放">
          <button
            type="button"
            className="spectator-zoom-button"
            onClick={() => zoomSpectate(0.86)}
            onKeyDown={keepButtonKey}
            aria-label="缩小地图"
            title="缩小地图"
          >
            −
          </button>
          <button
            type="button"
            className="spectator-zoom-button"
            onClick={() => zoomSpectate(1.16)}
            onKeyDown={keepButtonKey}
            aria-label="放大地图"
            title="放大地图"
          >
            +
          </button>
        </div>
      )}

      {chatOpen && (
        <aside id="game-chat-drawer" className="game-hud chat-drawer" aria-label="战地通讯">
          <button
            type="button"
            className="chat-drawer-close"
            aria-label="关闭聊天"
            onClick={() => setChatOpen(false)}
          >
            ×
          </button>
          <ChatPanel messages={chat} currentPlayerId={playerId} onSend={sendChat} compact />
        </aside>
      )}

      {notice && (
        <div
          key={notice.id}
          className={`game-notice game-notice-${notice.tone}`}
          role="status"
          aria-live="polite"
        >
          <span className="notice-icon" aria-hidden="true">{notice.tone === 'blocked' ? '!' : '◆'}</span>
          <span>{notice.text}</span>
        </div>
      )}

      {gameEnded && showResultCard && (
        <GameOverModal
          ended={gameEnded}
          players={game.players}
          localPlayerId={playerId}
          onSpectate={handleContinueSpectating}
          onBack={leaveRoom}
        />
      )}

      {spectating && !showResultCard && (
        <SpectatorBanner
          mode={gameEnded ? 'ended' : 'eliminated'}
          onBack={leaveRoom}
          leaveButtonRef={spectatorLeaveRef}
        />
      )}
    </div>
  );
}
