import { randomUUID } from 'node:crypto';
import { WebSocket } from 'ws';
import {
  advanceTick,
  computeView,
  createGame,
  createFullView,
  countPlayerTiles,
  diffViews,
  eliminatePlayer as eliminateGamePlayer,
  hashSeed,
  MapTooSmallError,
  resolveKingDiscoveries,
  resolveMoves,
  serializeView,
  TileType,
  type GameConfig,
  type GameEvent,
  type GameState,
  type MapBlueprint,
  type MoveCommand,
  type Position,
  type TileDiff,
  type ViewState,
} from '@generals/game-core';
import {
  decodeCityArmies,
  decodeTileGrid,
  encodeServerMessage,
  type ChatMessage,
  type IncomeRules,
  type MatchRankingEntry,
  type PlayerIncome,
  type PlayerFocus,
  type PlayerStanding,
  type ReplayTimelineEntry,
  type RoomPhase,
  type RoomSettings,
  type RoomState,
  type RoomSummary,
  type ServerToClientMessage,
} from '@generals/protocol';
import { DEFAULT_READY_COUNTDOWN_MS, PLAYER_COLORS } from './config.js';
import type { MapStore } from './mapStore.js';
import type { Session } from './session.js';
import {
  cloneGameState,
  eventForPlayer,
  eventVisibleToPlayer,
  isBackpressured,
  predictStandings,
  predictViewEconomy,
  sameIncome,
  sameRoomSummary,
  sameStandings,
  sendEncoded,
  sendRaw,
} from './roomSupport.js';
import {
  buildFallbackRanking,
  computeAuthoritativeSummary,
  projectRoomState,
  projectRoomSummary,
  shouldCaptureReplaySnapshot,
} from './roomProjection.js';
import { validateRoomSettingsPatch } from './roomSettings.js';

export { eventVisibleToPlayer } from './roomSupport.js';

export class RoomError extends Error {
  /** Set when the room already broadcast this failure to every connected player. */
  broadcasted = false;
  constructor(public code: string, message: string) {
    super(message);
    this.name = 'RoomError';
  }
}

export interface MatchSettlementPlayer {
  playerId: number;
  userId: number;
  username: string;
  kills: number;
  deathTick: number | null;
  rating: number;
}

export interface MatchSettlementInput {
  matchId: string;
  roomId: string;
  mapId: string | null;
  mapName: string | null;
  rated: boolean;
  startedAt: number;
  endedAt: number;
  endReason: string;
  winnerPlayerId: number | null;
  players: MatchSettlementPlayer[];
}

export interface MatchSettlementResult {
  matchId: string | null;
  ranking: MatchRankingEntry[];
}

export type RoomSettlementCallback = (input: MatchSettlementInput) => MatchSettlementResult;

interface SpectatorDelivery {
  view: ViewState;
  tick: number;
  standings: PlayerStanding[];
  income: PlayerIncome[];
}

interface PendingMove {
  routeId: string;
  seq: number;
  from: Position;
  to: Position;
  split?: boolean;
}

interface RoomPlayer {
  id: number;
  userId: number;
  session: Session;
  nickname: string;
  rating: number;
  color: string;
  socket: WebSocket | null;
  connected: boolean;
  voted: boolean;
  eliminated: boolean;
  /** True while watching the full map after elimination (and after game end). */
  spectating: boolean;
  kills: number;
  deathTick: number | null;
  /** Latest selected tile while alive; cleared on elimination/disconnect. */
  focus: Position | null;
  pendingMoves: PendingMove[];
  activeRoute: { id: string; nextSeq: number } | null;
  retiredRoutes: string[];
  /** Fog-filtered events held while this socket is under backpressure. */
  pendingEvents: GameEvent[];
  /** Last computed view only while this seat is behind its last sent view. */
  deferredView: ViewState | null;
}

// Queued moves per player; keep in sync with MAX_PLANNED_MOVES in the web client.
const MAX_PENDING_MOVES = 128;
const EMPTY_EVENTS: GameEvent[] = [];

export class Room {
  readonly id: string;
  readonly config: GameConfig;
  settings: RoomSettings;
  rated = true;
  readonly createdAt = Date.now();
  startedAt: number | null = null;
  mapId: string | null = null;
  mapName: string | null = null;
  phase: RoomPhase = 'waiting';
  hostId: number | null = null;
  readonly players = new Map<number, RoomPlayer>();
  private readonly spectators = new Set<Session>();
  /** Last full-map baseline delivered to each live spectator. */
  private readonly spectatorViews = new Map<Session, SpectatorDelivery>();
  private game: GameState | null = null;
  /** Last views successfully delivered to each player, and the tick they represent. */
  private views = new Map<number, ViewState>();
  private viewTicks = new Map<number, number>();
  private readonly terrainMemory = new Map<number, Uint8Array>();
  /** Standings and income summary the client currently has at viewTicks. */
  private readonly publishedStandings = new Map<number, PlayerStanding[]>();
  private readonly publishedIncome = new Map<number, PlayerIncome[]>();
  /** One-shot king-sighting ledger for the current match: "observer:owner". */
  private readonly discoveredKingPairs = new Set<string>();
  private lastSummary: RoomSummary | null = null;
  private timer: NodeJS.Timeout | null = null;
  private countdownTimer: NodeJS.Timeout | null = null;
  private countdownEndsAt: number | null = null;
  private readonly disconnectTimers = new Map<number, NodeJS.Timeout>();
  private readonly disconnectDeadlines = new Map<number, number>();
  private endReason = 'ended';
  private matchId: string | null = null;
  private replayTimeline: ReplayTimelineEntry[] = [];
  private readonly replaySnapshots = new Map<string, { tick: number; state: GameState }>();
  private snapshotCounter = 0;
  private settlement: MatchSettlementResult | null = null;

  constructor(
    id: string,
    config: GameConfig,
    private readonly onChanged: () => void,
    private readonly onEmpty: () => void,
    private readonly disconnectGraceMs = 30000,
    private readonly mapStore?: MapStore,
    private readonly settleMatch?: RoomSettlementCallback,
    private readonly readyCountdownMs: number = DEFAULT_READY_COUNTDOWN_MS,
  ) {
    this.id = id;
    this.config = config;
    this.settings = {
      speed: 1,
      width: config.width,
      height: config.height,
      mountainRatio: config.mountainRatio,
      cityRatio: config.cityRatio,
      hideMountainsCities: false,
    };
    this.lastSummary = this.summary();
  }

  private effectiveTickMs(): number {
    return Math.max(20, Math.round(this.config.tickMs / this.settings.speed));
  }

  private effectiveConfig(): GameConfig {
    return {
      ...this.config,
      width: this.settings.width,
      height: this.settings.height,
      tickMs: this.effectiveTickMs(),
      maxPlayers: this.config.maxPlayers,
      mountainRatio: this.settings.mountainRatio,
      cityRatio: this.settings.cityRatio,
    };
  }

  private resetVotes(): void {
    for (const player of this.players.values()) player.voted = false;
  }

  private requiredVotes(): number {
    return Math.ceil(this.players.size * 0.7);
  }

  private countdownRemainingMs(now = Date.now()): number | null {
    if (this.countdownEndsAt === null) return null;
    return Math.max(0, this.countdownEndsAt - now);
  }

  private clearStartCountdown(): boolean {
    const active = this.countdownTimer !== null || this.countdownEndsAt !== null;
    if (this.countdownTimer) {
      clearTimeout(this.countdownTimer);
      this.countdownTimer = null;
    }
    this.countdownEndsAt = null;
    return active;
  }

  private cancelStartCountdown(): void {
    if (this.clearStartCountdown()) this.resetVotes();
  }

  private assertNoStartCountdown(): void {
    if (this.countdownEndsAt !== null) {
      throw new RoomError('COUNTDOWN_ACTIVE', '准备倒计时进行中，请稍候');
    }
  }

