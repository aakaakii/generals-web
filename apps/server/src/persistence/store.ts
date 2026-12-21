import { createHash, randomBytes } from 'node:crypto';
import type {
  RatingLeaderboardEntry,
  RatingSettings,
  RatingSettingsInput,
} from '@generals/protocol';
import type { PersistenceDatabaseOptions } from './database.js';
import { PersistenceDatabase } from './database.js';
import { PersistenceError } from './errors.js';
import { hashPassword, MAX_PASSWORD_BYTES, verifyPassword } from './password.js';
import {
  RATING_SETTINGS_META_KEY,
  decodeRatingSettings,
  encodeRatingSettings,
  normalizeRatingSettingsInput,
} from './ratingSettings.js';
import {
  calculateElo,
  rankPlayers,
  roundRating,
  type EloPlayerResult,
  type RankedPlayer,
} from './ranking.js';

/** Same unambiguous 32-character alphabet used by RoomManager room codes. */
export const ROOM_CODE_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
export const NORMAL_INVITE_CODE_LENGTH = 6;
export const ADMIN_INVITE_CODE_PREFIX = 'ADM-';
export const ADMIN_INVITE_CODE_LENGTH = 8;
export const BOOTSTRAP_INVITE_COUNT = 10;
export const DEFAULT_SESSION_TTL_MS = 30 * 24 * 60 * 60 * 1_000;

const USERNAME_MAX_LENGTH = 24;
const MATCH_ID_MAX_LENGTH = 128;
const SESSION_TOKEN_MAX_LENGTH = 512;
const BOOTSTRAP_META_KEY = 'bootstrap_invite_codes_v1';
const CONTROL_CHARACTERS = /[\u0000-\u001f\u007f-\u009f]/;

const NORMAL_INVITE_PATTERN = new RegExp(`^[${ROOM_CODE_ALPHABET}]{${NORMAL_INVITE_CODE_LENGTH}}$`);
const ADMIN_INVITE_PATTERN = new RegExp(
  `^${ADMIN_INVITE_CODE_PREFIX}[${ROOM_CODE_ALPHABET}]{${ADMIN_INVITE_CODE_LENGTH}}$`,
);

/** Newest rated settlements kept for a rating curve; older ones are dropped. */
export const RATING_HISTORY_LIMIT = 200;
export type UserRole = 'user' | 'admin';
export type InviteCodeKind = 'normal' | 'admin';

export interface PublicUser {
  id: number;
  username: string;
  role: UserRole;
  rating: number;
  banned: boolean;
  createdAt: number;
}

export interface RegisterInput {
  username: string;
  password: string;
  inviteCode: string;
}

export interface AuthenticateInput {
  username: string;
  password: string;
}

export interface InviteCodeRecord {
  code: string;
  kind: InviteCodeKind;
  createdByUserId: number | null;
  createdAt: number;
  redeemedByUserId: number | null;
  redeemedAt: number | null;
}

export interface CreateSessionOptions {
  ttlMs?: number;
  now?: number;
}

export interface CreatedSession {
  token: string;
  userId: number;
  createdAt: number;
  expiresAt: number;
}

export interface VerifiedSession {
  user: PublicUser;
  createdAt: number;
  expiresAt: number;
}

export interface MatchParticipantInput {
  userId: number;
  kills: number;
  deathTick: number;
  winner: boolean;
}

export interface SettleMatchInput {
  matchId: string;
  /** Room code retained for the lobby's ended-match history. */
  roomId?: string | null;
  durationMs: number;
  mapSnapshot: unknown;
  rated: boolean;
  participants: readonly MatchParticipantInput[];
  playedAt?: number;
}

export interface SettledParticipant {
  userId: number;
  usernameSnapshot: string;
  /** Whether this account is currently banned (filled by `getMatch`). */
  banned?: boolean;
  rank: number;
  kills: number;
  deathTick: number;
  winner: boolean;
  ratingBefore: number;
  ratingAfter: number;
  ratingDelta: number;
}

export interface SettledMatch {
  matchId: string;
  roomId: string | null;
  playedAt: number;
  durationMs: number;
  mapSnapshot: unknown;
  rated: boolean;
  participants: SettledParticipant[];
}

export interface UserMatchHistoryQuery {
  limit?: number;
  /** Legacy offset paging; new clients should pass an exclusive `before` cursor. */
  offset?: number;
  /** Exclusive keyset cursor: the id of the oldest record already loaded. */
  before?: string | null;
}

export interface UserMatchHistoryItem {
  matchId: string;
  roomId: string | null;
  playedAt: number;
  durationMs: number;
  mapSnapshot: unknown;
  rated: boolean;
  usernameSnapshot: string;
  rank: number;
  kills: number;
  deathTick: number;
  winner: boolean;
  ratingBefore: number;
  ratingAfter: number;
  ratingDelta: number;
  participantCount: number;
}

export interface UserMatchHistoryPage {
  items: UserMatchHistoryItem[];
  total: number;
  limit: number;
  offset: number;
  hasMore: boolean;
  /** Pass as `before` to fetch the next (older) page; null when nothing is left. */
  nextBefore: string | null;
}

/** Newest-first page of settled matches for the lobby's ended shelf. */
export interface RecentMatchQuery {
  limit?: number;
  /** Legacy offset paging; new clients should pass an exclusive `before` cursor. */
  offset?: number;
  /** Exclusive keyset cursor: the id of the oldest record already loaded. */
  before?: string | null;
}

export interface RecentMatchPage {
  items: SettledMatch[];
  total: number;
  limit: number;
  offset: number;
  hasMore: boolean;
  /** Pass as `before` to fetch the next (older) page; null when nothing is left. */
  nextBefore: string | null;
}

/** One rated settlement on a player's rating curve. */
export interface UserRatingHistoryPoint {
  matchId: string;
  endedAt: number;
  ratingAfter: number;
  ratingDelta: number;
  rank: number;
}

export interface UserRatingHistory {
  /** Oldest first, ready to plot left to right. */
  items: UserRatingHistoryPoint[];
  /** Rated settlements in total, which can exceed items.length when capped. */
  total: number;
}
export interface PersistenceOptions extends PersistenceDatabaseOptions {
  clock?: () => number;
  defaultSessionTtlMs?: number;
}

