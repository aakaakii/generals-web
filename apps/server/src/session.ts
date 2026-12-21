import type { WebSocket } from 'ws';
import type { UserRole } from '@generals/protocol';

export interface SessionUser {
  id: number;
  username: string;
  role: UserRole;
  rating: number;
  banned?: boolean;
  createdAt: number;
}

export interface Session {
  id: string;
  user: SessionUser;
  socket: WebSocket;
  roomId: string | null;
  playerId: number | null;
}
