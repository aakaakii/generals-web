import fs from 'node:fs';
import Fastify, { type FastifyInstance, type FastifyReply, type FastifyRequest } from 'fastify';
import fastifyStatic from '@fastify/static';
import type {
  InviteCodeSummary,
  MatchHistoryItem,
  PublicUser as ProtocolPublicUser,
  PublicUserProfile,
  RatingLeaderboardEntry,
  RatingSettingsInput,
  UserProfile,
} from '@generals/protocol';
import { PROTOCOL_VERSION } from '@generals/protocol';
import {
  expireSessionCookie,
  requestSessionToken,
  sessionUserFromToken,
  isSecureRequest,
  setSessionCookie,
  toProtocolUser,
  toSessionUser,
} from './auth.js';
import { listRecentMatchHistoryPage, toMatchHistoryItem } from './matchHistory.js';
import { MapStore, MapStoreError } from './mapStore.js';
import {
  MAX_INVITE_PRICE,
  Persistence,
  PersistenceError,
  rankPlayers,
  type InviteCodeRecord,
  type UserMatchHistoryItem,
  type VerifiedSession,
} from './persistence/index.js';
import { RoomManager } from './roomManager.js';
import { type MatchSettlementResult, type RoomSettlementCallback } from './room.js';
import { GameWsServer } from './wsServer.js';
import { DEFAULT_READY_COUNTDOWN_MS, type ServerConfig } from './config.js';
import type { SessionUser } from './session.js';

export interface CreateAppOptions {
  config: ServerConfig;
  webDistDir?: string | null;
}

export interface AppBundle {
  app: FastifyInstance;
  manager: RoomManager;
  wsServer: GameWsServer;
  persistence: Persistence;
  close: () => Promise<void>;
}

const AUTH_RATE_WINDOW_MS = 60_000;
const AUTH_RATE_MAX = 20;
/** Matches per page for the lobby shelf, profiles, and the paging routes. */
const PROFILE_MATCH_PAGE_SIZE = 10;

function parseUserId(raw: string): number | null {
  if (!/^\d+$/.test(raw)) return null;
  const userId = Number(raw);
  return Number.isSafeInteger(userId) && userId > 0 ? userId : null;
}

/** Coerce query strings to numbers; the persistence layer rejects bad values. */
function parsePageQuery(
  query: Record<string, string | undefined> | undefined,
  defaultLimit: number,
): { limit: number; offset: number; before: string | null } {
  const rawLimit = query?.limit;
  const rawOffset = query?.offset;
  const rawBefore = query?.before;
  const parse = (raw: string | undefined, fallback: number): number => {
    if (raw === undefined || raw === '') return fallback;
    if (!/^\d+$/.test(raw)) return Number.NaN;
    return Number(raw);
  };
  return {
    limit: parse(rawLimit, defaultLimit),
    offset: parse(rawOffset, 0),
    before: rawBefore === undefined || rawBefore === '' ? null : rawBefore,
  };
}

function persistenceStatus(error: PersistenceError): number {
  switch (error.code) {
    case 'INVALID_CREDENTIALS':
      return 401;
    case 'ACCOUNT_BANNED':
      return 403;
    case 'USER_NOT_FOUND':
      return 404;
    case 'USERNAME_TAKEN':
    case 'INVITE_ALREADY_REDEEMED':
    case 'INVITE_PRICE_CHANGED':
    case 'MATCH_ALREADY_SETTLED':
      return 409;
    case 'INSUFFICIENT_RATING':
      return 403;
    case 'DATABASE_ERROR':
    case 'INVALID_DATABASE_PATH':
      return 500;
    default:
      return 400;
  }
}

function inviteSummary(record: InviteCodeRecord): InviteCodeSummary {
  return {
    code: record.code,
    kind: record.kind === 'admin' ? 'admin' : 'user',
    consumed: record.redeemedAt !== null,
    createdAt: record.createdAt,
    consumedAt: record.redeemedAt,
  };
}

function historyItem(
  persistence: Persistence,
  item: UserMatchHistoryItem,
): MatchHistoryItem {
  const match = persistence.getMatch(item.matchId);
  if (!match) {
    throw new PersistenceError('DATABASE_ERROR', `对局记录不存在：${item.matchId}`);
  }
  return toMatchHistoryItem(match);
}