interface UserRow {
  id: number;
  username: string;
  username_normalized: string;
  password_hash: string;
  role: UserRole;
  rating: number;
  banned: number;
  created_at: number;
}

interface InviteRow {
  code: string;
  kind: InviteCodeKind;
  created_by_user_id: number | null;
  created_at: number;
  redeemed_by_user_id: number | null;
  redeemed_at: number | null;
}

interface MatchRow {
  id: string;
  room_id: string | null;
  played_at: number;
  duration_ms: number;
  map_snapshot: string;
  rated: number;
  created_at: number;
}

interface MatchParticipantRow {
  match_id: string;
  user_id: number;
  username_snapshot: string;
  rank: number;
  kills: number;
  death_tick: number;
  winner: number;
  rating_before: number;
  rating_after: number;
  rating_delta: number;
}

interface HistoryRow extends MatchParticipantRow {
  room_id: string | null;
  played_at: number;
  duration_ms: number;
  map_snapshot: string;
  rated: number;
  participant_count: number;
}

interface RatingLeaderboardRow {
  user_id: number;
  username: string;
  rating: number;
  banned: number;
  games: number;
  wins: number;
}

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

function sha256Hex(value: string): string {
  return createHash('sha256').update(value, 'utf8').digest('hex');
}

function randomFromAlphabet(length: number): string {
  // The alphabet has exactly 32 characters, so a byte masked with 31 is uniform.
  const bytes = randomBytes(length);
  let result = '';
  for (let i = 0; i < length; i += 1) {
    result += ROOM_CODE_ALPHABET[bytes[i]! & 31];
  }
  return result;
}

function normalizeUsername(raw: unknown): { username: string; normalized: string } {
  if (typeof raw !== 'string') {
    throw new PersistenceError('INVALID_USERNAME', '用户名必须是字符串');
  }
  const username = raw.trim().normalize('NFKC');
  const length = Array.from(username).length;
  if (length < 1 || length > USERNAME_MAX_LENGTH || CONTROL_CHARACTERS.test(username)) {
    throw new PersistenceError(
      'INVALID_USERNAME',
      `用户名长度必须为 1 到 ${USERNAME_MAX_LENGTH} 个字符，且不能包含控制字符`,
    );
  }
  const normalized = username.toLowerCase();
  return { username, normalized };
}

function normalizeInviteCode(raw: unknown): string {
  if (typeof raw !== 'string') {
    throw new PersistenceError('INVALID_INVITE_CODE', '邀请码格式无效');
  }
  const code = raw.trim().toUpperCase();
  if (!NORMAL_INVITE_PATTERN.test(code) && !ADMIN_INVITE_PATTERN.test(code)) {
    throw new PersistenceError('INVALID_INVITE_CODE', '邀请码格式无效');
  }
  return code;
}

function normalizeMatchId(raw: unknown): string {
  if (typeof raw !== 'string') {
    throw new PersistenceError('INVALID_MATCH_INPUT', '对局编号必须是字符串');
  }
  const matchId = raw.trim();
  if (
    matchId.length < 1 ||
    matchId.length > MATCH_ID_MAX_LENGTH ||
    CONTROL_CHARACTERS.test(matchId)
  ) {
    throw new PersistenceError(
      'INVALID_MATCH_INPUT',
      `对局编号长度必须为 1 到 ${MATCH_ID_MAX_LENGTH} 个字符，且不能包含控制字符`,
    );
  }
  return matchId;
}

function normalizeRoomId(raw: unknown): string | null {
  if (raw === undefined || raw === null) return null;
  if (typeof raw !== 'string') {
    throw new PersistenceError('INVALID_MATCH_INPUT', '房间编号必须是字符串或 null');
  }
  const roomId = raw.trim().toUpperCase();
  if (roomId.length < 1 || roomId.length > 32 || CONTROL_CHARACTERS.test(roomId)) {
    throw new PersistenceError('INVALID_MATCH_INPUT', '房间编号长度必须为 1 到 32 个字符');
  }
  return roomId;
}

function assertTimestamp(value: unknown, label: string, code: 'INVALID_INPUT' | 'INVALID_MATCH_INPUT' = 'INVALID_INPUT'): asserts value is number {
  if (typeof value !== 'number' || !Number.isSafeInteger(value) || value < 0) {
    throw new PersistenceError(code, `${label} 必须是非负安全整数毫秒时间戳`);
  }
}

function assertNonNegativeInteger(value: unknown, label: string): asserts value is number {
  if (typeof value !== 'number' || !Number.isSafeInteger(value) || value < 0) {
    throw new PersistenceError('INVALID_MATCH_INPUT', `${label} 必须是非负安全整数`);
  }
}

function isUniqueConstraint(error: unknown, target: string): boolean {
  return error instanceof Error && error.message.includes('UNIQUE constraint failed') && error.message.includes(target);
}

function toPublicUser(row: UserRow): PublicUser {
  return {
    id: Number(row.id),
    username: String(row.username),
    role: row.role,
    rating: roundRating(Number(row.rating)),
    banned: Boolean(row.banned),
    createdAt: Number(row.created_at),
  };
}

function toInviteRecord(row: InviteRow): InviteCodeRecord {
  return {
    code: String(row.code),
    kind: row.kind,
    createdByUserId: row.created_by_user_id === null ? null : Number(row.created_by_user_id),
    createdAt: Number(row.created_at),
    redeemedByUserId: row.redeemed_by_user_id === null ? null : Number(row.redeemed_by_user_id),
    redeemedAt: row.redeemed_at === null ? null : Number(row.redeemed_at),
  };
}

function parseMapSnapshot(text: string): unknown {
  try {
    return JSON.parse(text) as unknown;
  } catch (error) {
    throw new PersistenceError('DATABASE_ERROR', `地图快照已损坏：${errorMessage(error)}`, {
      cause: error,
    });
  }
}

/**
 * SQLite-backed account, invite, session and match-history persistence layer.
 * All methods are self-contained and use only Node.js built-in modules.
 */
export class Persistence {
  readonly database: PersistenceDatabase;
  private readonly clock: () => number;
  private readonly defaultSessionTtlMs: number;

