import { z } from 'zod';
import type {
  GameEvent,
  GamePlayer,
  Position,
  SerializedView,
  TileDiff,
} from '@generals/game-core';

export const PROTOCOL_VERSION = 4;

/** Defaults for configurable, non-retroactive rated-match and invite rules. */
export const DEFAULT_ELO_WEIGHT = 0.7;
export const DEFAULT_FIRST_PLACE_BONUS = 0.3;
export const DEFAULT_INVITE_PRICE = 1;

export interface RatingSettings {
  eloWeight: number;
  firstPlaceBonus: number;
  invitePrice: number;
  updatedAt: number;
}

export interface RatingSettingsInput {
  eloWeight: number;
  firstPlaceBonus: number;
  invitePrice: number;
}

/** Official-style speed steps, interpreted relative to this server's base tickMs. */
export const ROOM_SPEED_OPTIONS = [0.25, 0.5, 0.75, 1, 1.5, 2, 3, 4] as const;

export type RoomPhase = 'waiting' | 'playing' | 'ended';
export type UserRole = 'user' | 'admin';
export type RoomJoinRole = 'player' | 'spectator';

export interface PublicUser {
  id: number;
  username: string;
  role: UserRole;
  rating: number;
  /** True for permanently banned accounts; public projections always include it. */
  banned?: boolean;
  createdAt: number;
}

export interface AccountStats {
  games: number;
  wins: number;
  losses: number;
  bestRating: number;
}

export interface RatingLeaderboardEntry {
  rank: number;
  userId: number;
  username: string;
  rating: number;
  banned?: boolean;
  games: number;
  wins: number;
}

export interface InviteCodeSummary {
  code: string;
  kind: UserRole;
  consumed: boolean;
  createdAt: number;
  consumedAt: number | null;
}

export interface MatchHistoryParticipant {
  userId: number;
  username: string;
  /** Current account state, not a historical snapshot. */
  banned?: boolean;
  rank: number;
  kills: number;
  deathTick: number | null;
  ratingBefore: number;
  ratingAfter: number;
  ratingDelta: number;
}

export interface MatchHistoryItem {
  id: string;
  /** Room code for matches settled after the room-history migration. */
  roomId: string | null;
  mapName: string | null;
  rated: boolean;
  startedAt: number;
  endedAt: number;
  durationMs: number;
  winnerUserId: number | null;
  winnerUsername: string | null;
  participants: MatchHistoryParticipant[];
}

/** One rated settlement on a player's rating curve, oldest first. */
export interface RatingHistoryPoint {
  matchId: string;
  endedAt: number;
  ratingAfter: number;
  ratingDelta: number;
  rank: number;
}

/** One page of match history; items always uses the newest-first order. */
export interface MatchHistoryPage {
  items: MatchHistoryItem[];
  total: number;
  limit: number;
  /** Legacy offset paging field; keyset clients should use `nextBefore`. */
  offset: number;
  hasMore: boolean;
  /**
   * Exclusive keyset cursor: the id of the oldest item on this page. Pass it
   * back as `?before=` to fetch the next (older) page without skipping rows
   * when new matches are inserted in the meantime. Null when exhausted.
   */
  nextBefore: string | null;
}

export interface PublicUserProfile extends PublicUser {
  stats: AccountStats;
  /** First page only; use /api/users/:id/matches for older records. */
  matches: MatchHistoryItem[];
  /** Settled matches for this user across all pages. */
  matchesTotal?: number;
  matchesHasMore?: boolean;
  /** Rated settlements only, oldest first; may be capped to the most recent ones. */
  ratingHistory?: RatingHistoryPoint[];
  /** Rated settlements in total, so a capped curve can say so. */
  ratingHistoryTotal?: number;
}

export interface UserProfile extends PublicUserProfile {
  invites: InviteCodeSummary[];
  /** Rating deducted by the server for the next normal invite code. */
  invitePrice: number;
}

export interface RoomListPlayer {
  id: number;
  userId: number;
  username: string;
  rating: number;
  color: string;
  isHost: boolean;
}

export interface RoomPlayerSummary {
  id: number;
  userId: number;
  nickname: string;
  rating: number;
  color: string;
  connected: boolean;
  voted: boolean;
  isHost: boolean;
  eliminated: boolean;
  /** True once eliminated, and for everyone after the match has ended. */
  spectating: boolean;
  kills: number;
  deathTick: number | null;
}