  private beginStartCountdown(): void {
    if (this.readyCountdownMs <= 0) {
      this.broadcastRoomState();
      this.startGame();
      return;
    }
    this.clearStartCountdown();
    this.countdownEndsAt = Date.now() + this.readyCountdownMs;
    const timer = setTimeout(() => {
      if (this.countdownTimer !== timer) return;
      this.countdownTimer = null;
      this.countdownEndsAt = null;
      this.startGame();
    }, this.readyCountdownMs);
    timer.unref?.();
    this.countdownTimer = timer;
    this.broadcastRoomState();
  }

  setRated(playerId: number, rated: boolean): void {
    if (this.phase !== 'waiting') {
      throw new RoomError('ROOM_NOT_WAITING', '对局已经开始，不能修改计分类型');
    }
    if (this.hostId !== playerId) {
      throw new RoomError('NOT_HOST', '只有房主可以修改计分类型');
    }
    this.assertNoStartCountdown();
    if (this.rated === rated) return;
    this.rated = rated;
    this.resetVotes();
    this.broadcastRoomState();
  }

  transferHost(actorPlayerId: number, targetPlayerId: number): void {
    if (this.phase !== 'waiting') {
      throw new RoomError('ROOM_NOT_WAITING', '对局已经开始，不能转让房主');
    }
    if (this.hostId !== actorPlayerId) {
      throw new RoomError('NOT_HOST', '只有房主可以转让房主');
    }
    this.assertNoStartCountdown();
    if (actorPlayerId === targetPlayerId) return;
    const target = this.players.get(targetPlayerId);
    if (!target) throw new RoomError('PLAYER_NOT_FOUND', '目标玩家不在房间中');
    if (!target.connected) throw new RoomError('PLAYER_OFFLINE', '只能把房主转让给在线玩家');
    this.hostId = targetPlayerId;
    this.broadcastRoomState();
  }

  /**
   * Host-only lobby settings. Changing rules clears every ready vote so a
   * stale vote can never auto-start the room under the new settings.
   */
  updateSettings(playerId: number, patch: Partial<RoomSettings>): void {
    if (this.phase !== 'waiting') {
      throw new RoomError('ROOM_NOT_WAITING', '对局已经开始，不能修改房间设置');
    }
    if (this.hostId !== playerId) {
      throw new RoomError('NOT_HOST', '只有房主可以修改房间设置');
    }
    this.assertNoStartCountdown();
    const validated = validateRoomSettingsPatch(this.settings, patch);
    if (!validated.ok) {
      throw new RoomError(validated.code, validated.message);
    }
    this.settings = validated.settings;
    this.resetVotes();
    this.broadcastRoomState();
  }

  /** Host-only map choice while waiting; null restores random generation. */
  setMap(playerId: number, mapId: string | null): void {
    if (this.phase !== 'waiting') {
      throw new RoomError('ROOM_NOT_WAITING', '对局已经开始，不能修改地图');
    }
    if (this.hostId !== playerId) {
      throw new RoomError('NOT_HOST', '只有房主可以选择地图');
    }
    this.assertNoStartCountdown();
    if (mapId === null) {
      this.mapId = null;
      this.mapName = null;
    } else {
      const detail = this.mapStore?.get(mapId.trim());
      if (!detail) throw new RoomError('MAP_NOT_FOUND', '地图不存在或已失效');
      this.mapId = detail.id;
      this.mapName = detail.name;
    }
    this.resetVotes();
    this.broadcastRoomState();
  }

  /** Clear a deleted preset only while the room is still waiting. */
  handleMapDeleted(mapId: string): void {
    if (this.phase !== 'waiting' || this.mapId !== mapId) return;
    this.cancelStartCountdown();
    this.mapId = null;
    this.mapName = null;
    this.resetVotes();
    this.broadcastRoomState();
  }

  private connectedPlayers(): RoomPlayer[] {
    return [...this.players.values()]
      .filter((player) => player.connected)
      .sort((a, b) => a.id - b.id);
  }

  private activePlayers(): RoomPlayer[] {
    return [...this.players.values()].filter((player) => !player.eliminated);
  }

  private isSpectatingPlayer(player: RoomPlayer): boolean {
    return player.spectating || player.eliminated || this.phase === 'ended';
  }

  private canAutoStart(): boolean {
    if (this.phase !== 'waiting' || this.countdownEndsAt !== null || this.players.size < 2) {
      return false;
    }
    if ([...this.players.values()].some((player) => !player.connected)) return false;
    const voted = [...this.players.values()].filter((player) => player.voted).length;
    return voted >= this.requiredVotes();
  }

  private clearDisconnectTimer(playerId: number): void {
    const timer = this.disconnectTimers.get(playerId);
    if (timer) {
      clearTimeout(timer);
      this.disconnectTimers.delete(playerId);
    }
    this.disconnectDeadlines.delete(playerId);
  }

  private clearAllDisconnectTimers(): void {
    for (const timer of this.disconnectTimers.values()) clearTimeout(timer);
    this.disconnectTimers.clear();
    this.disconnectDeadlines.clear();
  }

  private reassignHostIfMissing(): void {
    if (this.hostId !== null && this.players.has(this.hostId)) return;
    const connected = this.connectedPlayers();
    const fallback: RoomPlayer | undefined = connected[0] ?? this.players.values().next().value;
    this.hostId = fallback?.id ?? null;
  }

  private clearPlayerDelivery(playerId: number): void {
    this.views.delete(playerId);
    this.viewTicks.delete(playerId);
    this.publishedStandings.delete(playerId);
    this.publishedIncome.delete(playerId);
  }

  private removePlayerImmediately(playerId: number): boolean {
    const player = this.players.get(playerId);
    if (!player) return this.isEmpty();

    this.cancelStartCountdown();
    this.clearDisconnectTimer(playerId);
    this.players.delete(playerId);
    this.clearPlayerDelivery(playerId);
    if (this.hostId === playerId) {
      const connected = this.connectedPlayers();
      const fallback: RoomPlayer | undefined = connected[0] ?? this.players.values().next().value;
      this.hostId = fallback?.id ?? null;
    }
    this.broadcastRoomState();
    return this.isEmpty();
  }

  summary(): RoomSummary {
    return projectRoomSummary({
      id: this.id,
      phase: this.phase,
      rated: this.rated,
      createdAt: this.createdAt,
      startedAt: this.startedAt,
      hostId: this.hostId,
      maxPlayers: this.config.maxPlayers,
      mapName: this.mapName,
      players: this.players.values(),
    });
  }

  state(): RoomState {
    return projectRoomState({
      id: this.id,
      phase: this.phase,
      rated: this.rated,
      createdAt: this.createdAt,
      startedAt: this.startedAt,
      hostId: this.hostId,
      maxPlayers: this.config.maxPlayers,
      tickMs: this.effectiveTickMs(),
      baseTickMs: this.config.tickMs,
      settings: this.settings,
      mapId: this.mapId,
      mapName: this.mapName,
      players: this.players.values(),
      requiredVotes: this.requiredVotes(),
      countdownRemainingMs: this.countdownRemainingMs(),
      canStart: this.phase === 'waiting' && this.canAutoStart(),
    });
  }

  isEmpty(): boolean {
    return this.players.size === 0 && this.spectators.size === 0;
  }

  isOpenForJoin(): boolean {
    return (
      this.phase === 'waiting' &&
      this.countdownEndsAt === null &&
      this.players.size < this.config.maxPlayers
    );
  }

  isListed(): boolean {
    return (
      this.players.size > 0 &&
      (this.phase === 'waiting' || this.phase === 'playing')
    );
  }

  isCurrentConnection(playerId: number, socket: WebSocket): boolean {
    return this.players.get(playerId)?.socket === socket;
  }