  constructor(databasePath = ':memory:', options: PersistenceOptions = {}) {
    const clock = options.clock ?? (() => Date.now());
    if (typeof clock !== 'function') {
      throw new PersistenceError('INVALID_INPUT', 'clock 必须是函数');
    }
    const defaultSessionTtlMs = options.defaultSessionTtlMs ?? DEFAULT_SESSION_TTL_MS;
    if (!Number.isSafeInteger(defaultSessionTtlMs) || defaultSessionTtlMs <= 0) {
      throw new PersistenceError('INVALID_INPUT', '默认会话有效期必须是正整数毫秒');
    }
    this.database = new PersistenceDatabase(databasePath, options);
    this.clock = clock;
    this.defaultSessionTtlMs = defaultSessionTtlMs;
  }

  close(): void {
    this.database.close();
  }

  private now(): number {
    const value = this.clock();
    assertTimestamp(value, '系统时钟');
    return value;
  }

  // ---------------------------------------------------------------------------
  // Configurable rating and invite rules
  // ---------------------------------------------------------------------------

  /** Current rules for future settlements and invite generation; history is never recomputed. */
  getRatingSettings(): RatingSettings {
    const row = this.database.connection
      .prepare('SELECT value FROM app_meta WHERE key = ?')
      .get(RATING_SETTINGS_META_KEY) as unknown as { value: string } | undefined;
    return decodeRatingSettings(row?.value);
  }

  updateRatingSettings(input: RatingSettingsInput): RatingSettings {
    const normalized = normalizeRatingSettingsInput(input);
    const settings: RatingSettings = {
      ...normalized,
      updatedAt: this.now(),
    };
    this.database.connection
      .prepare(
        `INSERT INTO app_meta (key, value) VALUES (?, ?)
         ON CONFLICT(key) DO UPDATE SET value = excluded.value`,
      )
      .run(RATING_SETTINGS_META_KEY, encodeRatingSettings(settings));
    return settings;
  }

  // ---------------------------------------------------------------------------
  // Users and authentication
  // ---------------------------------------------------------------------------

  /**
   * Registers a user and redeems the invite in one transaction. Password
   * hashing happens asynchronously before the SQLite transaction starts.
   */
  async register(input: RegisterInput): Promise<PublicUser> {
    if (!input || typeof input !== 'object') {
      throw new PersistenceError('INVALID_INPUT', '注册参数无效');
    }
    const { username, normalized } = normalizeUsername(input.username);
    const inviteCode = normalizeInviteCode(input.inviteCode);
    const passwordHash = await hashPassword(input.password);

    return this.database.transaction(() => {
      const existing = this.database.connection
        .prepare('SELECT 1 AS found FROM users WHERE username_normalized = ?')
        .get(normalized);
      if (existing) {
        throw new PersistenceError('USERNAME_TAKEN', '用户名已被占用（不区分大小写）');
      }

      const invite = this.database.connection
        .prepare('SELECT * FROM invite_codes WHERE code = ?')
        .get(inviteCode) as unknown as InviteRow | undefined;
      if (!invite) {
        throw new PersistenceError('INVITE_NOT_FOUND', '邀请码不存在');
      }
      if (invite.redeemed_by_user_id !== null || invite.redeemed_at !== null) {
        throw new PersistenceError('INVITE_ALREADY_REDEEMED', '邀请码已被使用');
      }

      const now = this.now();
      const role: UserRole = invite.kind === 'admin' ? 'admin' : 'user';
      let userId: number;
      try {
        const inserted = this.database.connection
          .prepare(
            `INSERT INTO users (username, username_normalized, password_hash, role, rating, created_at)
             VALUES (?, ?, ?, ?, 0, ?)`,
          )
          .run(username, normalized, passwordHash, role, now);
        userId = Number(inserted.lastInsertRowid);
      } catch (error) {
        if (isUniqueConstraint(error, 'users.username_normalized')) {
          throw new PersistenceError('USERNAME_TAKEN', '用户名已被占用（不区分大小写）', {
            cause: error,
          });
        }
        throw error;
      }

      const redeemed = this.database.connection
        .prepare(
          `UPDATE invite_codes
           SET redeemed_by_user_id = ?, redeemed_at = ?
           WHERE code = ? AND redeemed_by_user_id IS NULL AND redeemed_at IS NULL`,
        )
        .run(userId, now, inviteCode);
      if (Number(redeemed.changes) !== 1) {
        throw new PersistenceError('INVITE_ALREADY_REDEEMED', '邀请码已被使用');
      }

      return {
        id: userId,
        username,
        role,
        rating: 0,
        banned: false,
        createdAt: now,
      };
    });
  }

  async authenticate(input: AuthenticateInput): Promise<PublicUser> {
    if (!input || typeof input !== 'object' || typeof input.username !== 'string' || typeof input.password !== 'string') {
      throw new PersistenceError('INVALID_CREDENTIALS', '用户名或密码错误');
    }

    let normalized: string;
    try {
      normalized = normalizeUsername(input.username).normalized;
    } catch {
      throw new PersistenceError('INVALID_CREDENTIALS', '用户名或密码错误');
    }
    if (input.password.length === 0 || Buffer.byteLength(input.password, 'utf8') > MAX_PASSWORD_BYTES) {
      throw new PersistenceError('INVALID_CREDENTIALS', '用户名或密码错误');
    }

    const row = this.database.connection
      .prepare('SELECT * FROM users WHERE username_normalized = ?')
      .get(normalized) as unknown as UserRow | undefined;
    if (!row) {
      throw new PersistenceError('INVALID_CREDENTIALS', '用户名或密码错误');
    }

    const valid = await verifyPassword(input.password, row.password_hash);
    if (!valid) {
      throw new PersistenceError('INVALID_CREDENTIALS', '用户名或密码错误');
    }
    if (Number(row.banned) === 1) {
      throw new PersistenceError('ACCOUNT_BANNED', '该账号已被封禁，无法登录');
    }
    return toPublicUser(row);
  }

  getUserById(userId: number): PublicUser | undefined {
    if (!Number.isSafeInteger(userId) || userId <= 0) return undefined;
    const row = this.database.connection
      .prepare('SELECT * FROM users WHERE id = ?')
      .get(userId) as unknown as UserRow | undefined;
    return row ? toPublicUser(row) : undefined;
  }

  getUserByUsername(username: string): PublicUser | undefined {
    let normalized: string;
    try {
      normalized = normalizeUsername(username).normalized;
    } catch {
      return undefined;
    }
    const row = this.database.connection
      .prepare('SELECT * FROM users WHERE username_normalized = ?')
      .get(normalized) as unknown as UserRow | undefined;
    return row ? toPublicUser(row) : undefined;
  }

