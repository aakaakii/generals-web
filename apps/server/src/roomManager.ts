import type { GameConfig } from '@generals/game-core';
import type { RoomSummary } from '@generals/protocol';
import { MapStore } from './mapStore.js';
import { Room, RoomError } from './room.js';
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
  ) {
    this.mapStore.onDelete((id) => {
      for (const room of this.rooms.values()) room.handleMapDeleted(id);
    });
  }

  private generateRoomCode(): string {
    for (let attempt = 0; attempt < 1000; attempt += 1) {
      let code = '';
      for (let i = 0; i < 4; i += 1) {
        code += ROOM_CODE_ALPHABET[Math.floor(Math.random() * ROOM_CODE_ALPHABET.length)];
      }
      if (!this.rooms.has(code)) return code;
    }
    return `R${Date.now().toString(36).toUpperCase().slice(-3)}`;
  }

  listRooms(): RoomSummary[] {
    return [...this.rooms.values()]
      .filter((room) => room.isOpenForJoin())
      .map((room) => room.summary())
      .sort((a, b) => a.id.localeCompare(b.id));
  }

  getRoom(roomId: string): Room | undefined {
    return this.rooms.get(roomId.toUpperCase());
  }

  deleteMap(id: string): void {
    this.mapStore.delete(id);
  }

  assertCanCreateRoom(): void {
    if (this.rooms.size >= MAX_ROOMS) {
      throw new RoomError('SERVER_BUSY', '房间数量已达上限，请稍后重试');
    }
  }

  createRoom(name: string): Room {
    this.assertCanCreateRoom();
    const id = this.generateRoomCode();
    let room!: Room;
    room = new Room(
      id,
      name,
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
    );
    this.rooms.set(id, room);
    this.onRoomsChanged();
    return room;
  }

  joinRoom(roomId: string, session: Session, nickname: string, token?: string): Room {
    const room = this.getRoom(roomId);
    if (!room) throw new RoomError('ROOM_NOT_FOUND', '房间不存在');
    room.join(session, nickname, token);
    this.onRoomsChanged();
    return room;
  }

  private detachSession(session: Session, mode: 'leave' | 'disconnect'): void {
    if (!session.roomId) return;
    const room = this.getRoom(session.roomId);
    if (room && session.playerId !== null) {
      const empty = mode === 'leave'
        ? room.leave(session.playerId, session.socket)
        : room.disconnect(session.playerId, session.socket);
      if (empty) {
        room.destroy();
        this.rooms.delete(room.id);
      }
    }
    session.roomId = null;
    session.playerId = null;
    session.playerToken = null;
    this.onRoomsChanged();
  }

  leaveSession(session: Session): void {
    this.detachSession(session, 'leave');
  }

  disconnectSession(session: Session): void {
    this.detachSession(session, 'disconnect');
  }

  setNickname(session: Session, nickname: string): void {
    session.nickname = nickname;
    session.nicknameSet = true;
    if (session.roomId && session.playerId !== null) {
      const room = this.getRoom(session.roomId);
      room?.setNickname(session.playerId, nickname, session.socket);
    }
  }

  destroyAll(): void {
    for (const room of this.rooms.values()) room.destroy();
    this.rooms.clear();
  }
}