  private allSockets(): WebSocket[] {
    const sockets: WebSocket[] = [];
    for (const player of this.players.values()) {
      if (player.connected && player.socket) sockets.push(player.socket);
    }
    for (const spectator of this.spectators) sockets.push(spectator.socket);
    return sockets;
  }

  broadcastRoomState(): void {
    const summary = this.summary();
    const message: ServerToClientMessage = { type: 'roomState', room: this.state() };
    this.broadcast(message);
    // Vote/settings/elimination updates change roomState but not the lobby
    // summary. Avoid re-encoding and rebroadcasting an identical room list.
    if (!sameRoomSummary(this.lastSummary, summary)) {
      this.lastSummary = summary;
      this.onChanged();
    }
  }

  private broadcastError(code: string, message: string): void {
    const errorMessage: ServerToClientMessage = { type: 'error', code, message };
    const encoded = encodeServerMessage(errorMessage);
    for (const socket of this.allSockets()) sendEncoded(socket, encoded);
  }

  private broadcast(message: ServerToClientMessage): void {
    const encoded = encodeServerMessage(message);
    for (const socket of this.allSockets()) sendEncoded(socket, encoded);
  }

  hasSeatedUser(userId: number): boolean {
    return [...this.players.values()].some((player) => player.userId === userId);
  }

  assertJoinable(session: Session): void {
    if (this.phase !== 'waiting') {
      throw new RoomError('ROOM_NOT_WAITING', '对局已经开始，请选择旁观');
    }
    this.assertNoStartCountdown();
    if (this.players.size >= this.config.maxPlayers) {
      throw new RoomError('ROOM_FULL', '房间已满');
    }
    if ([...this.players.values()].some((player) => player.userId === session.user.id)) {
      throw new RoomError('ALREADY_SEATED', '你已经在房间中');
    }
  }

  private allocatePlayerId(): number {
    for (let id = 1; id <= this.config.maxPlayers; id += 1) {
      if (!this.players.has(id)) return id;
    }
    throw new RoomError('ROOM_FULL', '房间已满');
  }

  join(session: Session): RoomPlayer {
    const existing = [...this.players.values()].find(
      (player) => player.userId === session.user.id,
    );
    if (existing) {
      this.clearDisconnectTimer(existing.id);
      existing.pendingMoves = [];
      existing.pendingEvents = [];
      existing.deferredView = null;
      this.retireRoute(existing, existing.activeRoute?.id);
      if (
        existing.socket &&
        existing.socket !== session.socket &&
        existing.socket.readyState === WebSocket.OPEN
      ) {
        try {
          existing.socket.close(4000, 'Replaced by new connection');
        } catch {
          // Ignore stale socket close errors.
        }
      }
      existing.socket = session.socket;
      existing.session = session;
      existing.connected = true;
      existing.rating = session.user.rating;
      session.roomId = this.id;
      session.playerId = existing.id;

      sendRaw(session.socket, {
        type: 'joined',
        roomId: this.id,
        role: 'player',
        playerId: existing.id,
      });
      this.sendGameStateToPlayer(existing);
      this.broadcastRoomState();
      return existing;
    }

    this.assertJoinable(session);
    const id = this.allocatePlayerId();
    const player: RoomPlayer = {
      id,
      userId: session.user.id,
      session,
      nickname: session.user.username,
      rating: session.user.rating,
      color: PLAYER_COLORS[(id - 1) % PLAYER_COLORS.length],
      socket: session.socket,
      connected: true,
      voted: false,
      eliminated: false,
      spectating: false,
      kills: 0,
      deathTick: null,
      focus: null,
      pendingMoves: [],
      activeRoute: null,
      retiredRoutes: [],
      pendingEvents: [],
      deferredView: null,
    };
    this.players.set(id, player);
    if (this.hostId === null) this.hostId = id;

    session.roomId = this.id;
    session.playerId = id;

    sendRaw(session.socket, {
      type: 'joined',
      roomId: this.id,
      role: 'player',
      playerId: id,
    });
    this.broadcastRoomState();
    return player;
  }

  spectate(session: Session): void {
    if (this.phase === 'waiting') {
      throw new RoomError('ROOM_NOT_PLAYING', '房间尚未开局，请加入房间');
    }
    this.spectators.add(session);
    session.roomId = this.id;
    session.playerId = null;
    sendRaw(session.socket, {
      type: 'joined',
      roomId: this.id,
      role: 'spectator',
      playerId: null,
    });
    sendRaw(session.socket, { type: 'roomState', room: this.state() });
    this.sendGameStateToSpectator(session);
    this.sendTimelineToSocket(session);
  }

  leaveSpectator(session: Session): void {
    this.spectators.delete(session);
    this.spectatorViews.delete(session);
    if (session.roomId === this.id && session.playerId === null) session.roomId = null;
    if (this.isEmpty()) this.onEmpty();
  }
  private gameStartedMessage(): Extract<ServerToClientMessage, { type: 'gameStarted' }> | null {
    const game = this.game;
    if (!game) return null;
    const { standings, income } = this.authoritativeSummary(game);
    return {
      type: 'gameStarted',
      roomId: this.id,
      tick: game.tick,
      width: game.width,
      height: game.height,
      preset: game.presetIntel !== null || this.mapId !== null,
      rated: this.rated,
      players: game.players.map((player) => ({ ...player })),
      standings,
      incomeRules: {
        baseIncome: game.config.baseIncome,
        cityIncome: game.config.cityIncome,
        globalEveryTicks: game.config.globalIncomeEveryTicks,
      },
      income,
    };
  }

  private snapshotMessage(state: GameState): Extract<ServerToClientMessage, { type: 'snapshot' }> {
    const { standings, income } = this.authoritativeSummary(state);
    return {
      type: 'snapshot',
      tick: state.tick,
      view: serializeView(createFullView(state)),
      standings,
      income,
    };
  }

  private gameEndedMessage(): Extract<ServerToClientMessage, { type: 'gameEnded' }> {
    const game = this.game;
    const winnerId = game?.winnerId ?? null;
    const winner = winnerId !== null ? this.players.get(winnerId) : undefined;
    return {
      type: 'gameEnded',
      winnerId,
      winnerName: winner?.nickname ?? null,
      tick: game?.tick ?? 0,
      reason: this.endReason,
      rated: this.rated,
      ranking: this.settlement?.ranking ?? [],
    };
  }

  private sendGameStateToPlayer(player: RoomPlayer): void {
    const started = this.gameStartedMessage();
    if (!started || !this.game) return;
    const game = this.game;
    const startedDelivered = sendRaw(player.socket, started);
    const { standings, income } = this.authoritativeSummary(game);
    const view = this.isSpectatingPlayer(player)
      ? createFullView(game)
      : this.computePlayerView(player.id);
    if (!view) return;
    // The snapshot is the new delivery baseline. If this player was offline
    // while ticks advanced, the next delta must start here rather than from
    // a stale pre-disconnect view.
    const snapshotDelivered = sendRaw(player.socket, {
      type: 'snapshot',
      tick: game.tick,
      view: serializeView(view),
      standings,
      income,
    });
    player.deferredView = null;
    if (startedDelivered && snapshotDelivered) {
      this.views.set(player.id, view);
      this.viewTicks.set(player.id, game.tick);
      this.publishedStandings.set(player.id, standings);
      this.publishedIncome.set(player.id, income);
    } else {
      this.clearPlayerDelivery(player.id);
    }
    this.sendTimelineToSocket(player.session);
    if (this.phase === 'ended') sendRaw(player.socket, this.gameEndedMessage());
  }

