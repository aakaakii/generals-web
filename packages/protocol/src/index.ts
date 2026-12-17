import { z } from 'zod';
import type {
  GameEvent,
  GamePlayer,
  Position,
  SerializedView,
  TileDiff,
} from '@generals/game-core';

export const PROTOCOL_VERSION = 2;

export type RoomPhase = 'waiting' | 'playing' | 'ended';

export interface RoomPlayerSummary {
  id: number;
  nickname: string;
  color: string;
  connected: boolean;
  voted: boolean;
  isHost: boolean;
  eliminated: boolean;
}

/** Authoritative totals across the whole map, independent of each client's fog view. */
export interface PlayerStanding {
  playerId: number;
  army: number;
  land: number;
}

export interface RoomSummary {
  id: string;
  name: string;
  phase: RoomPhase;
  players: number;
  maxPlayers: number;
  hostName: string;
}

export interface RoomState {
  id: string;
  name: string;
  phase: RoomPhase;
  hostId: number | null;
  maxPlayers: number;
  tickMs: number;
  players: RoomPlayerSummary[];
  votes: {
    voted: number;
    total: number;
  };
  canStart: boolean;
}

export interface ChatMessage {
  fromId: number | null;
  nickname: string;
  text: string;
  ts: number;
}

export type ClientToServerMessage =
  | { type: 'hello'; nickname: string }
  | { type: 'listRooms' }
  | { type: 'createRoom'; name: string }
  | { type: 'joinRoom'; roomId: string; token?: string }
  | { type: 'leaveRoom' }
  | { type: 'voteStart'; vote: boolean }
  | { type: 'startGame' }
  | { type: 'move'; routeId: string; seq: number; from: Position; to: Position }
  | { type: 'cancelMoves' }
  | { type: 'chat'; text: string }
  | { type: 'ping'; t: number };

export type ServerToClientMessage =
  | { type: 'welcome'; sessionId: string; protocolVersion: number }
  | { type: 'roomList'; rooms: RoomSummary[] }
  | { type: 'roomState'; room: RoomState }
  | { type: 'joined'; roomId: string; playerId: number; token: string }
  | {
      type: 'gameStarted';
      roomId: string;
      tick: number;
      width: number;
      height: number;
      players: GamePlayer[];
      standings?: PlayerStanding[];
    }
  | { type: 'snapshot'; tick: number; view: SerializedView; standings?: PlayerStanding[] }
  | { type: 'tick'; tick: number; diffs: TileDiff[]; events: GameEvent[]; standings?: PlayerStanding[] }
  | {
      type: 'commandResult';
      tick: number;
      routeId: string;
      seq: number;
      status: 'ok' | 'repelled' | 'blocked' | 'closed';
      from: Position;
      to: Position;
      reason?: string;
    }
  | { type: 'chat'; message: ChatMessage }
  | {
      type: 'gameEnded';
      winnerId: number | null;
      winnerName: string | null;
      tick: number;
      reason: string;
    }
  | { type: 'leftRoom'; reason?: string }
  | { type: 'error'; code: string; message: string }
  | { type: 'pong'; t: number };

const nicknameSchema = z.string().trim().min(1).max(24);
const roomNameSchema = z.string().trim().min(1).max(32);
const roomIdSchema = z.string().trim().min(4).max(8);
const coordinateSchema = z.number().int().min(0).max(255);
const positionSchema = z.object({ x: coordinateSchema, y: coordinateSchema });

export const clientToServerSchema = z.discriminatedUnion('type', [
  z.object({ type: z.literal('hello'), nickname: nicknameSchema }),
  z.object({ type: z.literal('listRooms') }),
  z.object({ type: z.literal('createRoom'), name: roomNameSchema }),
  z.object({ type: z.literal('joinRoom'), roomId: roomIdSchema, token: z.string().optional() }),
  z.object({ type: z.literal('leaveRoom') }),
  z.object({ type: z.literal('voteStart'), vote: z.boolean() }),
  z.object({ type: z.literal('startGame') }),
  z.object({
    type: z.literal('move'),
    routeId: z.string().min(1).max(64),
    seq: z.number().int().min(1).max(1_000_000),
    from: positionSchema,
    to: positionSchema,
  }),
  z.object({ type: z.literal('cancelMoves') }),
  z.object({ type: z.literal('chat'), text: z.string().trim().min(1).max(200) }),
  z.object({ type: z.literal('ping'), t: z.number() }),
]);

export function parseClientMessage(raw: string): ClientToServerMessage {
  const json: unknown = JSON.parse(raw);
  return clientToServerSchema.parse(json) as ClientToServerMessage;
}

export function safeParseClientMessage(raw: string) {
  try {
    const json: unknown = JSON.parse(raw);
    return clientToServerSchema.safeParse(json);
  } catch (error) {
    return {
      success: false as const,
      error: {
        issues: [{ message: error instanceof Error ? error.message : 'Invalid JSON' }],
      },
    };
  }
}

export function encodeServerMessage(message: ServerToClientMessage): string {
  return JSON.stringify(message);
}
