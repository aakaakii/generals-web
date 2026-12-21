import { randomUUID } from 'node:crypto';
import type { IncomingMessage, Server } from 'node:http';
import type { Duplex } from 'node:stream';
import { WebSocketServer, WebSocket } from 'ws';
import {
  PROTOCOL_VERSION,
  encodeServerMessage,
  safeParseClientMessage,
  type ClientToServerMessage,
  type ServerToClientMessage,
} from '@generals/protocol';
import { readSessionCookie, sessionUserFromToken, toProtocolUser } from './auth.js';
import { listRecentMatchHistoryPage } from './matchHistory.js';
import { MapStoreError } from './mapStore.js';
import type { Persistence } from './persistence/index.js';
import { RoomError } from './room.js';
import type { RoomManager } from './roomManager.js';
import type { Session, SessionUser } from './session.js';

const RATE_WINDOW_MS = 10_000;
const MAX_MESSAGES_PER_WINDOW = 300;
const LOBBY_ENDED_MATCH_LIMIT = 10;

export function isAllowedWebSocketOrigin(
  origin: string | undefined,
  host: string | undefined,
): boolean {
  if (!origin) return true;
  if (!host) return false;
  try {
    return new URL(origin).host === host;
  } catch {
    return false;
  }
}

export class GameWsServer {
  private readonly wss = new WebSocketServer({ noServer: true, maxPayload: 256 * 1024 });
  private readonly sessions = new Map<WebSocket, Session>();
  private readonly alive = new Map<WebSocket, boolean>();
  private readonly rateWindows = new Map<WebSocket, { startedAt: number; count: number }>();
  private lastRoomListEncoded: string | null = null;
  private lastMapListEncoded: string | null = null;
  private readonly heartbeat: NodeJS.Timeout;
  private readonly onUpgrade: (req: IncomingMessage, socket: Duplex, head: Buffer) => void;

  constructor(
    private readonly httpServer: Server,
    private readonly manager: RoomManager,
    private readonly persistence: Persistence,
  ) {
    this.onUpgrade = (request, socket, head) => {
      let pathname = '/';
      try {
        pathname = new URL(request.url ?? '/', 'http://localhost').pathname;
      } catch {
        socket.destroy();
        return;
      }
      if (pathname !== '/ws') {
        socket.destroy();
        return;
      }
      if (!isAllowedWebSocketOrigin(request.headers.origin, request.headers.host)) {
        socket.write('HTTP/1.1 403 Forbidden\r\nConnection: close\r\n\r\n');
        socket.destroy();
        return;
      }
      const token = readSessionCookie(request.headers.cookie);
      const user = sessionUserFromToken(this.persistence, token);
      if (!user) {
        socket.write('HTTP/1.1 401 Unauthorized\r\nConnection: close\r\n\r\n');
        socket.destroy();
        return;
      }
      this.wss.handleUpgrade(request, socket, head, (ws) => this.handleConnection(ws, user));
    };
    this.httpServer.on('upgrade', this.onUpgrade);

    this.manager.onRoomsChanged = () => this.sendRoomListToAll();
    this.heartbeat = setInterval(() => this.checkHeartbeat(), 30000);
  }

  private handleConnection(ws: WebSocket, user: SessionUser): void {
    const session: Session = {
      id: randomUUID(),
      user,
      socket: ws,
      roomId: null,
      playerId: null,
    };
    this.sessions.set(ws, session);
    this.alive.set(ws, true);

    this.send(ws, {
      type: 'welcome',
      sessionId: session.id,
      protocolVersion: PROTOCOL_VERSION,
      user: toProtocolUser({ ...user }),
    });
    this.sendRoomList(ws);

    ws.on('message', (raw) => this.handleMessage(session, raw.toString()));
    ws.on('pong', () => this.alive.set(ws, true));
    ws.on('close', () => this.handleClose(session));
    ws.on('error', () => {
      // The close event will clean up the session.
    });
  }