  private sendGameStateToSpectator(session: Session): void {
    if (!this.game) return;
    const started = this.gameStartedMessage();
    if (started) sendRaw(session.socket, started);
    const view = createFullView(this.game);
    const { standings, income } = this.authoritativeSummary(this.game);
    const snapshotDelivered = sendRaw(session.socket, {
      type: 'snapshot',
      tick: this.game.tick,
      view: serializeView(view),
      standings,
      income,
    });
    if (snapshotDelivered) {
      this.spectatorViews.set(session, {
        view,
        tick: this.game.tick,
        standings,
        income,
      });
    }
    if (this.phase === 'ended') sendRaw(session.socket, this.gameEndedMessage());
  }

  /** Replay data is full-map intel: only spectators and eliminated players qualify. */
  private canViewReplay(session: Session): boolean {
    if (session.roomId !== this.id) return false;
    if (this.spectators.has(session)) return true;
    if (session.playerId === null) return false;
    const player = this.players.get(session.playerId);
    return Boolean(
      player
      && player.session === session
      && player.socket === session.socket
      && this.isSpectatingPlayer(player),
    );
  }

  private sendTimelineToSocket(session: Session): void {
    if (!this.canViewReplay(session)) return;
    sendRaw(session.socket, { type: 'replayTimeline', entries: this.replayTimeline });
    this.sendPlayerFocuses(session);
  }

  private initializePlayerFocuses(state: GameState): void {
    for (const player of this.players.values()) {
      player.focus = null;
      if (!player.connected) continue;
      for (let idx = 0; idx < state.width * state.height; idx += 1) {
        if (state.terrain[idx] !== TileType.Base || state.owner[idx] !== player.id) continue;
        const x = idx % state.width;
        player.focus = { x, y: (idx - x) / state.width };
        break;
      }
    }
  }

  private sendPlayerFocuses(session: Session): void {
    if (!this.canViewReplay(session)) return;
    const focuses: PlayerFocus[] = [];
    for (const player of this.players.values()) {
      if (!player.focus) continue;
      focuses.push({ playerId: player.id, position: { ...player.focus } });
    }
    sendRaw(session.socket, { type: 'playerFocuses', focuses });
  }

  private broadcastPlayerFocus(playerId: number, position: Position | null): void {
    for (const spectator of this.spectators) {
      if (!this.canViewReplay(spectator)) continue;
      sendRaw(spectator.socket, { type: 'playerFocus', playerId, position });
    }
    for (const player of this.players.values()) {
      if (!this.isSpectatingPlayer(player) || !this.canViewReplay(player.session)) continue;
      sendRaw(player.session.socket, { type: 'playerFocus', playerId, position });
    }
  }

  setPlayerFocus(playerId: number, x: number, y: number): void {
    if (this.phase !== 'playing' || !this.game) return;
    const player = this.players.get(playerId);
    if (!player || !player.connected || player.eliminated) return;
    if (
      !Number.isInteger(x) || !Number.isInteger(y)
      || x < 0 || y < 0 || x >= this.game.width || y >= this.game.height
    ) return;
    if (player.focus?.x === x && player.focus.y === y) return;
    player.focus = { x, y };
    this.broadcastPlayerFocus(playerId, player.focus);
  }

  /** Never broadcast full replay metadata to still-active players. */
  private broadcastReplayTimeline(): void {
    for (const spectator of this.spectators) this.sendTimelineToSocket(spectator);
    for (const player of this.players.values()) this.sendTimelineToSocket(player.session);
  }

  sendReplaySnapshot(session: Session, snapshotId: string): void {
    if (session.roomId !== this.id) {
      throw new RoomError('NOT_IN_ROOM', '你不在该房间中');
    }
    if (!this.canViewReplay(session)) {
      throw new RoomError('REPLAY_FORBIDDEN', '只有旁观者或已阵亡玩家可以查看复盘快照');
    }
    const snapshot = snapshotId === 'final'
      ? (this.game
          ? { tick: this.game.tick, state: this.game }
          : null)
      : this.replaySnapshots.get(snapshotId) ?? null;
    if (!snapshot) {
      throw new RoomError('REPLAY_NOT_FOUND', '复盘快照不存在或已失效');
    }
    const { standings } = this.authoritativeSummary(snapshot.state);
    sendRaw(session.socket, {
      type: 'replaySnapshot',
      snapshotId,
      tick: snapshot.tick,
      view: serializeView(createFullView(snapshot.state)),
      standings,
    });
  }
  setVote(playerId: number, vote: boolean): void {
    if (this.phase !== 'waiting') {
      throw new RoomError('ROOM_NOT_WAITING', '对局已经开始，不能投票');
    }
    this.assertNoStartCountdown();
    const player = this.players.get(playerId);
    if (!player) throw new RoomError('NOT_IN_ROOM', '玩家不在房间中');
    player.voted = vote;
    if (this.canAutoStart()) {
      this.beginStartCountdown();
    } else {
      this.broadcastRoomState();
    }
  }


  private resolveBlueprint(): MapBlueprint | undefined {
    if (this.mapId === null) return undefined;
    const detail = this.mapStore?.get(this.mapId);
    if (!detail) throw new RoomError('MAP_NOT_FOUND', '所选地图不存在，请重新选择');
    const cells = detail.width * detail.height;
    try {
      return {
        width: detail.width,
        height: detail.height,
        terrain: decodeTileGrid(detail.tiles, cells),
        cityArmies: decodeCityArmies(detail.cityArmies, cells),
        baseColors:
          detail.baseColors === undefined ? undefined : decodeTileGrid(detail.baseColors, cells),
      };
    } catch (error) {
      throw new RoomError(
        'MAP_INVALID',
        `地图数据损坏，无法开局：${error instanceof Error ? error.message : String(error)}`,
      );
    }
  }

