import { randomUUID } from 'node:crypto';
import { WebSocket } from 'ws';
import {
  advanceTick,
  createGame,
  createViews,
  countPlayerTiles,
  diffViews,
  eliminatePlayer as eliminateGamePlayer,
  hashSeed,
  isVisible,
  resolveMoves,
  serializeView,
  type GameConfig,
  type GameEvent,
  type GameState,
  type MoveCommand,
  type Position,
  type ViewState,
} from '@generals/game-core';
import {
  encodeServerMessage,
  type ChatMessage,
  type PlayerStanding,
  type RoomPhase,
  type RoomPlayerSummary,
  type RoomState,
  type RoomSummary,
  type ServerToClientMessage,
} from '@generals/protocol';
import { PLAYER_COLORS } from './config.js';
import type { Session } from './session.js';

export class RoomError extends Error {
  constructor(public code: string, message: string) {
    super(message);
    this.name = 'RoomError';
  }
}

interface PendingMove {
  routeId: string;
  seq: number;
  from: Position;
  to: Position;
}

interface RoomPlayer {
  id: number;
  token: string;
  nickname: string;
  color: string;
  socket: WebSocket | null;
  connected: boolean;
  voted: boolean;
  eliminated: boolean;
  pendingMoves: PendingMove[];
  activeRoute: { id: string; nextSeq: number } | null;
  retiredRoutes: string[];
}

// Queued moves per player; keep in sync with MAX_PLANNED_MOVES in the web client.
const MAX_PENDING_MOVES = 128;

function sendRaw(socket: WebSocket | null, message: ServerToClientMessage): boolean {
  if (!socket || socket.readyState !== WebSocket.OPEN) return false;
  try {
    socket.send(encodeServerMessage(message));
    return true;
  } catch {
    return false;
  }
}

export function eventVisibleToPlayer(event: GameEvent, previous: ViewState, next: ViewState): boolean {
  switch (event.type) {
    case 'moveResolved':
      return (
        isVisible(previous, event.from.x, event.from.y) &&
        isVisible(previous, event.to.x, event.to.y) &&
        isVisible(next, event.from.x, event.from.y) &&
        isVisible(next, event.to.x, event.to.y)
      );
    case 'tileCaptured':
    case 'cityCaptured':
    case 'baseCaptured':
      return isVisible(next, event.x, event.y);
    default:
      return true;
  }
}

export class Room {
  readonly id: string;
  readonly name: string;
  readonly config: GameConfig;
  phase: RoomPhase = 'waiting';
  hostId: number | null = null;
  readonly players = new Map<number, RoomPlayer>();
  private game: GameState | null = null;
  private views = new Map<number, ViewState>();
  private readonly terrainMemory = new Map<number, Uint8Array>();
  private timer: NodeJS.Timeout | null = null;
  private readonly disconnectTimers = new Map<number, NodeJS.Timeout>();
  private readonly disconnectDeadlines = new Map<number, number>();
  private endReason = 'ended';

  constructor(
    id: string,
    name: string,
    config: GameConfig,
    private readonly onChanged: () => void,
    private readonly onEmpty: () => void,
    private readonly disconnectGraceMs = 30000,
  ) {
    this.id = id;
    this.name = name;
    this.config = config;
  }

  private connectedPlayers(): RoomPlayer[] {
    return [...this.players.values()]
      .filter((player) => player.connected)
      .sort((a, b) => a.id - b.id);
  }

  private activePlayers(): RoomPlayer[] {
    return [...this.players.values()].filter((player) => !player.eliminated);
  }