  /**
   * Permanently bans one account. Rating becomes the -1 sentinel, every
   * existing login session is revoked in the same transaction, and a
   * repeated ban is a safe no-op returning the already-banned user.
   */
  banUser(userId: number): PublicUser {
    if (!Number.isSafeInteger(userId) || userId <= 0) {
      throw new PersistenceError('USER_NOT_FOUND', '用户不存在');
    }
    return this.database.transaction(() => {
      const row = this.database.connection
        .prepare('SELECT * FROM users WHERE id = ?')
        .get(userId) as unknown as UserRow | undefined;
      if (!row) {
        throw new PersistenceError('USER_NOT_FOUND', '用户不存在');
      }
      if (Number(row.banned) === 1) return toPublicUser(row);

      const updated = this.database.connection
        .prepare('UPDATE users SET banned = 1, rating = -1 WHERE id = ? AND banned = 0')
        .run(userId);
      if (Number(updated.changes) !== 1) {
        throw new PersistenceError('USER_NOT_FOUND', '用户不存在');
      }
      this.database.connection
        .prepare('DELETE FROM sessions WHERE user_id = ?')
        .run(userId);
      return toPublicUser({ ...row, banned: 1, rating: -1 });
    });
  }

  /**
   * Operations-only manual rating override. Banned accounts keep their -1
   * sentinel; players can never be assigned a negative rating here.
   */
  setUserRating(userId: number, rating: number): PublicUser {
    if (!Number.isSafeInteger(userId) || userId <= 0) {
      throw new PersistenceError('USER_NOT_FOUND', '用户不存在');
    }
    if (typeof rating !== 'number' || !Number.isFinite(rating) || rating < 0) {
      throw new PersistenceError('INVALID_INPUT', 'rating 必须是大于等于 0 的有限数字');
    }
    const normalized = roundRating(rating);
    if (!Number.isFinite(normalized) || normalized < 0) {
      throw new PersistenceError('INVALID_INPUT', 'rating 超出可保存范围');
    }
    return this.database.transaction(() => {
      const row = this.database.connection
        .prepare('SELECT * FROM users WHERE id = ?')
        .get(userId) as unknown as UserRow | undefined;
      if (!row) {
        throw new PersistenceError('USER_NOT_FOUND', '用户不存在');
      }
      if (Number(row.banned) === 1) {
        throw new PersistenceError('ACCOUNT_BANNED', '已封禁账号的 rating 固定为 -1');
      }
      const updated = this.database.connection
        .prepare('UPDATE users SET rating = ? WHERE id = ? AND banned = 0')
        .run(normalized, userId);
      if (Number(updated.changes) !== 1) {
        throw new PersistenceError('USER_NOT_FOUND', '用户不存在');
      }
      return toPublicUser({ ...row, rating: normalized });
    });
  }

  // ---------------------------------------------------------------------------
  // Invite codes
  // ---------------------------------------------------------------------------

  private insertUniqueInvite(
    kind: InviteCodeKind,
    createdByUserId: number | null,
    now: number,
  ): InviteRow {
    const exists = this.database.connection.prepare('SELECT 1 AS found FROM invite_codes WHERE code = ?');
    const insert = this.database.connection.prepare(
      `INSERT INTO invite_codes (code, kind, created_by_user_id, created_at)
       VALUES (?, ?, ?, ?)`,
    );

    for (let attempt = 0; attempt < 1_000; attempt += 1) {
      const code =
        kind === 'normal'
          ? randomFromAlphabet(NORMAL_INVITE_CODE_LENGTH)
          : `${ADMIN_INVITE_CODE_PREFIX}${randomFromAlphabet(ADMIN_INVITE_CODE_LENGTH)}`;
      if (exists.get(code)) continue;
      insert.run(code, kind, createdByUserId, now);
      return {
        code,
        kind,
        created_by_user_id: createdByUserId,
        created_at: now,
        redeemed_by_user_id: null,
        redeemed_at: null,
      };
    }
    throw new PersistenceError('DATABASE_ERROR', '无法生成唯一邀请码，请稍后重试');
  }

  /**
   * Generates the fixed set of 10 bootstrap normal invite codes exactly once
   * per database. Subsequent calls return an empty array.
   */
  ensureBootstrapInviteCodes(): InviteCodeRecord[] {
    return this.database.transaction(() => {
      const marker = this.database.connection
        .prepare('SELECT value FROM app_meta WHERE key = ?')
        .get(BOOTSTRAP_META_KEY);
      if (marker) return [];

      const now = this.now();
      const created: InviteCodeRecord[] = [];
      for (let i = 0; i < BOOTSTRAP_INVITE_COUNT; i += 1) {
        created.push(toInviteRecord(this.insertUniqueInvite('normal', null, now)));
      }
      this.database.connection
        .prepare('INSERT INTO app_meta (key, value) VALUES (?, ?)')
        .run(BOOTSTRAP_META_KEY, 'complete');
      return created;
    });
  }

  /**
   * Creates a normal invite code. In one transaction it verifies the creator's
   * rating covers the current configured price and deducts exactly that price.
   * When `expectedPrice` is supplied (the price the user confirmed in the UI),
   * it must equal the price read in this same transaction: a concurrent admin
   * change returns INVITE_PRICE_CHANGED instead of silently charging the new
   * price.
   */
  createInviteCode(userId: number, expectedPrice?: number): InviteCodeRecord {
    return this.database.transaction(() => {
      const row = this.database.connection
        .prepare('SELECT id, rating FROM users WHERE id = ?')
        .get(userId) as unknown as Pick<UserRow, 'id' | 'rating'> | undefined;
      if (!row) {
        throw new PersistenceError('USER_NOT_FOUND', '用户不存在');
      }

      const rating = roundRating(Number(row.rating));
      const invitePrice = this.getRatingSettings().invitePrice;
      if (expectedPrice !== undefined) {
        if (
          typeof expectedPrice !== 'number' ||
          !Number.isFinite(expectedPrice) ||
          expectedPrice < 0
        ) {
          throw new PersistenceError('INVALID_INPUT', '邀请码确认价格必须是非负有限数值');
        }
        if (roundRating(expectedPrice) !== invitePrice) {
          throw new PersistenceError(
            'INVITE_PRICE_CHANGED',
            `邀请码价格已调整为 ${invitePrice} rating，请确认新价格后再生成`,
          );
        }
      }
      if (invitePrice > 0 && rating + 1e-9 < invitePrice) {
        throw new PersistenceError(
          'INSUFFICIENT_RATING',
          `评分不足 ${invitePrice.toFixed(2)}，无法创建邀请码`,
        );
      }

      const nextRating = roundRating(Math.max(0, rating - invitePrice));
      const updated = this.database.connection
        .prepare('UPDATE users SET rating = ? WHERE id = ?')
        .run(nextRating, userId);
      if (Number(updated.changes) !== 1) {
        throw new PersistenceError('USER_NOT_FOUND', '用户不存在');
      }

      const now = this.now();
      return toInviteRecord(this.insertUniqueInvite('normal', userId, now));
    });
  }