  private startGame(): void {
    if (this.phase !== 'waiting') return;
    this.clearStartCountdown();

    // A waiting seat only gets a short reconnect grace; once the match starts,
    // stale disconnected seats must not enter the game with a token.
    for (const player of [...this.players.values()]) {
      if (player.connected) continue;
      this.clearDisconnectTimer(player.id);
      this.players.delete(player.id);
    }
    this.reassignHostIfMissing();

    const connected = this.connectedPlayers();
    if (connected.length < 2) return;

    this.terrainMemory.clear();
    this.views.clear();
    this.viewTicks.clear();
    this.publishedStandings.clear();
    this.publishedIncome.clear();
    this.matchId = randomUUID();
    this.replayTimeline = [];
    this.replaySnapshots.clear();
    this.snapshotCounter = 0;
    this.settlement = null;
    this.startedAt = Date.now();
    for (const player of this.players.values()) {
      player.pendingMoves = [];
      player.activeRoute = null;
      player.retiredRoutes = [];
      player.pendingEvents = [];
      player.deferredView = null;
      player.voted = false;
      player.eliminated = false;
      player.spectating = false;
      player.kills = 0;
      player.deathTick = null;
      player.focus = null;
    }

    let game: GameState;
    try {
      const seed = hashSeed(`${this.id}:${Date.now()}:${connected.map((p) => p.id).join(',')}`);
      const gamePlayers = connected.map((player) => ({
        id: player.id,
        userId: player.userId,
        nickname: player.nickname,
        rating: player.rating,
        color: player.color,
      }));
      const blueprint = this.resolveBlueprint();
      game = createGame(this.effectiveConfig(), gamePlayers, seed, blueprint);
    } catch (error) {
      this.phase = 'waiting';
      this.game = null;
      this.views.clear();
      this.viewTicks.clear();
      this.terrainMemory.clear();
      this.publishedStandings.clear();
      this.publishedIncome.clear();
      for (const player of this.players.values()) {
        player.eliminated = false;
        player.spectating = false;
        player.voted = false;
      }
      let failure: RoomError;
      if (error instanceof RoomError) {
        failure = error;
      } else if (error instanceof MapTooSmallError) {
        failure = new RoomError('MAP_TOO_SMALL', error.message);
      } else if (this.mapId !== null) {
        failure = new RoomError(
          'MAP_INVALID',
          `预设地图无法开局：${error instanceof Error ? error.message : String(error)}`,
        );
      } else {
        failure = new RoomError(
          'START_FAILED',
          `开局失败：${error instanceof Error ? error.message : String(error)}`,
        );
      }
      // An auto-start is triggered by one last vote, but its failure belongs to
      // the whole room: clear every ready vote, publish the rollback state and
      // tell every connected player why the room is staying in waiting.
      this.resetVotes();
      this.broadcastRoomState();
      this.broadcastError(failure.code, failure.message);
      failure.broadcasted = true;
      // Keep the historical RangeError for a broken global random config so
      // existing callers/tests still see the original failure type.
      if (error instanceof RoomError || error instanceof MapTooSmallError || this.mapId !== null) {
        throw failure;
      }
      throw error;
    }

    this.phase = 'playing';
    this.endReason = 'ended';
    this.game = game;
    this.initializePlayerFocuses(game);
    this.spectatorViews.clear();
    this.discoveredKingPairs.clear();
    // Opening sight counts too (for example adjacent preset-map thrones).
    // Run before the first snapshot so its tile mutation is already
    // authoritative. Notices stay in the existing per-seat pending event
    // queue and ride the next normal tick, never a separate per-tick packet.
    const openingDiscoveries = resolveKingDiscoveries(game, this.discoveredKingPairs);
    if (openingDiscoveries.length > 0) {
      for (const player of connected) {
        const notices = openingDiscoveries.flatMap((event) => {
          if (event.type !== 'kingDiscovered') return [];
          if (event.observerId === player.id) return [event];
          if (event.ownerId !== player.id) return [];
          return [{
            ...event,
            observerId: null,
            triggerTile: null,
            armyBefore: 0,
            armyAfter: 0,
          }];
        });
        if (notices.length > 0) player.pendingEvents.push(...notices);
      }
    }
    const initialViews = this.buildViews();
    this.views.clear();
    this.viewTicks.clear();
    this.publishedStandings.clear();
    this.publishedIncome.clear();

    const { standings, income } = this.authoritativeSummary(this.game);
    const incomeRules: IncomeRules = {
      baseIncome: game.config.baseIncome,
      cityIncome: game.config.cityIncome,
      globalEveryTicks: game.config.globalIncomeEveryTicks,
    };
    const startedMessage: ServerToClientMessage = {
      type: 'gameStarted',
      roomId: this.id,
      tick: this.game.tick,
      width: this.game.width,
      height: this.game.height,
      preset: this.game.presetIntel !== null || this.mapId !== null,
      rated: this.rated,
      players: this.game.players.map((player) => ({ ...player })),
      standings,
      incomeRules,
      income,
    };
    const encodedStarted = encodeServerMessage(startedMessage);

    for (const player of connected) {
      const startedDelivered = sendEncoded(player.socket, encodedStarted);
      const view = initialViews.get(player.id);
      if (!view) continue;
      const snapshotDelivered = sendRaw(player.socket, {
        type: 'snapshot',
        tick: this.game.tick,
        view: serializeView(view),
        standings,
        income,
      });
      if (startedDelivered && snapshotDelivered) {
        this.views.set(player.id, view);
        this.viewTicks.set(player.id, this.game.tick);
        this.publishedStandings.set(player.id, standings);
        this.publishedIncome.set(player.id, income);
      }
    }

    this.broadcastRoomState();
    this.timer = setInterval(() => this.tick(), this.effectiveTickMs());
  }

  /** Build the initial durable terrain memory for one player. */
  private initialTerrainMemory(game: GameState): Uint8Array {
    const remembered = new Uint8Array(game.width * game.height);
    // Hidden intel means hidden uniformly: preset maps must not leak Ocean,
    // Neutral garrisons, or holes where an undisclosed landmark would sit.
    if (this.settings.hideMountainsCities) return remembered;

    const preset = game.presetIntel;
    if (preset) return Uint8Array.from(preset.terrain);

    for (let idx = 0; idx < remembered.length; idx += 1) {
      const terrain = game.terrain[idx]!;
      if (terrain === TileType.Mountain || terrain === TileType.City) {
        remembered[idx] = terrain;
      }
    }
    return remembered;
  }

  /** Compute the fog view for one active player, updating durable terrain memory. */
  private computePlayerView(playerId: number): ViewState | undefined {
    const game = this.game;
    if (!game) return undefined;
    const preset = game.presetIntel;
    let remembered = this.terrainMemory.get(playerId);
    if (!remembered) {
      remembered = this.initialTerrainMemory(game);
      this.terrainMemory.set(playerId, remembered);
    }
    return computeView(game, playerId, remembered, preset?.cityArmy);
  }

  /**
   * Build views only for connected seats. Offline seats receive a fresh
   * snapshot on reconnect (which also resets their diff baseline), and all
   * connected spectators share one full-map copy per tick.
   */
  private buildViews(): Map<number, ViewState> {
    const game = this.game;
    const views = new Map<number, ViewState>();
    if (!game) return views;
    let fullView: ViewState | null = null;
    for (const gamePlayer of game.players) {
      const player = this.players.get(gamePlayer.id);
      if (!player?.connected) continue;
      if (this.isSpectatingPlayer(player)) {
        if (!fullView) fullView = createFullView(game);
        views.set(gamePlayer.id, fullView);
        continue;
      }
      const view = this.computePlayerView(gamePlayer.id);
      if (view) views.set(gamePlayer.id, view);
    }
    return views;
  }