  private canAutoStart(): boolean {
    const connected = this.connectedPlayers();
    return connected.length >= 2 && connected.every((player) => player.voted);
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

  private removePlayerImmediately(playerId: number): boolean {
    const player = this.players.get(playerId);
    if (!player) return this.isEmpty();

    this.clearDisconnectTimer(playerId);
    this.players.delete(playerId);
    if (this.hostId === playerId) {
      const connected = this.connectedPlayers();
      const fallback: RoomPlayer | undefined = connected[0] ?? this.players.values().next().value;
      this.hostId = fallback?.id ?? null;
    }
    this.broadcastRoomState();
    return this.isEmpty();
  }

  summary(): RoomSummary {
    const host = this.hostId !== null ? this.players.get(this.hostId) : undefined;
    return {
      id: this.id,
      name: this.name,
      phase: this.phase,
      players: this.connectedPlayers().length,
      maxPlayers: this.config.maxPlayers,
      hostName: host?.nickname ?? '—',
    };
  }

  state(): RoomState {
    const connected = this.connectedPlayers();
    const voted = connected.filter((player) => player.voted).length;
    const total = connected.length;
    const canStart = this.phase === 'waiting' && total >= 2 && voted === total;

    const playerSummaries: RoomPlayerSummary[] = [...this.players.values()]
      .sort((a, b) => a.id - b.id)
      .map((player) => ({
        id: player.id,
        nickname: player.nickname,
        color: player.color,
        connected: player.connected,
        voted: player.voted,
        isHost: player.id === this.hostId,
        eliminated: player.eliminated,
      }));

    return {
      id: this.id,
      name: this.name,
      phase: this.phase,
      hostId: this.hostId,
      maxPlayers: this.config.maxPlayers,
      tickMs: this.config.tickMs,
      players: playerSummaries,
      votes: { voted, total },
      canStart,
    };
  }

  isEmpty(): boolean {
    return this.players.size === 0;
  }

  isOpenForJoin(): boolean {
    return this.phase === 'waiting' && this.players.size < this.config.maxPlayers;
  }

  isCurrentConnection(playerId: number, socket: WebSocket): boolean {
    return this.players.get(playerId)?.socket === socket;
  }

  broadcastRoomState(): void {
    const message: ServerToClientMessage = { type: 'roomState', room: this.state() };
    this.broadcast(message);
    this.onChanged();
  }

  private broadcast(message: ServerToClientMessage): void {
    for (const player of this.players.values()) {
      sendRaw(player.socket, message);
    }
  }

  assertJoinable(token?: string): void {
    if (token) {
      const existing = [...this.players.values()].find((player) => player.token === token);
      if (existing) return;
    }
    if (this.phase !== 'waiting') {
      throw new RoomError('ROOM_NOT_WAITING', '对局已经开始，无法加入');
    }
    if (this.players.size >= this.config.maxPlayers) {
      throw new RoomError('ROOM_FULL', '房间已满');
    }
  }

  private allocatePlayerId(): number {
    for (let id = 1; id <= this.config.maxPlayers; id += 1) {
      if (!this.players.has(id)) return id;
    }
    throw new RoomError('ROOM_FULL', '房间已满');
  }

  join(session: Session, nickname: string, token?: string): RoomPlayer {
    if (token) {
      const existing = [...this.players.values()].find((player) => player.token === token);
      if (existing) {
        this.clearDisconnectTimer(existing.id);
        // A replacement connection starts with the same empty client plan as
        // any newly loaded page. Retire the abandoned route before handing
        // over the socket, otherwise its old queued orders would keep spending
        // troops with receipts nobody can acknowledge.
        existing.pendingMoves = [];
        this.retireRoute(existing, existing.activeRoute?.id);
        if (existing.socket && existing.socket !== session.socket && existing.socket.readyState === WebSocket.OPEN) {
          try {
            existing.socket.close(4000, 'Replaced by new connection');
          } catch {
            // Ignore stale socket close errors.
          }
        }
        existing.socket = session.socket;
        existing.connected = true;
        if (session.nicknameSet) existing.nickname = nickname;
        session.roomId = this.id;
        session.playerId = existing.id;
        session.playerToken = existing.token;

        sendRaw(session.socket, {
          type: 'joined',
          roomId: this.id,
          playerId: existing.id,
          token: existing.token,
        });
        this.sendGameStateToPlayer(existing);
        this.broadcastRoomState();
        return existing;
      }
    }

    this.assertJoinable();
    const id = this.allocatePlayerId();
    const player: RoomPlayer = {
      id,
      token: randomUUID(),
      nickname: nickname || `玩家 ${id}`,
      color: PLAYER_COLORS[(id - 1) % PLAYER_COLORS.length],
      socket: session.socket,
      connected: true,
      voted: false,
      eliminated: false,
      pendingMoves: [],
      activeRoute: null,
      retiredRoutes: [],
    };
    this.players.set(id, player);
    if (this.hostId === null) this.hostId = id;

    session.roomId = this.id;
    session.playerId = id;
    session.playerToken = player.token;

    sendRaw(session.socket, {
      type: 'joined',
      roomId: this.id,
      playerId: id,
      token: player.token,
    });
    this.broadcastRoomState();
    return player;
  }

  private sendGameStateToPlayer(player: RoomPlayer): void {
    if (!this.game) return;
    const gamePlayers = this.game.players.map((p) => ({ ...p }));
    const standings = this.authoritativeStandings();
    sendRaw(player.socket, {
      type: 'gameStarted',
      roomId: this.id,
      tick: this.game.tick,
      width: this.game.width,
      height: this.game.height,
      players: gamePlayers,
      standings,
    });
    const view = this.views.get(player.id);
    if (view) {
      sendRaw(player.socket, {
        type: 'snapshot',
        tick: this.game.tick,
        view: serializeView(view),
        standings,
      });
    }
    if (this.phase === 'ended') {
      const winner = this.game.winnerId !== null ? this.players.get(this.game.winnerId) : undefined;
      sendRaw(player.socket, {
        type: 'gameEnded',
        winnerId: this.game.winnerId,
        winnerName: winner?.nickname ?? null,
        tick: this.game.tick,
        reason: this.endReason,
      });
    }
  }

  setNickname(playerId: number, nickname: string, socket?: WebSocket): void {
    const player = this.players.get(playerId);
    if (!player) return;
    if (socket && player.socket !== socket) return;
    player.nickname = nickname;
    this.broadcastRoomState();
  }

  setVote(playerId: number, vote: boolean): void {
    if (this.phase !== 'waiting') {
      throw new RoomError('ROOM_NOT_WAITING', '对局已经开始，不能投票');
    }
    const player = this.players.get(playerId);
    if (!player) throw new RoomError('NOT_IN_ROOM', '玩家不在房间中');
    player.voted = vote;
    this.broadcastRoomState();
    if (this.canAutoStart()) {
      this.startGame();
    }
  }

  requestStart(playerId: number): void {
    if (this.phase !== 'waiting') {
      throw new RoomError('ROOM_NOT_WAITING', '对局已经开始');
    }
    if (this.hostId !== playerId) {
      throw new RoomError('NOT_HOST', '只有房主可以强制开始');
    }
    const connected = this.connectedPlayers();
    if (connected.length < 2) {
      throw new RoomError('NEED_MORE_PLAYERS', '至少需要两名玩家才能开始对局');
    }
    if (!connected.every((player) => player.voted)) {
      throw new RoomError('VOTE_REQUIRED', '需要所有玩家投票后才能开始');
    }
    this.startGame();
  }

  private startGame(): void {
    if (this.phase !== 'waiting') return;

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

    this.phase = 'playing';
    this.endReason = 'ended';
    this.terrainMemory.clear();
    for (const player of this.players.values()) {
      player.pendingMoves = [];
      player.activeRoute = null;
      player.retiredRoutes = [];
      player.voted = false;
      player.eliminated = false;
    }

    try {
      const seed = hashSeed(`${this.id}:${Date.now()}:${connected.map((p) => p.id).join(',')}`);
      const gamePlayers = connected.map((player) => ({
        id: player.id,
        nickname: player.nickname,
        color: player.color,
      }));
      this.game = createGame(this.config, gamePlayers, seed);
      this.views = createViews(this.game, this.terrainMemory);
    } catch (error) {
      this.phase = 'waiting';
      this.game = null;
      this.views.clear();
      this.terrainMemory.clear();
      for (const player of this.players.values()) player.eliminated = false;
      throw error;
    }

    const standings = this.authoritativeStandings();
    const startedMessage: ServerToClientMessage = {
      type: 'gameStarted',
      roomId: this.id,
      tick: this.game.tick,
      width: this.game.width,
      height: this.game.height,
      players: this.game.players.map((player) => ({ ...player })),
      standings,
    };

    for (const player of connected) {
      sendRaw(player.socket, startedMessage);
      const view = this.views.get(player.id);
      if (view) {
        sendRaw(player.socket, {
          type: 'snapshot',
          tick: this.game.tick,
          view: serializeView(view),
          standings,
        });
      }
    }

    this.broadcastRoomState();
    this.timer = setInterval(() => this.tick(), this.config.tickMs);
  }

  private publishGameEvents(events: GameEvent[], nextViews: Map<number, ViewState>): void {
    if (!this.game) return;
    const standings = this.authoritativeStandings();
    for (const player of this.players.values()) {
      if (!player.connected || !player.socket) continue;
      const previous = this.views.get(player.id);
      const next = nextViews.get(player.id);
      if (!previous || !next) continue;

      const diffs = diffViews(previous, next);
      const filteredEvents = events.filter((event) => eventVisibleToPlayer(event, previous, next));
      sendRaw(player.socket, {
        type: 'tick',
        tick: this.game.tick,
        diffs,
        events: filteredEvents,
        standings,
      });
    }
    this.views = nextViews;
  }

  /**
   * The client's fog view intentionally hides remote armies and land. The
   * leaderboard still needs true match-wide totals, so derive them once from
   * the room's authoritative state and attach them to every state message.
   */
  private authoritativeStandings(): PlayerStanding[] {
    const game = this.game;
    if (!game) return [];
    const totals = new Map<number, PlayerStanding>();
    for (const player of game.players) {
      totals.set(player.id, { playerId: player.id, army: 0, land: 0 });
    }
    for (let idx = 0; idx < game.owner.length; idx += 1) {
      const ownerId = game.owner[idx];
      if (ownerId === 0) continue;
      const total = totals.get(ownerId);
      if (!total) continue;
      total.land += 1;
      total.army += Math.max(0, game.army[idx]);
    }
    return [...totals.values()];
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

  private tick(): void {
    if (this.phase !== 'playing' || !this.game) return;
    advanceTick(this.game);

    const commands: MoveCommand[] = [];
    const dispatchedMoves: Array<PendingMove & { playerId: number }> = [];
    for (const player of this.players.values()) {
      if (!player.connected || player.eliminated) continue;
      const nextMove = player.pendingMoves.shift();
      if (nextMove) {
        commands.push({ playerId: player.id, from: nextMove.from, to: nextMove.to });
        dispatchedMoves.push({ ...nextMove, playerId: player.id });
      }
    }

    const events = resolveMoves(this.game, commands);
    let eliminatedChanged = false;
    for (const event of events) {
      if (event.type !== 'playerEliminated') continue;
      const eliminated = this.players.get(event.playerId);
      if (!eliminated) continue;
      eliminated.eliminated = true;
      eliminated.pendingMoves = [];
      this.retireRoute(eliminated, eliminated.activeRoute?.id);
      this.clearDisconnectTimer(eliminated.id);
      eliminatedChanged = true;
    }

    const nextViews = createViews(this.game, this.terrainMemory);
    this.publishGameEvents(events, nextViews);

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
      const isClosed =
        this.game.ended ||
        player.eliminated ||
        countPlayerTiles(this.game, player.id) === 0;
      let status: 'ok' | 'repelled' | 'blocked' | 'closed';
      let reason: string | undefined;
      if (isClosed) {
        status = 'closed';
        reason = player.eliminated ? 'eliminated' : 'game-ended';
      } else if (resolved?.result === 'moved' || resolved?.result === 'captured') {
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
    player.pendingMoves = [];
    this.retireRoute(player, player.activeRoute?.id);
    this.clearDisconnectTimer(player.id);

    const events = eliminateGamePlayer(this.game, player.id);
    if (events.length === 0) return;

    const nextViews = createViews(this.game, this.terrainMemory);
    this.publishGameEvents(events, nextViews);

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

    const winner = winnerId !== null ? this.players.get(winnerId) : undefined;
    this.broadcast({
      type: 'gameEnded',
      winnerId,
      winnerName: winner?.nickname ?? null,
      tick: this.game?.tick ?? 0,
      reason,
    });
    this.broadcastRoomState();

    if ([...this.players.values()].every((player) => !player.connected)) {
      this.players.clear();
      this.hostId = null;
      this.onEmpty();
    }
  }

  handleMove(
    playerId: number,
    from: Position,
    to: Position,
    routeId: string,
    seq: number,
  ): void {
    if (this.phase !== 'playing' || !this.game) return;
    const player = this.players.get(playerId);
    if (!player || !player.connected || player.eliminated) return;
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

    const valid =
      from.x >= 0 && from.y >= 0 && to.x >= 0 && to.y >= 0 &&
      from.x < this.config.width && from.y < this.config.height &&
      to.x < this.config.width && to.y < this.config.height;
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
    player.voted = false;
    player.pendingMoves = [];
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
    player.voted = false;
    if (this.phase === 'playing') {
      player.pendingMoves = [];
      this.retireRoute(player, player.activeRoute?.id);
    }

    if (this.phase === 'waiting' || (this.phase === 'playing' && !player.eliminated)) {
      this.scheduleDisconnect(player);
    }
    this.broadcastRoomState();
    return false;
  }

  destroy(): void {
    if (this.timer) {
      clearInterval(this.timer);
      this.timer = null;
    }
    this.clearAllDisconnectTimers();
  }
}