/** Authoritative totals across the whole map, independent of each client's fog view. */
export interface PlayerStanding {
  playerId: number;
  army: number;
  land: number;
}

/**
 * O(1) local-economy inputs for one player. The client adds `baseCityIncome`
 * and subtracts `oceanDecay` every tick, and adds `globalIncome` on every
 * `globalEveryTicks` tick. These values only change when territory changes,
 * so they travel on snapshots and on the sparse tick that observes the change.
 */
export interface PlayerIncome {
  playerId: number;
  baseCityIncome: number;
  globalIncome: number;
  oceanDecay: number;
}

export interface IncomeRules {
  baseIncome: number;
  cityIncome: number;
  globalEveryTicks: number;
}

export interface RoomSummary {
  id: string;
  phase: RoomPhase;
  rated: boolean;
  createdAt: number;
  startedAt: number | null;
  playerCount: number;
  maxPlayers: number;
  hostName: string;
  mapName?: string | null;
  players: RoomListPlayer[];
}

/**
 * Room-level settings exposed to the lobby. Only options that exist in the
 * official lobby are kept. `speed` is honestly relative to this server's own
 * base tickMs (default 500ms), not "the official default speed".
 */
export interface RoomSettings {
  /** One of ROOM_SPEED_OPTIONS; tickMs = max(20, round(baseTickMs / speed)). */
  speed: number;
  /** Random-map width/height, 4..128; a preset map overrides these when started. */
  width: number;
  height: number;
  /** 0..0.4, and mountainRatio + cityRatio <= 0.6. */
  mountainRatio: number;
  /** 0..0.4, and mountainRatio + cityRatio <= 0.6. */
  cityRatio: number;
  /** Hide all initial terrain/garrison intel until visibly explored; the field name is kept for compatibility. */
  hideMountainsCities: boolean;
}

export interface RoomState {
  id: string;
  phase: RoomPhase;
  rated: boolean;
  createdAt: number;
  startedAt: number | null;
  hostId: number | null;
  maxPlayers: number;
  /** Currently effective tick duration in milliseconds. */
  tickMs: number;
  /** Fixed base tick duration configured for this room; speed is relative to it. */
  baseTickMs: number;
  settings: RoomSettings;
  mapId: string | null;
  mapName: string | null;
  players: RoomPlayerSummary[];
  votes: {
    voted: number;
    required: number;
    total: number;
  };
  /** Milliseconds until the pre-game ready countdown ends, or null when inactive. */
  countdownRemainingMs: number | null;
  canStart: boolean;
}

export interface MapSummary {
  id: string;
  name: string;
  width: number;
  height: number;
  ownerId: number | null;
  updatedAt: number;
}

export interface MapDetail {
  id: string;
  name: string;
  width: number;
  height: number;
  ownerId: number | null;
  /** Standard base64, two 4-bit tile nibbles per packed byte. */
  tiles: string;
  /**
   * Standard base64, one little-endian signed int16 per cell (-9999..9999);
   * absent when all zero. It carries the static initial armies of both City
   * and Neutral tiles: for City 0 means the default 20–39 roll, while for
   * Neutral 0 is a real zero garrison and negative values are allowed.
   */
  cityArmies?: string;
  /**
   * Standard base64, one 4-bit spawn color group per cell (0..8); absent
   * when every Base candidate is ungrouped. Non-zero values are only valid
   * on Base tiles. Encoding uses the same two-nibbles-per-byte grid codec as
   * tiles.
   */
  baseColors?: string;
  updatedAt: number;
}

export interface ChatMessage {
  fromId: number | null;
  nickname: string;
  rating?: number;
  text: string;
  ts: number;
}

export interface MatchRankingEntry {
  playerId: number;
  userId: number | null;
  username: string;
  ratingBefore: number;
  ratingAfter: number;
  ratingDelta: number;
  rank: number;
  kills: number;
  deathTick: number | null;
}

export type ReplayTimelineKind = 'elimination' | 'final';

export interface ReplayTimelineEntry {
  snapshotId: string;
  tick: number;
  kind: ReplayTimelineKind;
  playerId: number | null;
  killerId?: number | null;
  deathTick?: number | null;
  kills?: number;
  reason?: string;
}

/** A player's current selected tile, shared only with full-map spectators. */
export interface PlayerFocus {
  playerId: number;
  position: Position;
}