  private publishGameEvents(
    events: GameEvent[],
    nextViews: Map<number, ViewState>,
    forcedPlayerIds?: ReadonlySet<number>,
  ): void {
    const game = this.game;
    if (!game) return;
    const { standings, income } = this.authoritativeSummary(this.game);
    const nextSentViews = new Map(this.views);
    const nextSentTicks = new Map(this.viewTicks);
    const nextPublishedStandings = new Map(this.publishedStandings);
    const nextPublishedIncome = new Map(this.publishedIncome);

    // Spectators all share one full-view object per tick. Cache the last
    // identical (previous, next) pair so repeated full-map prediction, diffs,
    // event filtering and serialized JSON are computed once.
    interface SharedPair {
      previous: ViewState;
      fromTick: number;
      next: ViewState;
      predicted: ViewState;
      diffs: TileDiff[];
      events: GameEvent[];
      encoded: Map<string, string>;
    }
    let sharedPair: SharedPair | null = null;

    const visibleEvents = (
      previous: ViewState,
      next: ViewState,
      viewerId?: number,
    ): GameEvent[] => {
      if (events.length === 0) return EMPTY_EVENTS;
      const filtered = viewerId === undefined
        ? events.filter(
            (event) =>
              event.type !== 'kingDiscovered' &&
              eventVisibleToPlayer(event, previous, next),
          )
        : events.flatMap((event) => {
            const visible = eventForPlayer(event, previous, next, viewerId);
            return visible ? [visible] : [];
          });
      return filtered.length > 0 ? filtered : EMPTY_EVENTS;
    };

    for (const player of this.players.values()) {
      if (!player.connected || !player.socket) continue;
      const previous = this.views.get(player.id);
      const next = nextViews.get(player.id);
      const fromTick = this.viewTicks.get(player.id);
      if (!previous || !next || fromTick === undefined) continue;
      const previousLatest = player.deferredView ?? previous;
      const previousIncome = this.publishedIncome.get(player.id);
      const previousStandings = this.publishedStandings.get(player.id);

      const pending = player.pendingEvents;
      const shareable = previous === previousLatest && pending.length === 0;
      let pair: SharedPair | null = null;
      let predicted: ViewState;
      let diffs: TileDiff[];
      let filteredEvents: GameEvent[];
      if (shareable && this.isSpectatingPlayer(player)) {
        if (
          sharedPair &&
          sharedPair.previous === previous &&
          sharedPair.fromTick === fromTick &&
          sharedPair.next === next
        ) {
          pair = sharedPair;
        } else {
          predicted = predictViewEconomy(previous, fromTick, game.tick, game.config);
          pair = {
            previous,
            fromTick,
            next,
            predicted,
            diffs: diffViews(predicted, next),
            events: visibleEvents(predicted, next),
            encoded: new Map<string, string>(),
          };
          sharedPair = pair;
        }
        predicted = pair.predicted;
        diffs = pair.diffs;
        filteredEvents = pair.events;
      } else {
        predicted = predictViewEconomy(previous, fromTick, game.tick, game.config);
        diffs = diffViews(predicted, next);
        filteredEvents = visibleEvents(previousLatest, next, player.id);
      }

      const predictedStandings = predictStandings(
        previousStandings,
        previousIncome,
        fromTick,
        game.tick,
        game.config,
      );
      const standingsChanged = !sameStandings(predictedStandings, standings);
      const incomeChanged = !sameIncome(previousIncome, income);
      const needsSend =
        diffs.length > 0 ||
        pending.length > 0 ||
        filteredEvents.length > 0 ||
        standingsChanged ||
        incomeChanged;
      if (!needsSend) {
        // The client's local clock applies the same income. Keep the last
        // delivered baseline (and its tick) untouched; the next sparse packet
        // predicts forward from it again.
        player.deferredView = null;
        continue;
      }

      const appendPending = (): void => {
        if (filteredEvents.length === 0) return;
        player.pendingEvents = pending.length > 0
          ? [...pending, ...filteredEvents]
          : [...filteredEvents];
      };

      // Spectators/endgame views must arrive promptly (full-map correctness).
      // A player with a move receipt in this tick also cannot defer the tick:
      // the receipt is sent after publishGameEvents and must never overtake the
      // authoritative world state it refers to.
      if (
        !forcedPlayerIds?.has(player.id) &&
        !this.isSpectatingPlayer(player) &&
        isBackpressured(player.socket)
      ) {
        appendPending();
        player.deferredView = next;
        continue;
      }

      const combinedEvents: GameEvent[] =
        pending.length === 0
          ? filteredEvents
          : filteredEvents.length === 0
            ? pending
            : [...pending, ...filteredEvents];

      let sent: boolean;
      if (pair && pending.length === 0) {
        const variant = `${standingsChanged ? 's' : ''}${incomeChanged ? 'i' : ''}`;
        let encoded = pair.encoded.get(variant);
        if (!encoded) {
          encoded = encodeServerMessage({
            type: 'tick',
            tick: game.tick,
            diffs,
            events: combinedEvents,
            ...(standingsChanged ? { standings } : {}),
            ...(incomeChanged ? { income } : {}),
          });
          pair.encoded.set(variant, encoded);
        }
        sent = sendEncoded(player.socket, encoded);
      } else {
        sent = sendRaw(player.socket, {
          type: 'tick',
          tick: game.tick,
          diffs,
          events: combinedEvents,
          ...(standingsChanged ? { standings } : {}),
          ...(incomeChanged ? { income } : {}),
        });
      }

      if (!sent) {
        appendPending();
        player.deferredView = next;
        continue;
      }
      player.pendingEvents = [];
      player.deferredView = null;
      nextSentViews.set(player.id, next);
      nextSentTicks.set(player.id, game.tick);
      // Even when omitted on the wire, the client's locally predicted values
      // equal these authoritative totals at this delivered tick.
      nextPublishedStandings.set(player.id, standings);
      nextPublishedIncome.set(player.id, income);
    }

    this.views = nextSentViews;
    this.viewTicks = nextSentTicks;
    this.publishedStandings.clear();
    for (const [playerId, value] of nextPublishedStandings) this.publishedStandings.set(playerId, value);
    this.publishedIncome.clear();
    for (const [playerId, value] of nextPublishedIncome) this.publishedIncome.set(playerId, value);

    // Non-seated spectators do not have fog views, but they still need sparse
    // full-map updates. Each session keeps its own snapshot baseline because
    // spectators can join at different ticks.
    const spectatorFullView = this.spectatorViews.size > 0 ? createFullView(game) : null;
    for (const [session, delivery] of this.spectatorViews) {
      if (session.socket.readyState !== WebSocket.OPEN || !spectatorFullView) continue;
      const next = spectatorFullView;
      const predicted = predictViewEconomy(
        delivery.view,
        delivery.tick,
        game.tick,
        game.config,
      );
      const diffs = diffViews(predicted, next);
      const filteredEvents = events.length === 0
        ? EMPTY_EVENTS
        : events.filter((event) => eventVisibleToPlayer(event, predicted, next));
      const predictedStandings = predictStandings(
        delivery.standings,
        delivery.income,
        delivery.tick,
        game.tick,
        game.config,
      );
      const standingsChanged = !sameStandings(predictedStandings, standings);
      const incomeChanged = !sameIncome(delivery.income, income);
      if (
        diffs.length === 0 &&
        filteredEvents.length === 0 &&
        !standingsChanged &&
        !incomeChanged
      ) {
        continue;
      }
      const sent = sendRaw(session.socket, {
        type: 'tick',
        tick: game.tick,
        diffs,
        events: filteredEvents,
        ...(standingsChanged ? { standings } : {}),
        ...(incomeChanged ? { income } : {}),
      });
      if (sent) {
        this.spectatorViews.set(session, {
          view: next,
          tick: game.tick,
          standings,
          income,
        });
      }
    }
  }

  private authoritativeSummary(source: GameState | null = this.game): { standings: PlayerStanding[]; income: PlayerIncome[] } {
    return computeAuthoritativeSummary(source);
  }

  private retireRoute(player: RoomPlayer, routeId?: string | null): void {
    const target = routeId ?? player.activeRoute?.id ?? null;
    if (!target) return;
    if (player.activeRoute?.id === target) player.activeRoute = null;
    if (!player.retiredRoutes.includes(target)) {
      player.retiredRoutes.push(target);
      if (player.retiredRoutes.length > 32) player.retiredRoutes.shift();
    }
  }
  private recordTickEliminations(preState: GameState | null, events: GameEvent[]): boolean {
    const game = this.game;
    if (!game || !preState) return false;
    const eliminatedIds = events
      .filter((event): event is Extract<GameEvent, { type: 'playerEliminated' }> =>
        event.type === 'playerEliminated',
      )
      .map((event) => event.playerId);
    if (eliminatedIds.length === 0) return false;

    const snapshotId = `snap-${this.snapshotCounter += 1}`;
    this.replaySnapshots.set(snapshotId, { tick: preState.tick, state: preState });

    const killerByVictim = new Map<number, number>();
    for (const event of events) {
      if (event.type !== 'baseCaptured') continue;
      const idx = event.y * preState.width + event.x;
      if (preState.terrain[idx] !== TileType.Base) continue;
      const victimId = preState.owner[idx]!;
      if (victimId !== 0 && victimId !== event.playerId) {
        killerByVictim.set(victimId, event.playerId);
      }
    }

    for (const victimId of eliminatedIds) {
      const victim = this.players.get(victimId);
      if (!victim) continue;
      victim.deathTick = game.tick;
      const killerId = killerByVictim.get(victimId) ?? null;
      if (killerId !== null) {
        const killer = this.players.get(killerId);
        if (killer) killer.kills += 1;
      }
      this.replayTimeline.push({
        snapshotId,
        tick: game.tick,
        kind: 'elimination',
        playerId: victimId,
        killerId,
        deathTick: game.tick,
        kills: victim.kills,
        reason: killerId !== null ? 'throneCaptured' : 'territoryLost',
      });
    }
    return true;
  }

