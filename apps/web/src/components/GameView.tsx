import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type CSSProperties,
} from 'react';
import type { SerializedView } from '@generals/game-core';
import type { MatchRankingEntry } from '@generals/protocol';
import { PixiBoard, type BoardGameState } from '../game/PixiBoard.js';
import { onControlEvents, onGameEvents } from '../game/effectBus.js';
import { applyOwnKingDiscoveryAlert } from '../game/kingAlertCamera.js';
import { kingDiscoveryNoticeFor } from '../game/kingDiscoveryNotice.js';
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
  CONTINUOUS_MOVE_KEYS,
  SINGLE_STEP_KEYS,
  canToggleSplit,
  findOwnBase,
  isEditableTarget,
  sameTile,
  splitModeNotice,
  type GridPoint,
} from '../game/gameViewControls.js';
import {
  BaseReturnLatch,
  MoveKeyboardController,
  type StepOutcome,
} from '../game/moveKeyboard.js';
import '../game/boardExtras.css';
import { ChatPanel } from './ChatPanel.js';
import { Icon } from './Icon.js';
import { PlayerLabel } from './PlayerLabel.js';
import { ReplayTimeline, type ReplayTimelinePlayer } from './ReplayTimeline.js';
import { SpectatorBanner } from './SpectatorBanner.js';
import { QualityMenu } from './QualityMenu.js';

interface Notice {
  id: number;
  text: string;
  tone: 'info' | 'blocked' | 'danger' | 'discovery';
}

interface ReplaySnapshotRecord {
  tick: number;
  view: SerializedView;
}

const EMPTY_RANKING: MatchRankingEntry[] = [];

function boardStateFromReplay(
  snapshot: ReplaySnapshotRecord,
  players: BoardGameState['players'],
): BoardGameState {
  const { view } = snapshot;
  // The server sends createFullView() for replay snapshots: all visibility
  // bytes are 1 and no fog is reconstructed on the client.
  return {
    width: view.width,
    height: view.height,
    terrain: Uint8Array.from(view.terrain),
    owner: Uint32Array.from(view.owner),
    army: Int32Array.from(view.army),
    visible: Uint8Array.from(view.visible),
    players,
  };
}