export type ClientToServerMessage =
  | { type: 'listRooms' }
  | { type: 'createRoom' }
  | { type: 'joinRoom'; roomId: string }
  | { type: 'watchRoom'; roomId: string }
  | { type: 'leaveRoom' }
  | { type: 'voteStart'; vote: boolean }
  | { type: 'transferHost'; playerId: number }
  | { type: 'setRoomRated'; rated: boolean }
  | { type: 'move'; routeId: string; seq: number; from: Position; to: Position; split?: boolean }
  | { type: 'cancelMoves' }
  | { type: 'focus'; x: number; y: number }
  | { type: 'chat'; text: string }
  | { type: 'ping'; t: number }
  | {
      type: 'publishMap';
      name: string;
      width: number;
      height: number;
      tiles: string;
      cityArmies?: string;
      baseColors?: string;
    }
  | { type: 'listMaps' }
  | { type: 'getMap'; id: string }
  | { type: 'deleteMap'; id: string }
  | { type: 'setRoomMap'; mapId: string | null }
  | { type: 'updateRoomSettings'; settings: Partial<RoomSettings> }
  | { type: 'getReplaySnapshot'; snapshotId: string };

export type ServerToClientMessage =
  | { type: 'welcome'; sessionId: string; protocolVersion: number; user: PublicUser }
  | {
      type: 'roomList';
      rooms: RoomSummary[];
      endedMatches?: MatchHistoryItem[];
      /** All settled matches, so the lobby can page beyond the pushed window. */
      endedMatchesTotal?: number;
      /**
       * Whether records older than the pushed (newest 10) window exist. This is
       * only a property of the push window; a client that already loaded older
       * pages must derive "load more" from its own contiguous loaded prefix.
       */
      endedMatchesHasMore?: boolean;
      /** Cursor of the oldest pushed match; null when the window is complete. */
      endedMatchesNextBefore?: string | null;
    }
  | { type: 'roomState'; room: RoomState }
  | { type: 'joined'; roomId: string; role: RoomJoinRole; playerId: number | null }
  | {
      type: 'gameStarted';
      roomId: string;
      tick: number;
      width: number;
      height: number;
      /** True when this match started from a preset map (full-map first frame / fit). */
      preset: boolean;
      rated: boolean;
      players: GamePlayer[];
      standings?: PlayerStanding[];
      incomeRules?: IncomeRules;
      income?: PlayerIncome[];
    }
  | {
      type: 'snapshot';
      tick: number;
      view: SerializedView;
      standings?: PlayerStanding[];
      income?: PlayerIncome[];
    }
  | {
      type: 'tick';
      tick: number;
      diffs: TileDiff[];
      events: GameEvent[];
      standings?: PlayerStanding[];
      income?: PlayerIncome[];
    }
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
      rated: boolean;
      ranking: MatchRankingEntry[];
    }
  | { type: 'replayTimeline'; entries: ReplayTimelineEntry[] }
  | { type: 'playerFocuses'; focuses: PlayerFocus[] }
  | { type: 'playerFocus'; playerId: number; position: Position | null }
  | {
      type: 'replaySnapshot';
      snapshotId: string;
      tick: number;
      view: SerializedView;
      standings?: PlayerStanding[];
    }
  | { type: 'leftRoom'; reason?: string }
  | { type: 'error'; code: string; message: string }
  | { type: 'pong'; t: number }
  | { type: 'mapList'; maps: MapSummary[] }
  | { type: 'mapDetail'; map: MapDetail }
  | { type: 'mapPublished'; map: MapSummary };

const roomIdSchema = z.string().trim().min(4).max(8);
const coordinateSchema = z.number().int().min(0).max(255);
const positionSchema = z.object({ x: coordinateSchema, y: coordinateSchema });

const mapNameSchema = z.string().trim().min(1).max(32);
const mapIdSchema = z.string().trim().min(1).max(32);
const mapDimensionSchema = z.number().int().min(4).max(128);

// Keep value/range validation in the room so invalid settings always produce
// the precise INVALID_SETTING error code; zod only guards the JSON shape.
const roomSettingsPatchSchema = z
  .object({
    speed: z.number().finite().optional(),
    width: z.number().finite().optional(),
    height: z.number().finite().optional(),
    mountainRatio: z.number().finite().optional(),
    cityRatio: z.number().finite().optional(),
    hideMountainsCities: z.boolean().optional(),
  })
  .passthrough();