  private recordForcedElimination(player: RoomPlayer): void {
    const game = this.game;
    if (!game) return;
    const snapshotId = `snap-${this.snapshotCounter += 1}`;
    this.replaySnapshots.set(snapshotId, { tick: game.tick, state: cloneGameState(game) });
    player.deathTick = game.tick;
    this.replayTimeline.push({
      snapshotId,
      tick: game.tick,
      kind: 'elimination',
      playerId: player.id,
      killerId: null,
      deathTick: game.tick,
      kills: player.kills,
      reason: 'disconnected',
    });
  }

  private tick(): void {
    if (this.phase !== 'playing' || !this.game) return;
    // Capture the authoritative state before any income, decay or movement is
    // applied. An elimination caused by this tick will reuse this exact state
    // as the "last moment alive" replay snapshot.
    const preTickState = shouldCaptureReplaySnapshot(this.game, this.players.values())
      ? cloneGameState(this.game)
      : null;
    // advanceTick can end a match by itself: an occupied Ocean that decays
    // away may be a player's last territory. Its elimination/winner events
    // belong to this tick exactly like the move-resolution events below.
    const advanceEvents = advanceTick(this.game);

    const commands: MoveCommand[] = [];
    const dispatchedMoves: Array<PendingMove & { playerId: number }> = [];
    for (const player of this.players.values()) {
      if (!player.connected || player.eliminated) continue;
      const nextMove = player.pendingMoves.shift();
      if (nextMove) {
        commands.push({
          playerId: player.id,
          from: nextMove.from,
          to: nextMove.to,
          ...(nextMove.split ? { split: true } : {}),
        });
        dispatchedMoves.push({ ...nextMove, playerId: player.id });
      }
    }

    const moveEvents = commands.length > 0 ? resolveMoves(this.game, commands) : EMPTY_EVENTS;
    // Resolve first sightings only on the authoritative post-move state. This
    // is a one-shot ledger check per observer/owner pair, not a new per-tick
    // network exchange; the tile change rides the regular sparse diff and the
    // notices ride the regular tick event list for the two affected seats.
    const discoveryEvents = resolveKingDiscoveries(this.game, this.discoveredKingPairs);
    const events =
      advanceEvents.length === 0 && moveEvents.length === 0
        ? discoveryEvents
        : discoveryEvents.length === 0
          ? advanceEvents.length === 0
            ? moveEvents
            : moveEvents.length === 0
              ? advanceEvents
              : [...advanceEvents, ...moveEvents]
          : [
              ...advanceEvents,
              ...moveEvents,
              ...discoveryEvents,
            ];
    let eliminatedChanged = false;
    for (const event of events) {
      if (event.type !== 'playerEliminated') continue;
      const eliminated = this.players.get(event.playerId);
      if (!eliminated) continue;
      eliminated.eliminated = true;
      eliminated.spectating = true;
      eliminated.focus = null;
      eliminated.pendingMoves = [];
      this.retireRoute(eliminated, eliminated.activeRoute?.id);
      this.clearDisconnectTimer(eliminated.id);
      eliminatedChanged = true;
    }

    const timelineChanged = this.recordTickEliminations(preTickState, events);
    const nextViews = this.buildViews();
    const receiptPlayers = dispatchedMoves.length > 0
      ? new Set(dispatchedMoves.map((move) => move.playerId))
      : undefined;
    this.publishGameEvents(events, nextViews, receiptPlayers);
    if (timelineChanged) this.broadcastReplayTimeline();

    // Command receipts are private and never fog-filtered. A conquered player
    // still learns the fate of the step already dispatched in this tick, but
    // terminal outcomes close the route quietly rather than causing a bounce.
    for (const move of dispatchedMoves) {
      const player = this.players.get(move.playerId);
      if (!player) continue;
      const resolved = events.find(
        (event): event is Extract<GameEvent, { type: 'moveResolved' }> =>
          event.type === 'moveResolved' &&
          event.playerId === move.playerId &&
          event.from.x === move.from.x &&
          event.from.y === move.from.y &&
          event.to.x === move.to.x &&
          event.to.y === move.to.y,
      );
      const moveSucceeded = resolved?.result === 'moved' || resolved?.result === 'captured';
      const isClosed =
        this.game.ended ||
        player.eliminated ||
        (!moveSucceeded && countPlayerTiles(this.game, player.id) === 0);
      let status: 'ok' | 'repelled' | 'blocked' | 'closed';
      let reason: string | undefined;
      if (isClosed) {
        status = 'closed';
        reason = player.eliminated ? 'eliminated' : 'game-ended';
      } else if (moveSucceeded) {
        status = 'ok';
      } else if (resolved?.result === 'repelled') {
        status = 'repelled';
      } else {
        status = 'blocked';
        reason = 'move-rejected';
      }

      if (status !== 'ok') {
        player.pendingMoves = player.pendingMoves.filter((queued) => queued.routeId !== move.routeId);
        this.retireRoute(player, move.routeId);
      }
      sendRaw(player.socket, {
        type: 'commandResult',
        tick: this.game.tick,
        routeId: move.routeId,
        seq: move.seq,
        status,
        from: move.from,
        to: move.to,
        ...(reason ? { reason } : {}),
      });
    }
    if (eliminatedChanged && !this.game.ended) this.broadcastRoomState();

    if (this.game.ended) {
      const endedEvent = events.find((event) => event.type === 'gameEnded');
      const reason = endedEvent && endedEvent.type === 'gameEnded' ? endedEvent.reason : 'ended';
      this.finishGame(this.game.winnerId, reason);
      return;
    }
  }

  private eliminatePlayer(player: RoomPlayer): void {
    if (!this.game || player.eliminated) return;
    player.eliminated = true;
    player.spectating = true;
    player.focus = null;
    player.pendingMoves = [];
    this.retireRoute(player, player.activeRoute?.id);
    this.clearDisconnectTimer(player.id);
    this.recordForcedElimination(player);

    const events = eliminateGamePlayer(this.game, player.id);
    if (events.length === 0) return;

    const nextViews = this.buildViews();
    this.publishGameEvents(events, nextViews);
    this.broadcastReplayTimeline();

    if (this.game.ended) {
      const endedEvent = events.find((event) => event.type === 'gameEnded');
      const reason = endedEvent && endedEvent.type === 'gameEnded' ? endedEvent.reason : 'ended';
      this.finishGame(this.game.winnerId, reason);
      return;
    }
    this.broadcastRoomState();
  }

  private armDisconnectTimer(playerId: number, delayMs: number): void {
    const existing = this.disconnectTimers.get(playerId);
    if (existing) clearTimeout(existing);
    const timer = setTimeout(() => {
      this.disconnectTimers.delete(playerId);
      this.handleDisconnectTimeout(playerId);
    }, Math.max(0, delayMs));
    timer.unref?.();
    this.disconnectTimers.set(playerId, timer);
  }

  private scheduleDisconnect(player: RoomPlayer): void {
    this.clearDisconnectTimer(player.id);
    this.disconnectDeadlines.set(player.id, Date.now() + this.disconnectGraceMs);
    this.armDisconnectTimer(player.id, this.disconnectGraceMs);
  }

  private handleDisconnectTimeout(playerId: number): void {
    const player = this.players.get(playerId);
    if (!player || player.connected) return;

    if (this.phase === 'waiting') {
      const empty = this.removePlayerImmediately(playerId);
      if (empty) this.onEmpty();
      return;
    }
    if (this.phase !== 'playing' || !this.game || player.eliminated) return;

    if (this.activePlayers().every((candidate) => !candidate.connected)) {
      const now = Date.now();
      const active = this.activePlayers();
      let latestDeadline = now;
      for (const candidate of active) {
        let deadline = this.disconnectDeadlines.get(candidate.id);
        if (deadline === undefined) {
          deadline = now + this.disconnectGraceMs;
          this.disconnectDeadlines.set(candidate.id, deadline);
          this.armDisconnectTimer(candidate.id, this.disconnectGraceMs);
        }
        latestDeadline = Math.max(latestDeadline, deadline);
      }
      if (latestDeadline > now) {
        // Everyone is offline: keep the match recoverable until the latest
        // active player's individual grace period has also elapsed.
        this.armDisconnectTimer(playerId, latestDeadline - now);
        return;
      }
      this.finishGame(null, 'allDisconnected');
      return;
    }
    this.eliminatePlayer(player);
  }