  /**
   * Operations-only entry point for generating an admin invite code. It accepts
   * no user or role parameter, so there is deliberately no domain method that
   * lets an application admin mint another admin code.
   */
  createAdminInviteCode(): InviteCodeRecord {
    return this.database.transaction(() => {
      const now = this.now();
      return toInviteRecord(this.insertUniqueInvite('admin', null, now));
    });
  }
  listInviteCodesByUser(userId: number): InviteCodeRecord[] {
    if (!Number.isSafeInteger(userId) || userId <= 0) {
      throw new PersistenceError('USER_NOT_FOUND', '用户不存在');
    }
    const rows = this.database.connection
      .prepare(
        'SELECT * FROM invite_codes WHERE created_by_user_id = ? ORDER BY created_at DESC, code ASC',
      )
      .all(userId) as unknown as InviteRow[];
    return rows.map((row) => toInviteRecord(row));
  }

  getUserStats(userId: number): { games: number; wins: number; losses: number; bestRating: number } {
    if (!Number.isSafeInteger(userId) || userId <= 0) {
      throw new PersistenceError('USER_NOT_FOUND', '用户不存在');
    }
    const row = this.database.connection
      .prepare(
        `SELECT COUNT(*) AS games,
                COALESCE(SUM(winner), 0) AS wins,
                COALESCE(MAX(rating_after), 0) AS best_rating
         FROM match_participants
         WHERE user_id = ?`,
      )
      .get(userId) as unknown as { games: number; wins: number; best_rating: number } | undefined;
    const games = Number(row?.games ?? 0);
    const wins = Number(row?.wins ?? 0);
    const user = this.getUserById(userId);
    const bestRating = roundRating(Math.max(Number(row?.best_rating ?? 0), user?.rating ?? 0));
    return { games, wins, losses: games - wins, bestRating };
  }

  // ---------------------------------------------------------------------------
  // Sessions
  // ---------------------------------------------------------------------------

  createSession(userId: number, options: CreateSessionOptions = {}): CreatedSession {
    if (!Number.isSafeInteger(userId) || userId <= 0) {
      throw new PersistenceError('USER_NOT_FOUND', '用户不存在');
    }
    const user = this.database.connection
      .prepare('SELECT banned FROM users WHERE id = ?')
      .get(userId) as unknown as { banned: number } | undefined;
    if (!user) {
      throw new PersistenceError('USER_NOT_FOUND', '用户不存在');
    }
    if (Number(user.banned) === 1) {
      throw new PersistenceError('ACCOUNT_BANNED', '该账号已被封禁，无法创建登录会话');
    }

    const ttlMs = options.ttlMs ?? this.defaultSessionTtlMs;
    if (!Number.isSafeInteger(ttlMs) || ttlMs <= 0) {
      throw new PersistenceError('INVALID_INPUT', '会话有效期必须是正整数毫秒');
    }
    const now = options.now ?? this.now();
    assertTimestamp(now, '会话创建时间');
    const expiresAt = now + ttlMs;
    if (!Number.isSafeInteger(expiresAt)) {
      throw new PersistenceError('INVALID_INPUT', '会话过期时间超出安全整数范围');
    }

    const insert = this.database.connection.prepare(
      'INSERT INTO sessions (token_hash, user_id, created_at, expires_at) VALUES (?, ?, ?, ?)',
    );
    for (let attempt = 0; attempt < 5; attempt += 1) {
      const token = randomBytes(32).toString('base64url');
      const tokenHash = sha256Hex(token);
      try {
        insert.run(tokenHash, userId, now, expiresAt);
        return { token, userId, createdAt: now, expiresAt };
      } catch (error) {
        if (isUniqueConstraint(error, 'sessions.token_hash')) continue;
        throw error;
      }
    }
    throw new PersistenceError('DATABASE_ERROR', '无法生成唯一会话令牌');
  }

  verifySession(token: string, now = this.now()): VerifiedSession | null {
    assertTimestamp(now, '会话校验时间');
    if (
      typeof token !== 'string' ||
      token.length === 0 ||
      token.length > SESSION_TOKEN_MAX_LENGTH
    ) {
      return null;
    }
    const tokenHash = sha256Hex(token);
    const row = this.database.connection
      .prepare(
        `SELECT
           s.created_at AS session_created_at,
           s.expires_at AS session_expires_at,
           u.id,
           u.username,
           u.username_normalized,
           u.password_hash,
           u.role,
           u.rating,
           u.banned,
           u.created_at
         FROM sessions s
         JOIN users u ON u.id = s.user_id
         WHERE s.token_hash = ?`,
      )
      .get(tokenHash) as unknown as (UserRow & {
      session_created_at: number;
      session_expires_at: number;
    }) | undefined;

    if (!row || Number(row.banned) === 1) return null;
    if (Number(row.session_expires_at) <= now) {
      this.database.connection.prepare('DELETE FROM sessions WHERE token_hash = ?').run(tokenHash);
      return null;
    }

    return {
      user: toPublicUser(row),
      createdAt: Number(row.session_created_at),
      expiresAt: Number(row.session_expires_at),
    };
  }

  revokeSession(token: string): boolean {
    if (typeof token !== 'string' || token.length === 0 || token.length > SESSION_TOKEN_MAX_LENGTH) {
      return false;
    }
    const deleted = this.database.connection
      .prepare('DELETE FROM sessions WHERE token_hash = ?')
      .run(sha256Hex(token));
    return Number(deleted.changes) > 0;
  }

