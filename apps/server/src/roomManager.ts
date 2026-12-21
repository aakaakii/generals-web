import { randomInt } from 'node:crypto';
import type { GameConfig } from '@generals/game-core';
import { DEFAULT_READY_COUNTDOWN_MS } from './config.js';
import type { RoomSummary } from '@generals/protocol';
import { MapStore } from './mapStore.js';
import { Room, RoomError, type RoomSettlementCallback } from './room.js';
import type { Session } from './session.js';

const ROOM_CODE_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
const MAX_ROOMS = 1000;

export class RoomManager {
  private readonly rooms = new Map<string, Room>();
  onRoomsChanged: () => void = () => {};

  constructor(
    private readonly config: GameConfig,
    private readonly disconnectGraceMs = 30000,
    readonly mapStore: MapStore = new MapStore(null),
    private readonly settleMatch?: RoomSettlementCallback,
    private readonly readyCountdownMs: number = DEFAULT_READY_COUNTDOWN_MS,
  ) {
    this.mapStore.onDelete((id) => {
      for (const room of this.rooms.values()) room.handleMapDeleted(id);
    });
  }

  private generateRoomCode(): string {
    for (let attempt = 0; attempt < 1000; attempt += 1) {
      let code = '';
      for (let i = 0; i < 4; i += 1) {
        code += ROOM_CODE_ALPHABET[randomInt(ROOM_CODE_ALPHABET.length)];
      }
      if (!this.rooms.has(code)) return code;
    }
    return `R${Date.now().toString(36).toUpperCase().slice(-3)}`;
  }

  listRooms(): RoomSummary[] {
    return [...this.rooms.values()]
      .filter((room) => room.isListed())
      .map((room) => room.summary())
      .sort((a, b) => {
        if (a.phase !== b.phase) return a.phase === 'waiting' ? -1 : 1;
        const aTime = a.phase === 'playing' ? a.startedAt ?? a.createdAt : a.createdAt;
        const bTime = b.phase === 'playing' ? b.startedAt ?? b.createdAt : b.createdAt;
        return bTime - aTime || b.createdAt - a.createdAt || a.id.localeCompare(b.id);
      });
  }

  getRoom(roomId: string): Room | undefined {
    return this.rooms.get(roomId.toUpperCase());
  }

  deleteMap(id: string, actor?: { id: number; role: 'user' | 'admin' }): void {
    this.mapStore.delete(id, actor);
  }

  assertCanCreateRoom(): void {
    if (this.rooms.size >= MAX_ROOMS) {
      throw new RoomError('SERVER_BUSY', '房间数量已达上限，请稍后重试');
    }
  }

  createRoom(): Room {
    this.assertCanCreateRoom();
    const id = this.generateRoomCode();
    let room!: Room;
    room = new Room(
      id,
      this.config,
      () => this.onRoomsChanged(),
      () => {
        if (room.isEmpty()) {
          room.destroy();
          this.rooms.delete(room.id);
          this.onRoomsChanged();
        }
      },
      this.disconnectGraceMs,
      this.mapStore,
      this.settleMatch,
      this.readyCountdownMs,
    );
    this.rooms.set(id, room);
    this.onRoomsChanged();
    return room;
  }

  joinRoom(roomId: string, session: Session): Room {
    const room = this.getRoom(roomId);
    if (!room) throw new RoomError('ROOM_NOT_FOUND', '房间不存在');
    room.join(session);
    this.onRoomsChanged();
    return room;
  }

  watchRoom(roomId: string, session: Session): Room {
    const room = this.getRoom(roomId);
    if (!room) throw new RoomError('ROOM_NOT_FOUND', '房间不存在');
    room.spectate(session);
    this.onRoomsChanged();
    return room;
  }

  /**
   * Remove every seated copy of a banned user immediately. Waiting/ended
   * seats disappear; a live seat is forced through the normal elimination
   * path so the remaining match can still settle without that account.
   */
  removeUserFromRooms(userId: number): void {
    let changed = false;
    for (const room of [...this.rooms.values()]) {
      for (const player of [...room.players.values()]) {
        if (player.userId !== userId) continue;
        // Keep the in-room copy consistent with the persisted -1 sentinel so
        // remaining clients immediately render the gray strike-through label.
        player.rating = -1;
        const empty = room.leave(player.id);
        if (empty) {
          room.destroy();
          this.rooms.delete(room.id);
        }
        changed = true;
      }
    }
    if (changed) this.onRoomsChanged();
  }

  private detachSession(session: Session, mode: 'leave' | 'disconnect'): void {
    if (!session.roomId) return;
    const room = this.getRoom(session.roomId);
    if (room) {
      if (session.playerId === null) {
        room.leaveSpectator(session);
      } else {
        const empty = mode === 'leave'
          ? room.leave(session.playerId, session.socket)
          : room.disconnect(session.playerId, session.socket);
        if (empty) {
          room.destroy();
          this.rooms.delete(room.id);
        }
      }
    }
    session.roomId = null;
    session.playerId = null;
    this.onRoomsChanged();
  }

  leaveSession(session: Session): void {
    this.detachSession(session, 'leave');
  }

  disconnectSession(session: Session): void {
    this.detachSession(session, 'disconnect');
  }

  destroyAll(): void {
    for (const room of this.rooms.values()) room.destroy();
    this.rooms.clear();
  }
}