export function GameView() {
  const room = useAppStore((state) => state.room);
  const game = useAppStore((state) => state.game);
  const playerId = useAppStore((state) => state.playerId);
  const gameEnded = useAppStore((state) => state.gameEnded);
  const chat = useAppStore((state) => state.chat);
  const connection = useAppStore((state) => state.connection);
  // v4 store shape: replay data lives beside the live game, never replacing it.
  const replayTimeline = useAppStore((state) => state.replayTimeline);
  const replaySnapshots = useAppStore((state) => state.replaySnapshots);
  const storeSelectedReplayId = useAppStore((state) => state.selectedReplayId);
  const getReplaySnapshot = useAppStore((state) => state.getReplaySnapshot);
  const clearReplaySelection = useAppStore((state) => state.clearReplaySelection);
  const gameEndedRanking = useAppStore(
    (state) => state.gameEnded?.ranking ?? EMPTY_RANKING,
  );
  const gameEndedRated = useAppStore((state) => state.gameEnded?.rated ?? true);
  const playerFocuses = useAppStore((state) => state.playerFocuses);
  const sendMove = useAppStore((state) => state.sendMove);
  const cancelMoves = useAppStore((state) => state.cancelMoves);
  const sendFocus = useAppStore((state) => state.sendFocus);
  const sendChat = useAppStore((state) => state.sendChat);
  const leaveRoom = useAppStore((state) => state.leaveRoom);
  const quality = useQualityStore((state) => state.quality);
  const continuousMoveRate = useQualityStore((state) => state.continuousMoveRate);
  const qualityMenuOpen = useQualityStore((state) => state.menuOpen);

  const hostRef = useRef<HTMLDivElement>(null);
  const boardRef = useRef<PixiBoard | null>(null);
  const gameRef = useRef(game);
  gameRef.current = game;
  const planRef = useRef<MovePlan>(createMovePlan());
  const noticeIdRef = useRef(0);
  /** The transient "press G again" prompt; cleared when the latch is invalidated. */
  const gWaitNoticeIdRef = useRef<number | null>(null);
  const noticeTimerRef = useRef<number | null>(null);
  const qualityRef = useRef(quality);
  qualityRef.current = quality;
  const continuousMoveRateRef = useRef(continuousMoveRate);
  continuousMoveRateRef.current = continuousMoveRate;
  const qualityMenuOpenRef = useRef(qualityMenuOpen);
  qualityMenuOpenRef.current = qualityMenuOpen;
  const splitModeRef = useRef(false);
  const playerIdRef = useRef(playerId);
  playerIdRef.current = playerId;
  const gLatchRef = useRef(new BaseReturnLatch());

  const [selected, setSelected] = useState<GridPoint | null>(null);
  const selectedRef = useRef<GridPoint | null>(selected);
  selectedRef.current = selected;
  const manualMarkerRef = useRef<GridPoint | null>(null);
  const [splitMode, setSplitMode] = useState(false);
  const [pathSteps, setPathSteps] = useState<MovePlan['steps']>([]);
  const [notice, setNotice] = useState<Notice | null>(null);
  const [chatOpen, setChatOpen] = useState(false);
  const [unread, setUnread] = useState(0);
  const [replaySelection, setReplaySelection] = useState<string | null>(storeSelectedReplayId);
  const chatCountRef = useRef(chat.length);
  const myPlayer = room?.players.find((player) => player.id === playerId);
  const eliminated = Boolean(myPlayer?.eliminated);
  const presetMap = Boolean(room?.mapId);
  const roomIdentity = game?.roomId ?? room?.id ?? null;
  // Full-map spectator mode: eliminated players, finished matches, and direct
  // spectators all become read-only immediately. The live server view is
  // intentionally unfiltered for spectators (accepted leak trade-off).
  const spectating = playerId === null
    || eliminated
    || myPlayer?.spectating === true
    || gameEnded !== null
    || room?.phase === 'ended';
  // Replay snapshots expose the full map, so an active player must not be
  // able to open them even if stale timeline data is still in the store.
  const canViewReplay = spectating;
  // Replay selection is accepted only when the viewer qualifies and it still
  // belongs to the current timeline.
  const replaySelectedId = canViewReplay
    && replaySelection
    && replayTimeline.some((entry) => entry.snapshotId === replaySelection)
    ? replaySelection
    : null;
  const replaying = replaySelectedId !== null;
  const readOnly = spectating || replaying;
  const readOnlyRef = useRef(readOnly);
  readOnlyRef.current = readOnly;
  const replayingRef = useRef(replaying);
  replayingRef.current = replaying;
  const replayFocusRef = useRef<GridPoint | null>(null);
  const spectatorLeaveRef = useRef<HTMLButtonElement>(null);
  const replaySnapshotRecord = replaySelectedId
    ? replaySnapshots[replaySelectedId] ?? null
    : null;
  const livePlayers = game?.players;
  const replayBoardState = useMemo<BoardGameState | null>(() => {
    if (!replaySnapshotRecord || !livePlayers) return null;
    return boardStateFromReplay(replaySnapshotRecord, livePlayers);
  }, [replaySnapshotRecord, livePlayers]);
  const replayPlayers = useMemo<ReplayTimelinePlayer[]>(() => {
    const merged = new Map<number, ReplayTimelinePlayer>();
    for (const player of livePlayers ?? []) {
      merged.set(player.id, {
        id: player.id,
        nickname: player.nickname,
        rating: player.rating,
        color: player.color,
      });
    }
    for (const player of room?.players ?? []) {
      merged.set(player.id, {
        id: player.id,
        nickname: player.nickname,
        rating: player.rating,
        color: player.color,
      });
    }
    return [...merged.values()];
  }, [livePlayers, room?.players]);
  const selectedTimelineTick = replaySelectedId
    ? replayTimeline.find((entry) => entry.snapshotId === replaySelectedId)?.tick ?? null
    : null;
  // The store now advances game.tick locally at room.tickMs, so projecting
  // this value again would make the HUD outrun the settled economy. During a
  // replay the HUD shows the snapshot tick and the live game remains frozen
  // behind the board until the user returns.
  const displayTick = replaying
    ? replaySnapshotRecord?.tick ?? selectedTimelineTick ?? game?.tick ?? 0
    : game?.tick ?? 0;
  const replayLoading = replaying && replaySnapshotRecord === null;
  const showReplayTimeline = canViewReplay;

  const zoomSpectate = useCallback((factor: number) => {
    boardRef.current?.zoomBy(factor);
  }, []);

  const lastReplayRoomRef = useRef<string | null>(roomIdentity);
  const lastStoreReplayRef = useRef<string | null>(storeSelectedReplayId);
  const autoReplayRequestRef = useRef<string | null>(null);

  const handleReplaySelect = useCallback((snapshotId: string) => {
    if (!canViewReplay) return;
    autoReplayRequestRef.current = snapshotId;
    setReplaySelection(snapshotId);
    // The store sets selectedReplayId immediately and skips the wire request
    // when the snapshot is already cached or pending.
    getReplaySnapshot(snapshotId);
  }, [canViewReplay, getReplaySnapshot]);

  const handleReplayExit = useCallback(() => {
    setReplaySelection(null);
    clearReplaySelection();
  }, [clearReplaySelection]);

  // Switching match/room drops local replay selection and request dedupe.
  useEffect(() => {
    if (lastReplayRoomRef.current === roomIdentity) return;
    lastReplayRoomRef.current = roomIdentity;
    autoReplayRequestRef.current = null;
    replayFocusRef.current = null;
    setReplaySelection(null);
  }, [roomIdentity]);

  // Replay inspection owns a temporary focus only. Returning to live/terminal
  // view restores the real MovePlan selection and queued path untouched.
  useEffect(() => {
    if (replaying) {
      replayFocusRef.current = planRef.current.selection;
      return;
    }
    replayFocusRef.current = null;
    const focus = planRef.current.selection;
    setPathSteps(planRef.current.steps);
    if (!focus) return;
    setSelected(focus);
    boardRef.current?.setSelected(focus.x, focus.y, selectionOptionsForMotion('none'));
  }, [replaying]);

  // When the store owns selectedReplayId, mirror its changes. Local selection
  // remains usable until the store adds those fields.
  useEffect(() => {
    if (lastStoreReplayRef.current === storeSelectedReplayId) return;
    lastStoreReplayRef.current = storeSelectedReplayId;
    setReplaySelection(storeSelectedReplayId);
  }, [storeSelectedReplayId]);

  // A selected snapshot that is not cached yet is fetched once even when the
  // selection came from the store rather than a click in this component.
  useEffect(() => {
    if (!replaySelectedId || replaySnapshotRecord) return;
    if (autoReplayRequestRef.current === replaySelectedId) return;
    autoReplayRequestRef.current = replaySelectedId;
    getReplaySnapshot(replaySelectedId);
  }, [replaySelectedId, replaySnapshotRecord, getReplaySnapshot]);

  const showNotice = useCallback(
    (text: string, tone: Notice['tone'] = 'info', durationMs = 2000) => {
      noticeIdRef.current += 1;
      setNotice({ id: noticeIdRef.current, text, tone });
      if (noticeTimerRef.current !== null) window.clearTimeout(noticeTimerRef.current);
      noticeTimerRef.current = window.setTimeout(() => setNotice(null), durationMs);
    },
    [],
  );
  const showNoticeRef = useRef(showNotice);
  showNoticeRef.current = showNotice;

  const clearGWait = useCallback(() => {
    gLatchRef.current.clear();
    const id = gWaitNoticeIdRef.current;
    gWaitNoticeIdRef.current = null;
    if (id === null || noticeIdRef.current !== id) return;
    if (noticeTimerRef.current !== null) {
      window.clearTimeout(noticeTimerRef.current);
      noticeTimerRef.current = null;
    }
    setNotice(null);
  }, []);
  const clearGWaitRef = useRef(clearGWait);
  clearGWaitRef.current = clearGWait;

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
    if (readOnlyRef.current) {
      // Spectating/replay only moves the inspection focus: no cancel command,
      // no path planning and no planning notice. Replay keeps its own focus so
      // an in-flight live MovePlan survives until the user returns.
      if (replaying) {
        const focus = { x, y };
        replayFocusRef.current = focus;
        setSelected(focus);
        boardRef.current?.setSelected(x, y, selectionOptionsForMotion('none'));
        return;
      }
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

  // The keyboard timer is long-lived: every step reads the latest game, plan,
  // playerId, mode and rate through refs instead of a stale render closure.
  const stepRef = useRef<(dx: number, dy: number, focusOnly: boolean) => StepOutcome>(
    () => 'ignored',
  );
  const performStep = useCallback((dx: number, dy: number, focusOnly: boolean): StepOutcome => {
    const currentGame = gameRef.current;
    if (!currentGame) return 'ignored';
    const board = boardRef.current;
    if (readOnlyRef.current) {
      // Spectating/replay never sends orders, so Shift has no extra effect
      // here: AWSD single steps and IJKL repeats both only move the focus.
      if (replayingRef.current) {
        const currentFocus = replayFocusRef.current
          ?? planRef.current.selection
          ?? selectedRef.current;
        if (!currentFocus) return 'ignored';
        const next = {
          x: currentFocus.x + dx,
          y: currentFocus.y + dy,
        };
        if (
          next.x < 0 || next.y < 0
          || next.x >= currentGame.width || next.y >= currentGame.height
        ) return 'blocked';
        replayFocusRef.current = next;
        setSelected(next);
        board?.setSelected(next.x, next.y, selectionOptionsForMotion('none'));
        return 'stepped';
      }
      // Spectators only glide the inspection focus; this mirrors the cursor
      // branch of planMove and never plans or sends a command.
      const moved = planCursorMove(planRef.current, currentGame, dx, dy);
      if (!moved) return 'blocked';
      applyPlan(moved, 'navigate');
      return 'stepped';
    }
    const currentPlayerId = playerIdRef.current;
    if (currentPlayerId === null) return 'ignored';
    if (focusOnly) {
      // Shift + movement only refocuses: existing steps, routeId and nextSeq
      // stay untouched, and finishing the old route never appends new orders.
      const from = planRef.current.selection;
      if (!from) return 'ignored';
      const next = { x: from.x + dx, y: from.y + dy };
      if (
        next.x < 0 || next.y < 0
        || next.x >= currentGame.width || next.y >= currentGame.height
      ) return 'blocked';
      const focused = refocusMovePlan(planRef.current, next);
      if (focused !== planRef.current) applyPlan(focused, 'navigate');
      return 'stepped';
    }
    const result = planMove(planRef.current, currentGame, currentPlayerId, dx, dy);
    // Map edges and known blockers both mean this held direction cannot make
    // progress; stop the repeat instead of retrying N times per second.
    if (result.action === 'ignored') return 'blocked';
    if (result.full) return 'full';
    if (result.command && result.plan.routeId) {
      const sent = sendMove(
        result.command.from,
        result.command.to,
        result.plan.routeId,
        result.command.seq,
        splitModeRef.current,
      );
      if (!sent) return 'disconnected';
      applyPlan(result.plan, 'navigate');
      return 'stepped';
    }
    if (result.action === 'cursor') {
      applyPlan(result.plan, 'navigate');
      return 'stepped';
    }
    return 'ignored';
  }, [applyPlan, sendMove]);
  stepRef.current = performStep;

  const moveKeyboardRef = useRef<MoveKeyboardController | null>(null);
  if (moveKeyboardRef.current === null) {
    moveKeyboardRef.current = new MoveKeyboardController({
      step: (dx, dy, focusOnly) => stepRef.current(dx, dy, focusOnly),
      rate: () => continuousMoveRateRef.current,
      schedule: (callback, delayMs) => window.setTimeout(callback, delayMs),
      cancel: (handle) => window.clearTimeout(handle),
      onFull: () => showNoticeRef.current('路径已排满（最多 128 步），请等待执行', 'info'),
      onDisconnected: () => showNoticeRef.current('尚未连接到服务器，移动未发出', 'blocked'),
    });
  }

  // The board lives for the whole match. React only owns the HUD and input
  // intent; movement, camera and all animation stay inside Pixi at 60 fps.
  useEffect(() => {
    const host = hostRef.current;
    // A direct spectator enters with playerId === null; the board still mounts
    // so WASD/IJKL focus movement, dragging, wheel zoom and C remain available
    // read-only.
    if (!host || !game) return;

    // A fresh match must never inherit the previous match's selected tile or
    // speculative path, even when this component instance stays mounted.
    planRef.current = createMovePlan();
    splitModeRef.current = false;
    manualMarkerRef.current = null;
    setSplitMode(false);
    setSelected(null);
    setPathSteps([]);

    const board = new PixiBoard(host, {
      localPlayerId: playerId ?? -1,
      onTileClick: (x, y) => tileClickRef.current(x, y),
      onTileRightClick: (x, y) => tileRightClickRef.current(x, y),
      // Preset maps open on the whole remembered world; the normal first
      // framing is the player's capital at the default zoom.
      fitMapOnStart: game.preset === true,
      spectating: readOnlyRef.current,
      quality: qualityRef.current,
    });
    board.setSplitMode(false);
    boardRef.current = board;
    board.updateState(game);

    // A spectator may have no base left (eliminated before mounting or after
    // a refresh), so seed the inspection focus at the map centre on mount.
    const ownBase = playerId === null ? null : findOwnBase(game, playerId);
    const base = ownBase ?? (readOnlyRef.current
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
    if (readOnly || !canToggleSplit(game, playerId, planRef.current.selection)) {
      applySplitMode(false);
    }
  }, [game, playerId, readOnly, splitMode, applySplitMode]);

  // Spectating/replay is a rendering gate, not a remount: hide the candidate
  // frame before paint, disable the selection-window clamp, and temporarily
  // hide the speculative path while the replay snapshot is on screen. Returning
  // to live restores the still-valid route without sending any command.
  useLayoutEffect(() => {
    const board = boardRef.current;
    if (!board) return;
    board.setSpectating(readOnly);
    if (readOnly) {
      board.setPath([]);
      return;
    }
    board.setPath(planRef.current.steps);
    const focus = planRef.current.selection;
    if (focus) board.setSelected(focus.x, focus.y, selectionOptionsForMotion('none'));
  }, [readOnly]);

  // The board owns marker drawing; this ref wiring only changes the local
  // persistent marker. A different tile moves it, the same tile toggles it off.
  const tileRightClickRef = useRef<(x: number, y: number) => void>(() => undefined);
  tileRightClickRef.current = (x, y) => {
    if (readOnlyRef.current) return;
    const current = manualMarkerRef.current;
    const next = current && sameTile(current, { x, y }) ? null : { x, y };
    manualMarkerRef.current = next;
    boardRef.current?.setManualMarker(next);
  };

  // Full-map spectators see every active player's current focus. Replay
  // snapshots deliberately show no live focuses over historical positions.
  useEffect(() => {
    boardRef.current?.setSpectatorFocuses(replaying ? [] : playerFocuses);
  }, [playerFocuses, replaying, game?.roomId]);

  // Players publish their own selected tile; the server fans it out only to
  // spectators/eliminated players, never to active opponents.
  useEffect(() => {
    if (!selected || readOnly || playerId === null) return;
    sendFocus(selected.x, selected.y);
  }, [selected, readOnly, playerId, sendFocus, game?.roomId]);

  // Push live snapshots/diffs into the renderer and seed the player's capital
  // once. While a replay node is selected the live game keeps advancing in the
  // store but never overwrites the frozen snapshot on the board.
  useEffect(() => {
    if (!game || replaying) return;
    const board = boardRef.current;
    if (!board) return;
    board.updateState(game);
    if (!planRef.current.selection) {
      const ownBase = playerId === null ? null : findOwnBase(game, playerId);
      const base = ownBase ?? (readOnlyRef.current
        ? { x: Math.floor(game.width / 2), y: Math.floor(game.height / 2) }
        : null);
      if (base) {
        applyPlan(createMovePlan(base), initialFocusMotion(game.preset === true, Boolean(ownBase)), board);
      }
    }
  }, [game, playerId, replaying, readOnly, applyPlan]);

  // A replay snapshot always uses the server's full view (visible === 1
  // everywhere). It is rendered read-only and replaces the live board state
  // until the user returns to live/terminal spectating.
  useEffect(() => {
    if (!replayBoardState) return;
    const board = boardRef.current;
    if (!board) return;
    board.setSpectating(true);
    board.updateState(replayBoardState);
    if (!planRef.current.selection) {
      applyPlan(createMovePlan({
        x: Math.floor(replayBoardState.width / 2),
        y: Math.floor(replayBoardState.height / 2),
      }), 'none', board);
    }
  }, [replayBoardState, applyPlan]);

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
      // A live player inspecting a replay still owns the in-flight route. Apply
      // receipts to the real plan silently; its visual path returns on exit.
      if (replayingRef.current) {
        planRef.current = result.plan;
        return;
      }
      // A blocked/repelled receipt drops only the held IJKL direction that
      // failed; other still-held directions continue. A closed route ends the
      // hold, and the existing bounce notice stays the only feedback.
      if (result.blocked) {
        moveKeyboardRef.current?.blockDirection(
          result.blocked.to.x - result.blocked.from.x,
          result.blocked.to.y - result.blocked.from.y,
        );
      } else if (result.closed) {
        moveKeyboardRef.current?.stopRepeat();
      }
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

  // First-sighting notices are private server events carried by the normal
  // tick. The client only presents them; the authoritative army change already
  // arrived in that tick's tiered diff, so there is no local prediction to
  // roll back and no additional request per tick.
  useEffect(() => {
    return onGameEvents((events) => {
      // Read the live seat/game/mode at event time so a tick already queued
      // while the room or mode changes never acts on a stale closure.
      const playerId = playerIdRef.current;
      if (playerId === null) return;
      const discovery = kingDiscoveryNoticeFor(events, playerId);
      if (!discovery) return;
      showNoticeRef.current(discovery.text, discovery.tone, discovery.durationMs);
      if (discovery.tone !== 'danger') return;
      // The owner's private danger alert also behaves like the first G press:
      // recenter on the own capital, stop any held IJKL repeat and arm the
      // latch so the next G only focuses. The danger notice above stays on
      // screen; no "press G again" prompt is shown, and the plan, selection,
      // focus and network are untouched.
      applyOwnKingDiscoveryAlert(discovery, {
        game: gameRef.current,
        playerId,
        readOnly: readOnlyRef.current,
        replaying: replayingRef.current,
        board: boardRef.current,
        stopRepeat: () => moveKeyboardRef.current?.stopRepeat(),
        latch: gLatchRef.current,
        clearGWaitNotice: () => {
          gWaitNoticeIdRef.current = null;
        },
      });
    });
  }, []);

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
    if (!readOnly || !game) return;
    if (planRef.current.selection !== null) return;
    applyPlan(createMovePlan({
      x: Math.floor(game.width / 2),
      y: Math.floor(game.height / 2),
    }), 'none');
  }, [readOnly, game, applyPlan]);

  const cancelRoute = useCallback((): boolean => {
    if (readOnlyRef.current) return false;
    if (planRef.current.steps.length === 0) return false;
    applyPlan(clearMovePlan(planRef.current), 'navigate');
    cancelMoves();
    showNotice('已停止行进并清除待执行路径', 'info');
    return true;
  }, [applyPlan, cancelMoves, showNotice]);

  const applyPlanRef = useRef(applyPlan);
  applyPlanRef.current = applyPlan;
  const applySplitModeRef = useRef(applySplitMode);
  applySplitModeRef.current = applySplitMode;
  const cancelRouteRef = useRef(cancelRoute);
  cancelRouteRef.current = cancelRoute;

  // Room switches, spectate/replay transitions, the settings popover and the
  // chat drawer all drop held keys and the two-press G latch. Blur,
  // visibilitychange, pointerdown and editable focus are handled by the
  // global input effect below.
  useEffect(() => {
    moveKeyboardRef.current?.reset();
    clearGWaitRef.current();
  }, [roomIdentity, readOnly, replaying, qualityMenuOpen, chatOpen]);

  useEffect(() => {
    const controller = moveKeyboardRef.current;
    if (!controller) return;

    const handleKeyDown = (event: KeyboardEvent) => {
      const key = event.key.toLowerCase();
      // OS auto-repeat is never a new user operation: it must not clear the
      // two-press G latch or interrupt a held IJKL repeat.
      if (event.repeat) return;
      const yielded = event.defaultPrevented
        || event.ctrlKey
        || event.metaKey
        || event.altKey
        || isEditableTarget(event.target)
        // The settings popover owns all keys while open (including Escape).
        || qualityMenuOpenRef.current;

      if (key === 'g') {
        if (yielded) {
          controller.stopRepeat();
          clearGWaitRef.current();
          return;
        }
        // G is an operation in its own right: it stops any held IJKL repeat,
        // even when there is no usable own capital in the current mode.
        controller.stopRepeat();
        const currentGame = gameRef.current;
        const currentPlayerId = playerIdRef.current;
        if (!currentGame || readOnlyRef.current || currentPlayerId === null) {
          clearGWaitRef.current();
          return;
        }
        const base = findOwnBase(currentGame, currentPlayerId);
        if (!base) {
          clearGWaitRef.current();
          return;
        }
        event.preventDefault();
        const board = boardRef.current;
        board?.recenter(base.x, base.y);
        if (!gLatchRef.current.press()) {
          showNoticeRef.current('再按 G 聚焦王城', 'info');
          gWaitNoticeIdRef.current = noticeIdRef.current;
          return;
        }
        gWaitNoticeIdRef.current = null;
        // Second press: refocus only. Old steps/routeId/nextSeq stay intact,
        // no order is sent, and the finished route never auto-continues.
        const focused = refocusMovePlan(planRef.current, base);
        if (focused !== planRef.current) applyPlanRef.current(focused, 'navigate');
        showNoticeRef.current('焦点已聚焦王城', 'info');
        return;
      }

      // Every other keydown invalidates the two-press G latch.
      clearGWaitRef.current();
      if (yielded) {
        controller.stopRepeat();
        return;
      }
      const currentGame = gameRef.current;
      if (!currentGame) return;
      const board = boardRef.current;
      const observing = readOnlyRef.current;

      if (key === 'shift') {
        controller.setShift(true);
        return;
      }
      if (Object.hasOwn(SINGLE_STEP_KEYS, key) || Object.hasOwn(CONTINUOUS_MOVE_KEYS, key)) {
        event.preventDefault();
        controller.keyDown(key, { shiftKey: event.shiftKey, repeat: event.repeat });
        return;
      }
      // Any non-movement shortcut is a deliberate interruption: never keep
      // issuing IJKL orders while the player cancels, zooms, splits or types
      // a modifier. Shift and movement keys were handled above.
      controller.stopRepeat();
      if (key === 'q') {
        if (observing) return; // cancelling a route is a troop-order action
        if (cancelRouteRef.current()) event.preventDefault();
        return;
      }
      if (key === 'r') {
        if (observing) return;
        const focus = planRef.current.selection;
        if (!canToggleSplit(currentGame, playerIdRef.current, focus)) return;
        event.preventDefault();
        const next = !splitModeRef.current;
        applySplitModeRef.current(next);
        showNoticeRef.current(splitModeNotice(next), 'info');
        return;
      }
      if (key === 'c') {
        const focus = replayingRef.current
          ? replayFocusRef.current ?? planRef.current.selection ?? selectedRef.current
          : planRef.current.selection ?? selectedRef.current;
        if (focus && board) {
          event.preventDefault();
          const tier = board.toggleFocusZoom(focus.x, focus.y);
          showNoticeRef.current(focusZoomNotice(observing, tier), 'info');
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

    const handleKeyUp = (event: KeyboardEvent) => {
      const key = event.key.toLowerCase();
      if (key === 'shift') {
        controller.setShift(false);
        return;
      }
      controller.keyUp(key, { shiftKey: event.shiftKey });
    };

    const clearHeldAndLatch = () => {
      controller.reset();
      clearGWaitRef.current();
    };
    const handleWheel = () => {
      // Zooming is a deliberate non-movement operation: stop issuing orders,
      // and invalidate the two-press G latch/prompt as well.
      controller.stopRepeat();
      clearGWaitRef.current();
    };
    const handleFocusIn = (event: FocusEvent) => {
      if (!isEditableTarget(event.target)) return;
      clearHeldAndLatch();
    };

    window.addEventListener('keydown', handleKeyDown);
    window.addEventListener('keyup', handleKeyUp);
    window.addEventListener('pointerdown', clearHeldAndLatch, true);
    window.addEventListener('wheel', handleWheel, { passive: true });
    window.addEventListener('blur', clearHeldAndLatch);
    document.addEventListener('visibilitychange', clearHeldAndLatch);
    document.addEventListener('focusin', handleFocusIn, true);

    return () => {
      window.removeEventListener('keydown', handleKeyDown);
      window.removeEventListener('keyup', handleKeyUp);
      window.removeEventListener('pointerdown', clearHeldAndLatch, true);
      window.removeEventListener('wheel', handleWheel);
      window.removeEventListener('blur', clearHeldAndLatch);
      document.removeEventListener('visibilitychange', clearHeldAndLatch);
      document.removeEventListener('focusin', handleFocusIn, true);
      // Clear any pending repeat without disposing: StrictMode remounts the
      // effect and must be able to reuse the same controller.
      controller.reset();
    };
  }, []);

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
          rating: roomPlayer?.rating ?? player.rating ?? 0,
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
      className={`game-screen ${readOnly ? 'is-spectating' : ''} ${replaying ? 'is-replaying' : ''} ${chatOpen ? 'chat-open' : ''}`}
      data-game-room={game.roomId}
      data-spectating={spectating ? 'true' : 'false'}
      data-replaying={replaying ? 'true' : 'false'}
      data-readonly={readOnly ? 'true' : 'false'}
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
            <strong>{room ? '房间' : '战场'}</strong>
            <span className="room-code">{room?.id ?? '——'}</span>
            {room && (
              <span
                className={`game-mode-chip ${room.rated ? 'is-rated' : 'is-casual'}`}
                title={room.rated ? '计分对局：结算会调整 rating' : '休闲对局：结算不改变 rating'}
              >
                <i aria-hidden="true" />
                {room.rated ? '计分' : '休闲'}
              </span>
            )}
          </div>
          <span className="turn-caption">迷雾将军 · {connectionLabel} · {totalPlayers} 位指挥官</span>
        </div>
      </header>

      <div className="game-hud game-quality-host">
        <QualityMenu variant="game" />
      </div>

      <div className={`game-hud game-right-rail ${showReplayTimeline ? 'has-replay' : ''}`}>
      <section className="leaderboard-panel" aria-label="实时排行榜">
        <div className="leaderboard-heading">
          <span><i className="live-pip" aria-hidden="true" />战场排行</span>
          <div className="leaderboard-heading-tools">
            <small>实时战报</small>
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
                    <PlayerLabel
                      username={entry.nickname}
                      rating={entry.rating}
                      size="xs"
                      className="leaderboard-player-label"
                    />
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
        {showReplayTimeline && (
          <ReplayTimeline
            entries={replayTimeline}
            players={replayPlayers}
            selectedSnapshotId={replaySelectedId}
            onSelect={handleReplaySelect}
            onClearSelection={handleReplayExit}
            ended={gameEnded !== null}
            loadingSnapshotId={replayLoading ? replaySelectedId : null}
            ranking={gameEndedRanking}
            rated={gameEndedRated}
          />
        )}
      </div>

      <section
        className={`game-hud player-dock ${readOnly ? 'is-spectating' : ''} ${replaying ? 'is-replaying' : ''}`}
        aria-label={readOnly ? (replaying ? '复盘视角' : '旁观视角') : '我方状态'}
        style={{
          '--player-color': readOnly ? '#7e94b6' : own?.color ?? '#22d3ee',
        } as CSSProperties}
      >
        {readOnly ? (
          <>
            <div className="player-dock-head">
              <span className="dock-kicker">{replaying ? '复盘快照' : gameEnded ? '对局结束' : eliminated ? '已阵亡' : '观察者'}</span>
              <strong>{replaying ? '只读复盘' : gameEnded ? '终局旁观' : eliminated ? '阵亡旁观' : '全图视野'}</strong>
            </div>
            <div className="player-dock-metrics spectator-dock-metrics">
              <div><span>范围</span><b>全图</b></div>
              <div><span>焦点 X</span><b>{selected ? selected.x : '—'}</b></div>
              <div><span>焦点 Y</span><b>{selected ? selected.y : '—'}</b></div>
            </div>
            <div className="player-dock-sub">
            <span>{replaying ? 'AWSD 单步 · IJKL 连发 · 不出兵' : '只移动焦点，不出兵'}</span>
              <span>回合 {turnLabel}</span>
            </div>
          </>
        ) : (
          <>
            <div className="player-dock-head">
              <span className="dock-kicker">我方指挥官</span>
              {own ? (
                <PlayerLabel
                  username={own.nickname}
                  rating={own.rating}
                  size="xs"
                  className="player-dock-player-label"
                />
              ) : (
                <strong>观察中</strong>
              )}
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
        {readOnly ? (
          <>
            <span className="control-hint">
              <span className="key-group"><kbd>W</kbd><kbd>A</kbd><kbd>S</kbd><kbd>D</kbd></span>单步巡视
            </span>
            <span className="control-hint">
              <span className="key-group"><kbd>I</kbd><kbd>J</kbd><kbd>K</kbd><kbd>L</kbd></span>连发巡视
            </span>
            <span className="control-hint"><kbd>Shift</kbd>只移焦点</span>
            <span className="control-hint control-hint-aux"><kbd>拖动</kbd>平移</span>
            <span className="control-hint control-hint-aux"><kbd>C</kbd>焦点 · 近/远景</span>
            <span className="control-hint control-hint-aux"><kbd>滚轮</kbd>缩放</span>
            <span className="control-hint control-queue spectator-control-note">{replaying ? '复盘中 · 不出兵' : '旁观中 · 不出兵'}</span>
          </>
        ) : (
          <>
            <span className="control-hint">
              <span className="key-group"><kbd>W</kbd><kbd>A</kbd><kbd>S</kbd><kbd>D</kbd></span>单步
            </span>
            <span className="control-hint">
              <span className="key-group"><kbd>I</kbd><kbd>J</kbd><kbd>K</kbd><kbd>L</kbd></span>连发
            </span>
            <span className="control-hint"><kbd>Shift</kbd>只移焦点</span>
            <span className="control-hint"><kbd>G</kbd>回王城 · 再按聚焦</span>
            <span className="control-hint"><kbd>Q</kbd>清队列</span>
            <span className="control-hint"><kbd>R</kbd>50%</span>
            <span className="control-hint control-hint-aux"><kbd>拖动</kbd>平移</span>
            <span className="control-hint control-hint-aux"><kbd>C</kbd>焦点/远景</span>
            <span className="control-hint control-hint-aux"><kbd>滚轮</kbd>缩放</span>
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

      {readOnly && (
        <div className="game-hud spectator-zoom" role="group" aria-label="地图缩放">
          <button
            type="button"
            className="spectator-zoom-button"
            onClick={() => zoomSpectate(0.86)}
            aria-label="缩小地图"
            title="缩小地图"
          >
            −
          </button>
          <button
            type="button"
            className="spectator-zoom-button"
            onClick={() => zoomSpectate(1.16)}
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
          role={notice.tone === 'danger' ? 'alert' : 'status'}
          aria-live={notice.tone === 'danger' ? 'assertive' : 'polite'}
        >
          <span className="notice-icon" aria-hidden="true">
            {notice.tone === 'blocked' || notice.tone === 'danger' ? '!' : '◆'}
          </span>
          <span>{notice.text}</span>
        </div>
      )}

      {spectating && !replaying && (
        gameEnded || eliminated ? (
          <SpectatorBanner
            mode={gameEnded ? 'ended' : 'eliminated'}
            onBack={leaveRoom}
            leaveButtonRef={spectatorLeaveRef}
          />
        ) : (
          <div className="game-hud spectator-banner-slot">
            <aside
              className="spectator-banner spectator-banner-spectating"
              aria-label="旁观状态"
            >
              <span className="spectator-banner-pip" aria-hidden="true" />
              <strong className="spectator-banner-label">旁观中</strong>
              <span className="spectator-banner-hint">
                点击跳转或 AWSD 单步 · IJKL 连发巡视焦点
                <span className="spectator-banner-keys"> · Shift 只移焦点 · C 回焦点 · 滚轮缩放</span>
              </span>
              <button
                ref={spectatorLeaveRef}
                type="button"
                className="spectator-banner-leave"
                onClick={leaveRoom}
              >
                返回大厅
              </button>
            </aside>
          </div>
        )
      )}
    </div>
  );
}