  purgeExpiredSessions(now = this.now()): number {
    assertTimestamp(now, '会话清理时间');
    const deleted = this.database.connection
      .prepare('DELETE FROM sessions WHERE expires_at <= ?')
      .run(now);
    return Number(deleted.changes);
  }

  // ---------------------------------------------------------------------------
  // Match settlement and history
  // ---------------------------------------------------------------------------

  /**
   * Settles a match atomically. A repeated match id never applies ratings a
   * second time and reports MATCH_ALREADY_SETTLED.
   */
  settleMatch(input: SettleMatchInput): SettledMatch {
    if (!input || typeof input !== 'object') {
      throw new PersistenceError('INVALID_MATCH_INPUT', '对局结算参数无效');
    }
    const matchId = normalizeMatchId(input.matchId);

    return this.database.transaction(() => {
      const existing = this.database.connection
        .prepare('SELECT 1 AS found FROM matches WHERE id = ?')
        .get(matchId);
      if (existing) {
        throw new PersistenceError('MATCH_ALREADY_SETTLED', `对局 ${matchId} 已结算`);
      }

      assertNonNegativeInteger(input.durationMs, 'durationMs');
      if (typeof input.rated !== 'boolean') {
        throw new PersistenceError('INVALID_MATCH_INPUT', 'rated 必须是布尔值');
      }
      if (!Array.isArray(input.participants) || input.participants.length < 2) {
        throw new PersistenceError('INVALID_MATCH_INPUT', '对局至少需要 2 名参与者');
      }

      const playedAt = input.playedAt ?? this.now();
      assertTimestamp(playedAt, 'playedAt', 'INVALID_MATCH_INPUT');

      let mapSnapshotText: string | undefined;
      try {
        mapSnapshotText = JSON.stringify(input.mapSnapshot);
      } catch (error) {
        throw new PersistenceError('INVALID_MATCH_INPUT', '地图快照必须可序列化为 JSON', {
          cause: error,
        });
      }
      if (mapSnapshotText === undefined) {
        throw new PersistenceError('INVALID_MATCH_INPUT', '地图快照必须可序列化为 JSON');
      }

      const seenUserIds = new Set<number>();
      for (const participant of input.participants) {
        if (
          !participant ||
          typeof participant !== 'object' ||
          !Number.isSafeInteger(participant.userId) ||
          participant.userId <= 0
        ) {
          throw new PersistenceError('INVALID_MATCH_INPUT', '参与者 userId 无效');
        }
        if (seenUserIds.has(participant.userId)) {
          throw new PersistenceError('DUPLICATE_PARTICIPANT', `参与者重复：${participant.userId}`);
        }
        seenUserIds.add(participant.userId);
      }

      let ranked: RankedPlayer<number>[];
      try {
        ranked = rankPlayers(input.participants);
      } catch (error) {
        if (error instanceof PersistenceError && error.code === 'INVALID_RANKING_INPUT') {
          throw new PersistenceError('INVALID_MATCH_INPUT', error.message, { cause: error });
        }
        throw error;
      }

      const userRows = new Map<number, UserRow>();
      const selectUser = this.database.connection.prepare('SELECT * FROM users WHERE id = ?');
      for (const participant of ranked) {
        const row = selectUser.get(participant.userId) as unknown as UserRow | undefined;
        if (!row) {
          throw new PersistenceError('USER_NOT_FOUND', `参与者用户不存在：${participant.userId}`);
        }
        userRows.set(participant.userId, row);
      }

      const ratingChanges = new Map<number, EloPlayerResult<number>>();
      if (input.rated) {
        const ratingSettings = this.getRatingSettings();
        const elo = calculateElo(
          ranked.map((participant) => ({
            userId: participant.userId,
            // A banned participant's stored -1 is a sentinel, not a rating.
            // Keep them in the field for fair rank order, but use 0 for the
            // opponents' Elo maths and never write their result back.
            rating: Number(userRows.get(participant.userId)!.banned) === 1
              ? 0
              : Number(userRows.get(participant.userId)!.rating),
            rank: participant.rank,
          })),
          {
            eloWeight: ratingSettings.eloWeight,
            firstPlaceBonus: ratingSettings.firstPlaceBonus,
          },
        );
        for (const result of elo) {
          const banned = Number(userRows.get(result.userId)!.banned) === 1;
          ratingChanges.set(
            result.userId,
            banned ? { ...result, before: -1, delta: 0, after: -1 } : result,
          );
        }
      } else {
        for (const participant of ranked) {
          const row = userRows.get(participant.userId)!;
          const before = Number(row.banned) === 1
            ? -1
            : roundRating(Number(row.rating));
          ratingChanges.set(participant.userId, {
            userId: participant.userId,
            rank: participant.rank,
            before,
            delta: 0,
            after: before,
          });
        }
      }

      const createdAt = this.now();
      const roomId = normalizeRoomId(input.roomId);
      this.database.connection
        .prepare(
          `INSERT INTO matches (id, room_id, played_at, duration_ms, map_snapshot, rated, created_at)
           VALUES (?, ?, ?, ?, ?, ?, ?)`,
        )
        .run(
          matchId,
          roomId,
          playedAt,
          input.durationMs,
          mapSnapshotText,
          input.rated ? 1 : 0,
          createdAt,
        );

      const insertParticipant = this.database.connection.prepare(
        `INSERT INTO match_participants (
           match_id, user_id, username_snapshot, rank, kills, death_tick, winner,
           rating_before, rating_after, rating_delta
         ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      );
      const updateRating = this.database.connection.prepare('UPDATE users SET rating = ? WHERE id = ?');

      const settledParticipants: SettledParticipant[] = ranked.map((participant) => {
        const user = userRows.get(participant.userId)!;
        const rating = ratingChanges.get(participant.userId)!;
        if (input.rated && Number(user.banned) !== 1) {
          const updated = updateRating.run(rating.after, participant.userId);
          if (Number(updated.changes) !== 1) {
            throw new PersistenceError('USER_NOT_FOUND', `参与者用户不存在：${participant.userId}`);
          }
        }
        insertParticipant.run(
          matchId,
          participant.userId,
          user.username,
          participant.rank,
          participant.kills,
          participant.deathTick,
          participant.winner ? 1 : 0,
          rating.before,
          rating.after,
          rating.delta,
        );
        return {
          userId: participant.userId,
          usernameSnapshot: user.username,
          banned: Number(user.banned) === 1,
          rank: participant.rank,
          kills: participant.kills,
          deathTick: participant.deathTick,
          winner: participant.winner,
          ratingBefore: rating.before,
          ratingAfter: rating.after,
          ratingDelta: rating.delta,
        };
      });

      return {
        matchId,
        roomId,
        playedAt,
        durationMs: input.durationMs,
        mapSnapshot: parseMapSnapshot(mapSnapshotText),
        rated: input.rated,
        participants: settledParticipants,
      };
    });
  }

  getMatch(matchId: string): SettledMatch | undefined {
    const normalized = normalizeMatchId(matchId);
    const match = this.database.connection
      .prepare('SELECT * FROM matches WHERE id = ?')
      .get(normalized) as unknown as MatchRow | undefined;
    if (!match) return undefined;

    const rows = this.database.connection
      .prepare(
        `SELECT mp.*, u.banned AS user_banned
         FROM match_participants mp
         LEFT JOIN users u ON u.id = mp.user_id
         WHERE mp.match_id = ?
         ORDER BY mp.rank ASC, mp.user_id ASC`,
      )
      .all(normalized) as unknown as MatchParticipantRow[];

    return {
      matchId: String(match.id),
      roomId: match.room_id === null ? null : String(match.room_id),
      playedAt: Number(match.played_at),
      durationMs: Number(match.duration_ms),
      mapSnapshot: parseMapSnapshot(String(match.map_snapshot)),
      rated: Boolean(match.rated),
      participants: rows.map((row) => ({
        userId: Number(row.user_id),
        usernameSnapshot: String(row.username_snapshot),
        banned: Number((row as unknown as { user_banned: number }).user_banned) === 1,
        rank: Number(row.rank),
        kills: Number(row.kills),
        deathTick: Number(row.death_tick),
        winner: Boolean(row.winner),
        ratingBefore: roundRating(Number(row.rating_before)),
        ratingAfter: roundRating(Number(row.rating_after)),
        ratingDelta: roundRating(Number(row.rating_delta)),
      })),
    };
  }

  /** Most recently settled matches, newest first, for the lobby's finished-room shelf. */
  listRecentMatches(limit = 10): SettledMatch[] {
    if (!Number.isSafeInteger(limit) || limit < 1 || limit > 50) {
      throw new PersistenceError('INVALID_PAGINATION', 'limit 必须是 1 到 50 之间的整数');
    }
    const rows = this.database.connection
      .prepare('SELECT id FROM matches ORDER BY played_at DESC, id DESC LIMIT ?')
      .all(limit) as unknown as Array<{ id: string }>;
    return rows
      .map((row) => this.getMatch(String(row.id)))
      .filter((match): match is SettledMatch => match !== undefined);
  }

  /**
   * Resolves an exclusive keyset cursor to its ordering key. Matches are
   * ordered by (played_at DESC, id DESC), so paging before a known match id is
   * stable even when newer matches are inserted between requests.
   */
  private resolveMatchCursor(before: unknown): { id: string; playedAt: number } | null {
    if (before === undefined || before === null) return null;
    if (typeof before !== 'string') {
      throw new PersistenceError('INVALID_PAGINATION', 'before 游标必须是字符串');
    }
    const id = before.trim();
    if (id.length < 1 || id.length > MATCH_ID_MAX_LENGTH || CONTROL_CHARACTERS.test(id)) {
      throw new PersistenceError('INVALID_PAGINATION', 'before 游标无效');
    }
    const row = this.database.connection
      .prepare('SELECT id, played_at FROM matches WHERE id = ?')
      .get(id) as unknown as { id: string; played_at: number } | undefined;
    if (!row) {
      throw new PersistenceError('INVALID_PAGINATION', 'before 游标对应的对局不存在');
    }
    return { id: String(row.id), playedAt: Number(row.played_at) };
  }

  /** Newest-first page of settled matches; the lobby pages beyond the pushed window. */
  listRecentMatchesPage(query: RecentMatchQuery = {}): RecentMatchPage {
    const limit = query.limit ?? 10;
    const offset = query.offset ?? 0;
    if (!Number.isSafeInteger(limit) || limit < 1 || limit > 50) {
      throw new PersistenceError('INVALID_PAGINATION', 'limit 必须是 1 到 50 之间的整数');
    }
    if (!Number.isSafeInteger(offset) || offset < 0) {
      throw new PersistenceError('INVALID_PAGINATION', 'offset 必须是非负整数');
    }
    const cursor = this.resolveMatchCursor(query.before);
    if (cursor && offset > 0) {
      throw new PersistenceError('INVALID_PAGINATION', 'before 游标不能与 offset 同时使用');
    }
    const totalRow = this.database.connection.prepare('SELECT COUNT(*) AS total FROM matches').get();
    const total = Number(totalRow?.total ?? 0);
    // Fetch one extra row to learn whether any older record exists. This stays
    // correct when new matches are inserted between pages (total grows).
    const rows = (cursor
      ? this.database.connection
          .prepare(
            `SELECT id FROM matches
             WHERE (played_at < ? OR (played_at = ? AND id < ?))
             ORDER BY played_at DESC, id DESC LIMIT ?`,
          )
          .all(cursor.playedAt, cursor.playedAt, cursor.id, limit + 1)
      : this.database.connection
          .prepare('SELECT id FROM matches ORDER BY played_at DESC, id DESC LIMIT ? OFFSET ?')
          .all(limit + 1, offset)) as unknown as Array<{ id: string }>;
    const hasMore = rows.length > limit;
    const pageRows = rows.slice(0, limit);
    const items: SettledMatch[] = [];
    for (const row of pageRows) {
      const match = this.getMatch(String(row.id));
      if (!match) {
        throw new PersistenceError('DATABASE_ERROR', `对局记录不存在：${String(row.id)}`);
      }
      items.push(match);
    }
    return {
      items,
      total,
      limit,
      offset: cursor ? 0 : offset,
      hasMore,
      nextBefore: hasMore && pageRows.length > 0 ? String(pageRows[pageRows.length - 1]!.id) : null,
    };
  }

  /**
   * Rated settlements for one user, oldest first. Unrated matches never change
   * rating, so they are excluded; the newest RATING_HISTORY_LIMIT points win.
   */
  listUserRatingHistory(userId: number, limit = RATING_HISTORY_LIMIT): UserRatingHistory {
    if (!Number.isSafeInteger(limit) || limit < 1 || limit > 5_000) {
      throw new PersistenceError('INVALID_PAGINATION', 'limit 必须是 1 到 5000 之间的整数');
    }
    if (this.getUserById(userId) === undefined) {
      throw new PersistenceError('USER_NOT_FOUND', '用户不存在');
    }
    const totalRow = this.database.connection
      .prepare(
        'SELECT COUNT(*) AS total FROM match_participants p JOIN matches m ON m.id = p.match_id WHERE p.user_id = ? AND m.rated = 1',
      )
      .get(userId);
    const total = Number(totalRow?.total ?? 0);
    const rows = this.database.connection
      .prepare(
        'SELECT p.match_id, m.played_at, p.rating_after, p.rating_delta, p.rank FROM match_participants p JOIN matches m ON m.id = p.match_id WHERE p.user_id = ? AND m.rated = 1 ORDER BY m.played_at DESC, m.id DESC LIMIT ?',
      )
      .all(userId, limit) as unknown as Array<{
      match_id: string;
      played_at: number;
      rating_after: number;
      rating_delta: number;
      rank: number;
    }>;
    const items = rows
      .slice()
      .reverse()
      .map((row) => ({
        matchId: String(row.match_id),
        endedAt: Number(row.played_at),
        ratingAfter: roundRating(Number(row.rating_after)),
        ratingDelta: roundRating(Number(row.rating_delta)),
        rank: Number(row.rank),
      }));
    return { items, total };
  }

  listUserMatches(userId: number, query: UserMatchHistoryQuery = {}): UserMatchHistoryPage {
    const limit = query.limit ?? 20;
    const offset = query.offset ?? 0;
    if (!Number.isSafeInteger(limit) || limit < 1 || limit > 100) {
      throw new PersistenceError('INVALID_PAGINATION', 'limit 必须是 1 到 100 之间的整数');
    }
    if (!Number.isSafeInteger(offset) || offset < 0) {
      throw new PersistenceError('INVALID_PAGINATION', 'offset 必须是非负整数');
    }
    const cursor = this.resolveMatchCursor(query.before);
    if (cursor && offset > 0) {
      throw new PersistenceError('INVALID_PAGINATION', 'before 游标不能与 offset 同时使用');
    }
    if (this.getUserById(userId) === undefined) {
      throw new PersistenceError('USER_NOT_FOUND', '用户不存在');
    }

    const totalRow = this.database.connection
      .prepare('SELECT COUNT(*) AS total FROM match_participants WHERE user_id = ?')
      .get(userId);
    const total = Number(totalRow?.total ?? 0);
    const baseSelect = `SELECT
           p.match_id,
           p.user_id,
           p.username_snapshot,
           p.rank,
           p.kills,
           p.death_tick,
           p.winner,
           p.rating_before,
           p.rating_after,
           p.rating_delta,
           m.room_id,
           m.played_at,
           m.duration_ms,
           m.map_snapshot,
           m.rated,
           (SELECT COUNT(*) FROM match_participants x WHERE x.match_id = m.id) AS participant_count
         FROM match_participants p
         JOIN matches m ON m.id = p.match_id
         WHERE p.user_id = ?`;
    const cursorClause = ' AND (m.played_at < ? OR (m.played_at = ? AND m.id < ?))';
    const rows = (cursor
      ? this.database.connection
          .prepare(`${baseSelect}${cursorClause} ORDER BY m.played_at DESC, m.id DESC LIMIT ?`)
          .all(userId, cursor.playedAt, cursor.playedAt, cursor.id, limit + 1)
      : this.database.connection
          .prepare(`${baseSelect} ORDER BY m.played_at DESC, m.id DESC LIMIT ? OFFSET ?`)
          .all(userId, limit + 1, offset)) as unknown as HistoryRow[];
    const hasMore = rows.length > limit;
    const pageRows = rows.slice(0, limit);

    const items: UserMatchHistoryItem[] = pageRows.map((row) => ({
      matchId: String(row.match_id),
      roomId: row.room_id === null ? null : String(row.room_id),
      playedAt: Number(row.played_at),
      durationMs: Number(row.duration_ms),
      mapSnapshot: parseMapSnapshot(String(row.map_snapshot)),
      rated: Boolean(row.rated),
      usernameSnapshot: String(row.username_snapshot),
      rank: Number(row.rank),
      kills: Number(row.kills),
      deathTick: Number(row.death_tick),
      winner: Boolean(row.winner),
      ratingBefore: roundRating(Number(row.rating_before)),
      ratingAfter: roundRating(Number(row.rating_after)),
      ratingDelta: roundRating(Number(row.rating_delta)),
      participantCount: Number(row.participant_count),
    }));

    return {
      items,
      total,
      limit,
      offset: cursor ? 0 : offset,
      hasMore,
      nextBefore: hasMore && items.length > 0 ? items[items.length - 1]!.matchId : null,
    };
  }

  /** Global public rating leaderboard, including users with zero settled games. */
  listRatingLeaderboard(): RatingLeaderboardEntry[] {
    const rows = this.database.connection
      .prepare(
        `SELECT
           u.id AS user_id,
           u.username AS username,
           u.rating AS rating,
           u.banned AS banned,
           COUNT(mp.match_id) AS games,
           COALESCE(SUM(mp.winner), 0) AS wins
         FROM users u
         LEFT JOIN match_participants mp ON mp.user_id = u.id
        GROUP BY u.id, u.username, u.rating, u.banned
         ORDER BY u.rating DESC, wins DESC, games ASC, u.id ASC`,
      )
      .all() as unknown as RatingLeaderboardRow[];

    const entries = rows
      .map((row) => ({
        rank: 0,
        userId: Number(row.user_id),
        username: String(row.username),
        rating: roundRating(
          Math.round((roundRating(Number(row.rating)) + Number.EPSILON) * 100) / 100,
        ),
        banned: Boolean(row.banned),
        games: Number(row.games),
        wins: Number(row.wins),
      }))
      .sort(
        (a, b) =>
          b.rating - a.rating ||
          b.wins - a.wins ||
          a.games - b.games ||
          a.userId - b.userId,
      );
    return entries.map((entry, index) => ({ ...entry, rank: index + 1 }));
  }
}