export function createApp(options: CreateAppOptions): AppBundle {
  const app = Fastify({ logger: false, trustProxy: true, bodyLimit: 64 * 1024 });
  const persistence = new Persistence(options.config.databaseFile ?? ':memory:');
  const mapStore = new MapStore(options.config.mapStoreFile);
  const authBuckets = new Map<string, { startedAt: number; count: number }>();

  const settleMatch: RoomSettlementCallback = (input): MatchSettlementResult => {
    const playerByUserId = new Map(input.players.map((player) => [player.userId, player]));
    // A game without a winner (for example everyone disconnected) is not a
    // rated result and should not create a misleading loss record.
    if (input.winnerPlayerId === null) {
      const ranked = rankPlayers(
        input.players.map((player) => ({
          userId: player.userId,
          kills: player.kills,
          deathTick: player.deathTick ?? 0,
          winner: false,
        })),
      );
      return {
        matchId: null,
        ranking: ranked.map((rankedPlayer) => {
          const player = playerByUserId.get(rankedPlayer.userId)!;
          return {
            playerId: player.playerId,
            userId: player.userId,
            username: player.username,
            ratingBefore: player.rating,
            ratingAfter: player.rating,
            ratingDelta: 0,
            rank: rankedPlayer.rank,
            kills: player.kills,
            deathTick: player.deathTick,
          };
        }),
      };
    }

    const settled = persistence.settleMatch({
      matchId: input.matchId,
      roomId: input.roomId,
      durationMs: Math.max(0, Math.round(input.endedAt - input.startedAt)),
      mapSnapshot: { mapId: input.mapId, mapName: input.mapName },
      rated: input.rated,
      participants: input.players.map((player) => ({
        userId: player.userId,
        kills: player.kills,
        deathTick: player.deathTick ?? 0,
        winner: player.playerId === input.winnerPlayerId,
      })),
      playedAt: input.endedAt,
    });

    return {
      matchId: settled.matchId,
      ranking: settled.participants.map((participant) => {
        const player = playerByUserId.get(participant.userId)!;
        return {
          playerId: player.playerId,
          userId: participant.userId,
          username: participant.usernameSnapshot,
          ratingBefore: participant.ratingBefore,
          ratingAfter: participant.ratingAfter,
          ratingDelta: participant.ratingDelta,
          rank: participant.rank,
          kills: participant.kills,
          deathTick: participant.winner ? null : participant.deathTick,
        };
      }),
    };
  };

  const manager = new RoomManager(
    options.config.game,
    options.config.disconnectGraceMs,
    mapStore,
    settleMatch,
    options.config.readyCountdownMs ?? DEFAULT_READY_COUNTDOWN_MS,
  );
  const wsServer = new GameWsServer(app.server, manager, persistence);

  const bootstrapInvites = persistence.ensureBootstrapInviteCodes();
  if (bootstrapInvites.length > 0 && process.env.NODE_ENV !== 'test') {
    console.log(
      `[bootstrap] 初始邀请码（只显示一次，共 ${bootstrapInvites.length} 个）：${bootstrapInvites
        .map((invite) => invite.code)
        .join(' ')}`,
    );
  }

  const checkAuthRate = (request: FastifyRequest, reply: FastifyReply, scope: string): boolean => {
    const key = `${scope}:${request.ip}`;
    const now = Date.now();
    const bucket = authBuckets.get(key);
    if (!bucket || now - bucket.startedAt >= AUTH_RATE_WINDOW_MS) {
      authBuckets.set(key, { startedAt: now, count: 1 });
      return true;
    }
    bucket.count += 1;
    if (bucket.count <= AUTH_RATE_MAX) return true;
    reply.code(429).send({ code: 'RATE_LIMITED', message: '请求过于频繁，请稍后重试' });
    return false;
  };

  const requireAuth = (request: FastifyRequest, reply: FastifyReply): SessionUser | null => {
    const token = requestSessionToken(request);
    const user = sessionUserFromToken(persistence, token);
    if (!user) {
      reply.code(401).send({ code: 'UNAUTHENTICATED', message: '请先登录' });
      return null;
    }
    return user;
  };

  const sendPersistenceError = (reply: FastifyReply, error: PersistenceError): FastifyReply => {
    return reply.code(persistenceStatus(error)).send({
      code: error.code,
      message: error.message,
    });
  };

  /** First page of a profile's match history; older pages come from the HTTP route. */
  const buildPublicProfile = (userId: number): PublicUserProfile => {
    const stored = persistence.getUserById(userId);
    if (!stored) throw new PersistenceError('USER_NOT_FOUND', '用户不存在');
    const page = persistence.listUserMatches(userId, {
      limit: PROFILE_MATCH_PAGE_SIZE,
      offset: 0,
    });
    const ratingHistory = persistence.listUserRatingHistory(userId);
    return {
      ...toProtocolUser(stored),
      stats: persistence.getUserStats(userId),
      matches: page.items.map((item) => historyItem(persistence, item)),
      matchesTotal: page.total,
      matchesHasMore: page.hasMore,
      ratingHistory: ratingHistory.items,
      ratingHistoryTotal: ratingHistory.total,
    };
  };

  const buildProfile = (user: SessionUser): UserProfile => {
    const base = buildPublicProfile(user.id);
    const invites = persistence.listInviteCodesByUser(user.id).map(inviteSummary);
    return {
      ...base,
      invites,
      invitePrice: persistence.getRatingSettings().invitePrice,
    };
  };

  app.get('/healthz', async () => ({
    ok: true,
    rooms: manager.listRooms().length,
    protocolVersion: PROTOCOL_VERSION,
  }));

  app.post<{ Body: Record<string, unknown> }>('/api/auth/register', async (request, reply) => {
    if (!checkAuthRate(request, reply, 'register')) return;
    const body = request.body ?? {};
    try {
      const user = await persistence.register({
        username: body.username as string,
        password: body.password as string,
        inviteCode: body.inviteCode as string,
      });
      const session = persistence.createSession(user.id);
      setSessionCookie(reply, session.token, isSecureRequest(request));
      return { user: toProtocolUser(user) };
    } catch (error) {
      if (error instanceof PersistenceError) return sendPersistenceError(reply, error);
      throw error;
    }
  });

  app.post<{ Body: Record<string, unknown> }>('/api/auth/login', async (request, reply) => {
    if (!checkAuthRate(request, reply, 'login')) return;
    const body = request.body ?? {};
    try {
      const user = await persistence.authenticate({
        username: body.username as string,
        password: body.password as string,
      });
      const session = persistence.createSession(user.id);
      setSessionCookie(reply, session.token, isSecureRequest(request));
      return { user: toProtocolUser(user) };
    } catch (error) {
      if (error instanceof PersistenceError) return sendPersistenceError(reply, error);
      throw error;
    }
  });

  app.post('/api/auth/logout', async (request, reply) => {
    const token = requestSessionToken(request);
    if (token) {
      const verified = persistence.verifySession(token);
      if (verified) wsServer.disconnectUser(verified.user.id);
      persistence.revokeSession(token);
    }
    expireSessionCookie(reply, isSecureRequest(request));
    return { ok: true };
  });

  app.get('/api/me', async (request, reply) => {
    const user = requireAuth(request, reply);
    if (!user) return;
    try {
      return buildProfile(user);
    } catch (error) {
      if (error instanceof PersistenceError) return sendPersistenceError(reply, error);
      throw error;
    }
  });

  app.get<{ Params: { id: string } }>('/api/users/:id/profile', async (request, reply) => {
    if (!requireAuth(request, reply)) return;
    const userId = parseUserId(request.params.id);
    if (userId === null) {
      return reply.code(400).send({ code: 'INVALID_USER_ID', message: '用户编号无效' });
    }
    try {
      return buildPublicProfile(userId);
    } catch (error) {
      if (error instanceof PersistenceError) return sendPersistenceError(reply, error);
      throw error;
    }
  });

  app.get<{ Querystring: Record<string, string | undefined> }>(
    '/api/matches/recent',
    async (request, reply) => {
      if (!requireAuth(request, reply)) return;
      try {
        return listRecentMatchHistoryPage(
          persistence,
          parsePageQuery(request.query, PROFILE_MATCH_PAGE_SIZE),
        );
      } catch (error) {
        if (error instanceof PersistenceError) return sendPersistenceError(reply, error);
        throw error;
      }
    },
  );

  app.get<{ Params: { id: string }; Querystring: Record<string, string | undefined> }>(
    '/api/users/:id/matches',
    async (request, reply) => {
      if (!requireAuth(request, reply)) return;
      const userId = parseUserId(request.params.id);
      if (userId === null) {
        return reply.code(400).send({ code: 'INVALID_USER_ID', message: '用户编号无效' });
      }
      try {
        const page = persistence.listUserMatches(
          userId,
          parsePageQuery(request.query, PROFILE_MATCH_PAGE_SIZE),
        );
        return {
          items: page.items.map((item) => historyItem(persistence, item)),
          total: page.total,
          limit: page.limit,
          offset: page.offset,
          hasMore: page.hasMore,
          nextBefore: page.nextBefore,
        };
      } catch (error) {
        if (error instanceof PersistenceError) return sendPersistenceError(reply, error);
        throw error;
      }
    },
  );

  app.get('/api/admin/rating-settings', async (request, reply) => {
    const admin = requireAuth(request, reply);
    if (!admin) return;
    if (admin.role !== 'admin') {
      return reply.code(403).send({ code: 'ADMIN_REQUIRED', message: '仅管理员可访问系统后台' });
    }
    return { settings: persistence.getRatingSettings() };
  });

  app.put<{ Body: Record<string, unknown> }>('/api/admin/rating-settings', async (request, reply) => {
    const admin = requireAuth(request, reply);
    if (!admin) return;
    if (admin.role !== 'admin') {
      return reply.code(403).send({ code: 'ADMIN_REQUIRED', message: '仅管理员可修改系统设置' });
    }
    try {
      const settings = persistence.updateRatingSettings(request.body as unknown as RatingSettingsInput);
      return { settings };
    } catch (error) {
      if (error instanceof PersistenceError) return sendPersistenceError(reply, error);
      throw error;
    }
  });

  app.get('/api/leaderboard/rating', async (request, reply) => {
    if (!requireAuth(request, reply)) return;
    try {
      const entries: RatingLeaderboardEntry[] = persistence.listRatingLeaderboard();
      return { entries, total: entries.length };
    } catch (error) {
      if (error instanceof PersistenceError) return sendPersistenceError(reply, error);
      throw error;
    }
  });

  app.post<{ Params: { id: string } }>('/api/admin/users/:id/ban', async (request, reply) => {
    const admin = requireAuth(request, reply);
    if (!admin) return;
    if (admin.role !== 'admin') {
      return reply.code(403).send({ code: 'ADMIN_REQUIRED', message: '仅管理员可封禁用户' });
    }
    const userId = parseUserId(request.params.id);
    if (userId === null) {
      return reply.code(400).send({ code: 'INVALID_USER_ID', message: '用户编号无效' });
    }
    if (userId === admin.id) {
      return reply.code(403).send({ code: 'CANNOT_BAN_SELF', message: '不能封禁自己的账号' });
    }
    try {
      persistence.banUser(userId);
      manager.removeUserFromRooms(userId);
      wsServer.disconnectUser(userId);
      return buildPublicProfile(userId);
    } catch (error) {
      if (error instanceof PersistenceError) return sendPersistenceError(reply, error);
      throw error;
    }
  });

  app.post<{ Body: Record<string, unknown> | undefined }>('/api/invites', async (request, reply) => {
    const user = requireAuth(request, reply);
    if (!user) return;
    const rawExpected = (request.body as Record<string, unknown> | undefined)?.expectedPrice;
    if (
      typeof rawExpected !== 'number' ||
      !Number.isFinite(rawExpected) ||
      rawExpected < 0 ||
      rawExpected > MAX_INVITE_PRICE
    ) {
      return reply.code(400).send({
        code: 'INVALID_INPUT',
        message: '生成邀请码需确认当前价格（expectedPrice）',
      });
    }
    try {
      const invite = persistence.createInviteCode(user.id, rawExpected);
      return { invite: inviteSummary(invite) };
    } catch (error) {
      if (error instanceof PersistenceError) return sendPersistenceError(reply, error);
      throw error;
    }
  });

  app.get('/api/rooms', async (request, reply) => {
    if (!requireAuth(request, reply)) return;
    return { rooms: manager.listRooms() };
  });

  app.get('/api/maps', async (request, reply) => {
    if (!requireAuth(request, reply)) return;
    return { maps: mapStore.list() };
  });

  app.get<{ Params: { id: string } }>('/api/maps/:id', async (request, reply) => {
    if (!requireAuth(request, reply)) return;
    const map = mapStore.get(request.params.id);
    if (!map) {
      return reply.code(404).send({ code: 'MAP_NOT_FOUND', message: '地图不存在或已失效' });
    }
    return map;
  });

  app.delete<{ Params: { id: string } }>('/api/maps/:id', async (request, reply) => {
    const user = requireAuth(request, reply);
    if (!user) return;
    try {
      manager.deleteMap(request.params.id, { id: user.id, role: user.role });
    } catch (error) {
      if (error instanceof MapStoreError) {
        return reply.code(error.code === 'MAP_NOT_FOUND' ? 404 : error.code === 'MAP_FORBIDDEN' ? 403 : 400).send({
          code: error.code,
          message: error.message,
        });
      }
      throw error;
    }
    wsServer.sendMapListToAll();
    return { ok: true };
  });

  const webDistDir = options.webDistDir ?? options.config.webDistDir;
  if (webDistDir && fs.existsSync(webDistDir)) {
    app.register(fastifyStatic, {
      root: webDistDir,
      prefix: '/',
      wildcard: false,
    });
    app.setNotFoundHandler((request, reply) => {
      if (request.method === 'GET' && !request.url.startsWith('/api') && !request.url.startsWith('/ws')) {
        return reply.sendFile('index.html');
      }
      return reply.code(404).send({ error: 'Not found' });
    });
  }

  return {
    app,
    manager,
    wsServer,
    persistence,
    close: async () => {
      wsServer.close();
      manager.destroyAll();
      await app.close();
      persistence.close();
    },
  };
}