  private handleMessage(session: Session, raw: string): void {
    if (!this.allowMessage(session.socket)) return;
    const parsed = safeParseClientMessage(raw);
    if (!parsed.success) {
      const issue = parsed.error.issues[0];
      this.sendError(session, 'INVALID_MESSAGE', issue?.message ?? '消息格式错误');
      return;
    }

    const message = parsed.data as ClientToServerMessage;
    try {
      if (message.type !== 'ping') this.assertSessionCurrent(session);
      if (message.type !== 'ping' && session.user.banned) {
        this.disconnectUser(session.user.id);
        return;
      }
      switch (message.type) {
        case 'ping':
          this.send(session.socket, { type: 'pong', t: message.t });
          break;
        case 'listRooms':
          this.sendRoomList(session.socket);
          break;
        case 'createRoom': {
          this.syncSessionUser(session);
          this.manager.assertCanCreateRoom();
          if (session.roomId) this.manager.leaveSession(session);
          const room = this.manager.createRoom();
          this.manager.joinRoom(room.id, session);
          break;
        }
        case 'joinRoom': {
          this.syncSessionUser(session);
          const target = this.manager.getRoom(message.roomId);
          if (!target) throw new RoomError('ROOM_NOT_FOUND', '房间不存在');
          if (session.roomId === target.id && session.playerId !== null) {
            target.broadcastRoomState();
            break;
          }
          // A player already seated in a running/ended match may resume the
          // same seat after a transient socket loss; only brand-new joins need
          // the waiting-room capacity/window checks.
          if (!target.hasSeatedUser(session.user.id)) target.assertJoinable(session);
          if (session.roomId) this.manager.leaveSession(session);
          this.manager.joinRoom(message.roomId, session);
          break;
        }
        case 'watchRoom': {
          this.syncSessionUser(session);
          const target = this.manager.getRoom(message.roomId);
          if (!target) throw new RoomError('ROOM_NOT_FOUND', '房间不存在');
          if (session.roomId) this.manager.leaveSession(session);
          this.manager.watchRoom(message.roomId, session);
          break;
        }
        case 'leaveRoom': {
          this.manager.leaveSession(session);
          this.send(session.socket, { type: 'leftRoom' });
          break;
        }
        case 'voteStart': {
          const room = this.requirePlayerRoom(session);
          room.setVote(session.playerId!, message.vote);
          break;
        }
        case 'transferHost': {
          const room = this.requirePlayerRoom(session);
          room.transferHost(session.playerId!, message.playerId);
          break;
        }
        case 'setRoomRated': {
          const room = this.requirePlayerRoom(session);
          room.setRated(session.playerId!, message.rated);
          break;
        }
        case 'move': {
          const room = this.requirePlayerRoom(session);
          room.handleMove(
            session.playerId!,
            message.from,
            message.to,
            message.routeId,
            message.seq,
            message.split,
          );
          break;
        }
        case 'cancelMoves': {
          const room = this.requirePlayerRoom(session);
          room.cancelPendingMoves(session.playerId!);
          break;
        }
        case 'focus': {
          const room = this.requirePlayerRoom(session);
          room.setPlayerFocus(session.playerId!, message.x, message.y);
          break;
        }
        case 'chat': {
          const room = this.requirePlayerRoom(session);
          room.handleChat(session.playerId!, message.text);
          break;
        }
        case 'listMaps': {
          this.send(session.socket, { type: 'mapList', maps: this.manager.mapStore.list() });
          break;
        }
        case 'getMap': {
          const map = this.manager.mapStore.get(message.id);
          if (!map) throw new RoomError('MAP_NOT_FOUND', '地图不存在或已失效');
          this.send(session.socket, { type: 'mapDetail', map });
          break;
        }
        case 'deleteMap': {
          this.manager.deleteMap(message.id, {
            id: session.user.id,
            role: session.user.role,
          });
          this.sendMapListToAll();
          break;
        }
        case 'publishMap': {
          const map = this.manager.mapStore.publish(
            {
              name: message.name,
              width: message.width,
              height: message.height,
              tiles: message.tiles,
              ...(message.cityArmies !== undefined ? { cityArmies: message.cityArmies } : {}),
              ...(message.baseColors !== undefined ? { baseColors: message.baseColors } : {}),
            },
            session.user.id,
          );
          this.send(session.socket, { type: 'mapPublished', map });
          this.sendMapListToAll();
          break;
        }
        case 'setRoomMap': {
          const room = this.requirePlayerRoom(session);
          room.setMap(session.playerId!, message.mapId);
          break;
        }
        case 'updateRoomSettings': {
          const room = this.requirePlayerRoom(session);
          room.updateSettings(session.playerId!, message.settings);
          break;
        }
        case 'getReplaySnapshot': {
          const room = this.requireRoomSession(session);
          room.sendReplaySnapshot(session, message.snapshotId);
          break;
        }
      }
    } catch (error) {
      if (error instanceof RoomError) {
        if (!error.broadcasted) this.sendError(session, error.code, error.message);
      } else if (error instanceof MapStoreError) {
        this.sendError(session, error.code, error.message);
      } else {
        console.error('Unexpected websocket message error', error);
        this.sendError(session, 'INTERNAL_ERROR', '服务器处理消息失败');
      }
    }
  }

  private requireRoomSession(session: Session) {
    if (!session.roomId) {
      throw new RoomError('NOT_IN_ROOM', '你还没有加入房间');
    }
    const room = this.manager.getRoom(session.roomId);
    if (!room) throw new RoomError('ROOM_NOT_FOUND', '房间不存在');
    if (
      session.playerId !== null &&
      !room.isCurrentConnection(session.playerId, session.socket)
    ) {
      throw new RoomError('SESSION_REPLACED', '当前连接已被新连接替换');
    }
    return room;
  }

  private requirePlayerRoom(session: Session) {
    const room = this.requireRoomSession(session);
    if (session.playerId === null) {
      throw new RoomError('NOT_A_PLAYER', '旁观者不能执行此操作');
    }
    return room;
  }

