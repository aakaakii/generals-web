import type { WebSocket } from 'ws';

export interface Session {
  id: string;
  nickname: string;
  nicknameSet: boolean;
  socket: WebSocket;
  roomId: string | null;
  playerId: number | null;
  playerToken: string | null;
}