  private finishGame(winnerId: number | null, reason: string): void {
    if (this.phase === 'ended') return;
    this.phase = 'ended';
    this.endReason = reason;
    if (this.timer) {
      clearInterval(this.timer);
      this.timer = null;
    }
    this.clearAllDisconnectTimers();
    for (const player of this.players.values()) player.spectating = true;

    // Every viewer becomes a spectator before the result is announced: push a
    // full-map diff tick (no world events) so the winner's and surviving
    // clients' boards reveal the whole world before `gameEnded` arrives.
    if (this.game) {
      this.publishGameEvents([], this.buildViews());
    }

    const endedAt = Date.now();
    const settlementInput: MatchSettlementInput = {
      matchId: this.matchId ?? randomUUID(),
      roomId: this.id,
      mapId: this.mapId,
      mapName: this.mapName,
      rated: this.rated,
      startedAt: this.startedAt ?? endedAt,
      endedAt,
      endReason: reason,
      winnerPlayerId: winnerId,
      players: [...this.players.values()].map((player) => ({
        playerId: player.id,
        userId: player.userId,
        username: player.nickname,
        kills: player.kills,
        deathTick: player.deathTick,
        rating: player.rating,
      })),
    };
    try {
      this.settlement = this.settleMatch
        ? this.settleMatch(settlementInput)
        : { matchId: null, ranking: buildFallbackRanking(this.players.values(), winnerId) };
    } catch (error) {
      console.error('[room] 对局结算失败，保留房间终局但不更新 rating：', error);
      this.settlement = { matchId: null, ranking: buildFallbackRanking(this.players.values(), winnerId) };
    }
    for (const entry of this.settlement.ranking) {
      const player = this.players.get(entry.playerId);
      if (!player) continue;
      player.rating = entry.ratingAfter;
      player.session.user.rating = entry.ratingAfter;
    }

    const winner = winnerId !== null ? this.players.get(winnerId) : undefined;
    this.replayTimeline = this.replayTimeline.filter((entry) => entry.kind !== 'final');
    this.replayTimeline.push({
      snapshotId: 'final',
      tick: this.game?.tick ?? 0,
      kind: 'final',
      playerId: winnerId,
      kills: winner?.kills ?? 0,
      reason,
    });

    this.broadcast(this.gameEndedMessage());
    this.broadcastReplayTimeline();
    this.broadcastRoomState();

    if ([...this.players.values()].every((player) => !player.connected)) {
      this.players.clear();
      this.hostId = null;
      if (this.spectators.size === 0) this.onEmpty();
    }
  }
  handleMove(
    playerId: number,
    from: Position,
    to: Position,
    routeId: string,
    seq: number,
    split = false,
  ): void {
    if (this.phase !== 'playing' || !this.game) return;
    const player = this.players.get(playerId);
    if (!player || !player.connected || player.eliminated || player.spectating) return;
    if (player.retiredRoutes.includes(routeId)) return;

    if (player.activeRoute && player.activeRoute.id !== routeId) {
      // A fresh route is accepted only once the previous one has no queued
      // commands. Clients explicitly cancel before changing routes; anything
      // else is a stale packet and must never hijack the live queue.
      if (player.pendingMoves.length > 0) return;
      this.retireRoute(player, player.activeRoute.id);
    }
    if (!player.activeRoute) {
      if (seq !== 1) return;
      player.activeRoute = { id: routeId, nextSeq: 1 };
    } else if (seq !== player.activeRoute.nextSeq) {
      // Duplicate or out-of-order packets are idempotently ignored.
      return;
    }

    const reject = (reason: string, keepRoute = false): void => {
      if (!keepRoute) {
        player.pendingMoves = player.pendingMoves.filter((queued) => queued.routeId !== routeId);
        this.retireRoute(player, routeId);
      }
      sendRaw(player.socket, {
        type: 'commandResult',
        tick: this.game!.tick,
        routeId,
        seq,
        status: 'blocked',
        from: { ...from },
        to: { ...to },
        reason,
      });
    };

    const gameWidth = this.game.width;
    const gameHeight = this.game.height;
    const valid =
      from.x >= 0 && from.y >= 0 && to.x >= 0 && to.y >= 0 &&
      from.x < gameWidth && from.y < gameHeight &&
      to.x < gameWidth && to.y < gameHeight;
    if (!valid) {
      reject('invalid');
      return;
    }

    if (player.pendingMoves.length >= MAX_PENDING_MOVES) {
      // A full queue refuses only the incoming step: keep the oldest accepted
      // orders and the open route intact so they still execute once space frees.
      // nextSeq was not advanced either, so the same seq can be retried later.
      reject('queue-full', true);
      return;
    }
    player.activeRoute!.nextSeq += 1;
    player.pendingMoves.push({
      routeId,
      seq,
      from: { ...from },
      to: { ...to },
      ...(split ? { split: true } : {}),
    });
  }

  cancelPendingMoves(playerId: number): void {
    const player = this.players.get(playerId);
    if (!player) return;
    player.pendingMoves = [];
    this.retireRoute(player, player.activeRoute?.id);
  }

  handleChat(playerId: number, text: string): void {
    const player = this.players.get(playerId);
    if (!player) return;
    const message: ChatMessage = {
      fromId: player.id,
      nickname: player.nickname,
      rating: player.rating,
      text,
      ts: Date.now(),
    };
    this.broadcast({ type: 'chat', message });
  }

  leave(playerId: number, socket?: WebSocket): boolean {
    const player = this.players.get(playerId);
    if (!player) return this.isEmpty();
    if (socket && player.socket !== socket) return this.isEmpty();
    this.clearDisconnectTimer(playerId);

    if (this.phase === 'waiting' || this.phase === 'ended') {
      return this.removePlayerImmediately(playerId);
    }

    player.socket = null;
    player.connected = false;
    if (player.focus) {
      player.focus = null;
      this.broadcastPlayerFocus(playerId, null);
    }
    player.voted = false;
    player.pendingMoves = [];
    player.pendingEvents = [];
    player.deferredView = null;
    this.clearPlayerDelivery(playerId);
    this.retireRoute(player, player.activeRoute?.id);
    this.broadcastRoomState();

    if (player.eliminated) return false;
    this.eliminatePlayer(player);
    return this.isEmpty();
  }

  disconnect(playerId: number, socket: WebSocket): boolean {
    const player = this.players.get(playerId);
    if (!player) return this.isEmpty();
    // A replacement connection may already own the seat when the old socket
    // finishes closing. Never let that stale close event detach the new one.
    if (player.socket !== socket) return false;

    if (this.phase === 'ended') {
      return this.removePlayerImmediately(playerId);
    }

    player.socket = null;
    player.connected = false;
    if (player.focus) {
      player.focus = null;
      this.broadcastPlayerFocus(playerId, null);
    }
    player.voted = false;
    player.pendingEvents = [];
    player.deferredView = null;
    this.clearPlayerDelivery(playerId);
    if (this.phase === 'playing') {
      player.pendingMoves = [];
      this.retireRoute(player, player.activeRoute?.id);
    }

    if (this.phase === 'waiting') this.cancelStartCountdown();
    if (this.phase === 'waiting' || (this.phase === 'playing' && !player.eliminated)) {
      this.scheduleDisconnect(player);
    }
    this.broadcastRoomState();
    return false;
  }

  destroy(): void {
    this.clearStartCountdown();
    if (this.timer) {
      clearInterval(this.timer);
      this.timer = null;
    }
    this.clearAllDisconnectTimers();
    this.spectatorViews.clear();
  }
}