  /** Pull a rating/profile change made over HTTP into this long-lived WS session. */
  private syncSessionUser(session: Session): void {
    const latest = this.persistence.getUserById(session.user.id);
    if (!latest) return;
    session.user.username = latest.username;
    session.user.role = latest.role;
    session.user.rating = latest.rating;
    session.user.banned = latest.banned;
    session.user.createdAt = latest.createdAt;
    if (latest.banned) {
      this.disconnectUser(session.user.id);
      throw new RoomError('ACCOUNT_BANNED', '该账号已被封禁');
    }
  }

  private assertSessionCurrent(session: Session): void {
    if (!session.roomId || session.playerId === null) return;
    const room = this.manager.getRoom(session.roomId);
    if (room && !room.isCurrentConnection(session.playerId, session.socket)) {
      throw new RoomError('SESSION_REPLACED', '当前连接已被新连接替换');
    }
  }

  private allowMessage(socket: WebSocket): boolean {
    const now = Date.now();
    let window = this.rateWindows.get(socket);
    if (!window || now - window.startedAt >= RATE_WINDOW_MS) {
      window = { startedAt: now, count: 0 };
      this.rateWindows.set(socket, window);
    }
    window.count += 1;
    if (window.count <= MAX_MESSAGES_PER_WINDOW) return true;
    if (window.count === MAX_MESSAGES_PER_WINDOW + 1) {
      this.send(socket, {
        type: 'error',
        code: 'RATE_LIMITED',
        message: '消息过于频繁，请稍后重试',
      });
    }
    return false;
  }

  private handleClose(session: Session): void {
    this.sessions.delete(session.socket);
    this.alive.delete(session.socket);
    this.rateWindows.delete(session.socket);
    this.manager.disconnectSession(session);
  }

  private checkHeartbeat(): void {
    for (const ws of this.sessions.keys()) {
      const session = this.sessions.get(ws);
      if (session) {
        const latest = this.persistence.getUserById(session.user.id);
        if (!latest || latest.banned) {
          session.user.banned = true;
          this.disconnectUser(session.user.id);
          continue;
        }
      }
      if (this.alive.get(ws) === false) {
        ws.terminate();
        continue;
      }
      this.alive.set(ws, false);
      try {
        ws.ping();
      } catch {
        ws.terminate();
      }
    }
  }

  private send(socket: WebSocket, message: ServerToClientMessage): void {
    if (socket.readyState !== WebSocket.OPEN) return;
    this.sendEncoded(socket, encodeServerMessage(message));
  }

  private sendEncoded(socket: WebSocket, encoded: string): boolean {
    if (socket.readyState !== WebSocket.OPEN) return false;
    try {
      socket.send(encoded);
      return true;
    } catch {
      return false;
    }
  }

  private sendError(session: Session, code: string, message: string): void {
    this.send(session.socket, { type: 'error', code, message });
  }

  private roomListMessage(): Extract<ServerToClientMessage, { type: 'roomList' }> {
    // The push only carries the newest window; totals let the lobby page further.
    const ended = this.persistence.database.isClosed
      ? null
      : listRecentMatchHistoryPage(this.persistence, { limit: LOBBY_ENDED_MATCH_LIMIT, offset: 0 });
    return {
      type: 'roomList',
      rooms: this.manager.listRooms(),
      endedMatches: ended?.items ?? [],
      endedMatchesTotal: ended?.total ?? 0,
      endedMatchesHasMore: ended?.hasMore ?? false,
      endedMatchesNextBefore: ended?.nextBefore ?? null,
    };
  }

  sendRoomList(socket: WebSocket): void {
    this.send(socket, this.roomListMessage());
  }

  sendRoomListToAll(): void {
    const message: ServerToClientMessage = this.roomListMessage();
    const encoded = encodeServerMessage(message);
    if (encoded === this.lastRoomListEncoded) return;
    let delivered = true;
    for (const socket of this.sessions.keys()) {
      if (!this.sendEncoded(socket, encoded)) delivered = false;
    }
    if (delivered) this.lastRoomListEncoded = encoded;
  }

  sendMapListToAll(): void {
    const message: ServerToClientMessage = { type: 'mapList', maps: this.manager.mapStore.list() };
    const encoded = encodeServerMessage(message);
    if (encoded === this.lastMapListEncoded) return;
    let delivered = true;
    for (const socket of this.sessions.keys()) {
      if (!this.sendEncoded(socket, encoded)) delivered = false;
    }
    if (delivered) this.lastMapListEncoded = encoded;
  }

  disconnectUser(userId: number): void {
    for (const [socket, session] of this.sessions) {
      if (session.user.id !== userId) continue;
      try {
        socket.close(4001, 'Signed out');
      } catch {
        socket.terminate();
      }
    }
  }

  close(): void {
    clearInterval(this.heartbeat);
    this.httpServer.off('upgrade', this.onUpgrade);
    for (const socket of this.sessions.keys()) {
      try {
        socket.terminate();
      } catch {
        // Ignore.
      }
    }
    this.sessions.clear();
    this.alive.clear();
    this.rateWindows.clear();
    this.lastRoomListEncoded = null;
    this.lastMapListEncoded = null;
    this.wss.close();
  }
}