export const clientToServerSchema = z.discriminatedUnion('type', [
  z.object({ type: z.literal('listRooms') }),
  z.object({ type: z.literal('createRoom') }),
  z.object({ type: z.literal('joinRoom'), roomId: roomIdSchema }),
  z.object({ type: z.literal('watchRoom'), roomId: roomIdSchema }),
  z.object({ type: z.literal('leaveRoom') }),
  z.object({ type: z.literal('voteStart'), vote: z.boolean() }),
  z.object({ type: z.literal('transferHost'), playerId: z.number().int().min(1).max(255) }),
  z.object({ type: z.literal('setRoomRated'), rated: z.boolean() }),
  z.object({
    type: z.literal('move'),
    routeId: z.string().min(1).max(64),
    seq: z.number().int().min(1).max(1_000_000),
    from: positionSchema,
    to: positionSchema,
    split: z.boolean().optional(),
  }),
  z.object({ type: z.literal('cancelMoves') }),
  z.object({ type: z.literal('focus'), x: coordinateSchema, y: coordinateSchema }),
  z.object({ type: z.literal('chat'), text: z.string().trim().min(1).max(200) }),
  z.object({ type: z.literal('ping'), t: z.number() }),
  z.object({
    type: z.literal('publishMap'),
    name: mapNameSchema,
    width: mapDimensionSchema,
    height: mapDimensionSchema,
    tiles: z.string().min(1).max(30_000),
    cityArmies: z.string().max(60_000).optional(),
    baseColors: z.string().max(30_000).optional(),
  }),
  z.object({ type: z.literal('listMaps') }),
  z.object({ type: z.literal('getMap'), id: mapIdSchema }),
  z.object({ type: z.literal('deleteMap'), id: mapIdSchema }),
  z.object({
    type: z.literal('setRoomMap'),
    mapId: mapIdSchema.nullable(),
  }),
  z.object({
    type: z.literal('updateRoomSettings'),
    settings: roomSettingsPatchSchema,
  }),
  z.object({ type: z.literal('getReplaySnapshot'), snapshotId: z.string().min(1).max(64) }),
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
// ---------------------------------------------------------------------------
// Node/browser-universal base64 and compact map-grid codecs (no Buffer types).
// ---------------------------------------------------------------------------

const BASE64_ALPHABET = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';
const BASE64_CODES = (() => {
  const table = new Int16Array(128).fill(-1);
  for (let i = 0; i < BASE64_ALPHABET.length; i += 1) {
    table[BASE64_ALPHABET.charCodeAt(i)] = i;
  }
  return table;
})();

function bytesToBase64(bytes: Uint8Array): string {
  let out = '';
  const length = bytes.length;
  for (let i = 0; i < length; i += 3) {
    const b0 = bytes[i]!;
    const has1 = i + 1 < length;
    const has2 = i + 2 < length;
    const b1 = has1 ? bytes[i + 1]! : 0;
    const b2 = has2 ? bytes[i + 2]! : 0;
    out += BASE64_ALPHABET[b0 >> 2]!;
    out += BASE64_ALPHABET[((b0 & 0x03) << 4) | (b1 >> 4)]!;
    out += has1 ? BASE64_ALPHABET[((b1 & 0x0f) << 2) | (b2 >> 6)]! : '=';
    out += has2 ? BASE64_ALPHABET[b2 & 0x3f]! : '=';
  }
  return out;
}

function base64ToBytes(text: string): Uint8Array {
  const source = text.trim();
  if (source.length === 0) return new Uint8Array(0);
  if (source.length % 4 !== 0) throw new Error('base64 长度无效：必须是 4 的倍数');
  const result = new Uint8Array((source.length / 4) * 3);
  let out = 0;
  for (let i = 0; i < source.length; i += 4) {
    const lastGroup = i + 4 === source.length;
    const c0 = source.charCodeAt(i);
    const c1 = source.charCodeAt(i + 1);
    const c2 = source.charCodeAt(i + 2);
    const c3 = source.charCodeAt(i + 3);
    let padding = 0;
    if (c2 === 61) padding = 2;
    else if (c3 === 61) padding = 1;
    if (padding > 0 && !lastGroup) throw new Error('base64 填充位置无效');
    if (padding === 2 && c3 !== 61) throw new Error('base64 填充数量无效');
    const decode = (code: number): number => {
      const value = code < 128 ? BASE64_CODES[code]! : -1;
      if (value < 0) throw new Error('base64 包含无效字符');
      return value;
    };
    const v0 = decode(c0);
    const v1 = decode(c1);
    const v2 = padding === 2 ? 0 : decode(c2);
    const v3 = padding >= 1 ? 0 : decode(c3);
    const triple = (v0 << 18) | (v1 << 12) | (v2 << 6) | v3;
    result[out++] = (triple >> 16) & 0xff;
    if (padding < 2) result[out++] = (triple >> 8) & 0xff;
    if (padding < 1) result[out++] = triple & 0xff;
  }
  return result.subarray(0, out);
}

/**
 * Pack two 4-bit tile values per byte (low nibble = even cell, high nibble =
 * odd cell) and encode as standard base64. Independent of Node's Buffer.
 */
export function encodeTileGrid(tiles: Uint8Array): string {
  const packed = new Uint8Array(Math.ceil(tiles.length / 2));
  for (let i = 0; i < tiles.length; i += 1) {
    const value = tiles[i]!;
    if (value < 0 || value > 0x0f) throw new Error(`地形值超出 4 位范围：${value}`);
  }
  for (let i = 0; i < tiles.length; i += 2) {
    const low = tiles[i]! & 0x0f;
    const high = i + 1 < tiles.length ? tiles[i + 1]! & 0x0f : 0;
    packed[i >> 1] = low | (high << 4);
  }
  return bytesToBase64(packed);
}

export function decodeTileGrid(text: string, cells: number): Uint8Array {
  if (!Number.isInteger(cells) || cells < 0) throw new Error('单元格数量无效');
  const bytes = base64ToBytes(text);
  const expected = Math.ceil(cells / 2);
  if (bytes.length !== expected) {
    throw new Error(`地形数据长度不符：期望 ${expected} 字节，实际 ${bytes.length} 字节`);
  }
  const tiles = new Uint8Array(cells);
  for (let i = 0; i < cells; i += 1) {
    const byte = bytes[i >> 1]!;
    tiles[i] = i % 2 === 0 ? byte & 0x0f : (byte >> 4) & 0x0f;
  }
  return tiles;
}

/**
 * One little-endian signed int16 per cell (-9999..9999), standard base64.
 * All-zero arrays encode to the empty string (which decodes as undefined).
 * The historical uint16 encoding only stored 0..9999, so every legacy payload
 * is still decoded identically by this signed codec.
 */
export function encodeCityArmies(armies: Int32Array): string {
  let any = false;
  for (let i = 0; i < armies.length; i += 1) {
    const value = armies[i]!;
    if (!Number.isInteger(value) || value < -9999 || value > 9999) {
      throw new Error(`初始兵力超出带符号 int16 范围（-9999..9999）：${value}`);
    }
    if (value !== 0) any = true;
  }
  if (!any) return '';
  const packed = new Uint8Array(armies.length * 2);
  for (let i = 0; i < armies.length; i += 1) {
    const value = armies[i]!;
    packed[i * 2] = value & 0xff;
    packed[i * 2 + 1] = (value >> 8) & 0xff;
  }
  return bytesToBase64(packed);
}

export function decodeCityArmies(
  text: string | undefined,
  cells: number,
): Int32Array | undefined {
  if (text === undefined) return undefined;
  const source = text.trim();
  if (source.length === 0) return undefined;
  if (!Number.isInteger(cells) || cells < 0) throw new Error('单元格数量无效');
  const bytes = base64ToBytes(source);
  const expected = cells * 2;
  if (bytes.length !== expected) {
    throw new Error(`城初始兵力数据长度不符：期望 ${expected} 字节，实际 ${bytes.length} 字节`);
  }
  const armies = new Int32Array(cells);
  for (let i = 0; i < cells; i += 1) {
    const raw = bytes[i * 2]! | (bytes[i * 2 + 1]! << 8);
    // Two's-complement sign extension: 0xffff is -1, not 65535.
    const value = raw >= 0x8000 ? raw - 0x10000 : raw;
    if (value < -9999 || value > 9999) {
      throw new Error(`初始兵力超出带符号 int16 范围（-9999..9999）：${value}`);
    }
    armies[i] = value;
  }
  return armies;
}
