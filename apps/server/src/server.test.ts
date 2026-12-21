import fs from 'node:fs';
import type { AddressInfo } from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { WebSocket } from 'ws';
import { DEFAULT_GAME_CONFIG, TileType } from '@generals/game-core';
import {
  encodeTileGrid,
  type ClientToServerMessage,
  type MatchHistoryPage,
  type PublicUser,
  type PublicUserProfile,
  type ServerToClientMessage,
  type UserProfile,
} from '@generals/protocol';
import { generateAdminInvite, runGenerateAdminInviteCli } from './adminInvite.js';
import { createApp, type AppBundle } from './app.js';
import { Persistence } from './persistence/index.js';

type MessageOfType<T extends ServerToClientMessage['type']> = Extract<ServerToClientMessage, { type: T }>;

class TestClient {
  private readonly ws: WebSocket;
  private readonly messages: ServerToClientMessage[] = [];
  private closedCode: number | null = null;
  private readonly closeWaiters: Array<(code: number) => void> = [];
  private readonly waiters: Array<{
    type: ServerToClientMessage['type'];
    predicate: (message: ServerToClientMessage) => boolean;
    resolve: (message: ServerToClientMessage) => void;
    reject: (error: Error) => void;
    timer: NodeJS.Timeout;
  }> = [];

  constructor(url: string, cookie: string) {
    this.ws = new WebSocket(url, { headers: { Cookie: cookie } });
    this.ws.on('message', (raw) => {
      const message = JSON.parse(raw.toString()) as ServerToClientMessage;
      const waiterIndex = this.waiters.findIndex(
        (waiter) => waiter.type === message.type && waiter.predicate(message),
      );
      if (waiterIndex >= 0) {
        const [waiter] = this.waiters.splice(waiterIndex, 1);
        clearTimeout(waiter.timer);
        waiter.resolve(message);
      } else {
        this.messages.push(message);
      }
    });
    this.ws.on('close', (code) => {
      this.closedCode = code;
      for (const resolve of this.closeWaiters.splice(0)) resolve(code);
    });
  }

  async open(): Promise<void> {
    if (this.ws.readyState === WebSocket.OPEN) return;
    await new Promise<void>((resolve, reject) => {
      this.ws.once('open', () => resolve());
      this.ws.once('error', reject);
    });
  }

  send(message: ClientToServerMessage): void {
    this.ws.send(JSON.stringify(message));
  }

  waitFor<T extends ServerToClientMessage['type']>(
    type: T,
    predicate: (message: MessageOfType<T>) => boolean = () => true,
    timeoutMs = 3_000,
  ): Promise<MessageOfType<T>> {
    const existingIndex = this.messages.findIndex(
      (message) => message.type === type && predicate(message as MessageOfType<T>),
    );
    if (existingIndex >= 0) {
      const [message] = this.messages.splice(existingIndex, 1);
      return Promise.resolve(message as MessageOfType<T>);
    }
    return new Promise<MessageOfType<T>>((resolve, reject) => {
      const timer = setTimeout(() => {
        const index = this.waiters.findIndex((waiter) => waiter.timer === timer);
        if (index >= 0) this.waiters.splice(index, 1);
        reject(new Error(`Timed out waiting for ${type}`));
      }, timeoutMs);
      this.waiters.push({
        type,
        predicate: predicate as (message: ServerToClientMessage) => boolean,
        resolve: (message) => resolve(message as MessageOfType<T>),
        reject,
        timer,
      });
    });
  }

  hasBuffered(type: ServerToClientMessage['type']): boolean {
    return this.messages.some((message) => message.type === type);
  }

  clearBuffered(type?: ServerToClientMessage['type']): void {
    if (!type) {
      this.messages.length = 0;
      return;
    }
    for (let i = this.messages.length - 1; i >= 0; i -= 1) {
      if (this.messages[i]?.type === type) this.messages.splice(i, 1);
    }
  }

  waitForClose(timeoutMs = 3_000): Promise<number> {
    if (this.closedCode !== null) return Promise.resolve(this.closedCode);
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        const index = this.closeWaiters.indexOf(waiter);
        if (index >= 0) this.closeWaiters.splice(index, 1);
        reject(new Error('Timed out waiting for WebSocket close'));
      }, timeoutMs);
      const waiter = (code: number) => {
        clearTimeout(timer);
        resolve(code);
      };
      this.closeWaiters.push(waiter);
    });
  }

  close(): void {
    this.ws.close();
  }
}

interface TestEnvironment {
  bundle: AppBundle;
  url: string;
  dir: string;
}

let environment: TestEnvironment | null = null;
const activeClients: TestClient[] = [];

function pendingNormalInviteCodes(bundle: AppBundle): string[] {
  const rows = bundle.persistence.database.connection
    .prepare(
      "SELECT code FROM invite_codes WHERE kind = 'normal' AND redeemed_at IS NULL ORDER BY code ASC",
    )
    .all() as Array<{ code: string }>;
  return rows.map((row) => String(row.code));
}

async function startServer(readyCountdownMs = 0): Promise<TestEnvironment> {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'generals-web-server-test-'));
  const bundle = createApp({
    config: {
      host: '127.0.0.1',
      port: 0,
      webDistDir: null,
      disconnectGraceMs: 500,
      mapStoreFile: path.join(dir, 'maps.json'),
      databaseFile: path.join(dir, 'generals.db'),
      readyCountdownMs,
      game: {
        ...DEFAULT_GAME_CONFIG,
        width: 8,
        height: 8,
        tickMs: 60_000,
        maxPlayers: 8,
        mountainRatio: 0,
        cityRatio: 0,
      },
    },
  });
  await bundle.app.listen({ port: 0, host: '127.0.0.1' });
  const address = bundle.app.server.address() as AddressInfo;
  environment = { bundle, url: `ws://127.0.0.1:${address.port}/ws`, dir };
  return environment;
}

async function registerViaHttp(
  env: TestEnvironment,
  username: string,
  inviteCode: string,
): Promise<{ user: PublicUser; cookie: string; setCookie: string }> {
  const response = await env.bundle.app.inject({
    method: 'POST',
    url: '/api/auth/register',
    payload: { username, password: 'Secret-123', inviteCode },
  });
  expect(response.statusCode, response.body).toBe(200);
  const rawSetCookie = response.headers['set-cookie'];
  const setCookie = Array.isArray(rawSetCookie) ? rawSetCookie[0] : rawSetCookie;
  if (!setCookie) throw new Error('Registration did not set a session cookie');
  const cookie = setCookie.split(';')[0]!;
  const body = response.json() as { user: PublicUser };
  return { user: body.user, cookie, setCookie };
}

async function getProfile(env: TestEnvironment, cookie: string): Promise<UserProfile> {
  const response = await env.bundle.app.inject({
    method: 'GET',
    url: '/api/me',
    headers: { cookie },
  });
  expect(response.statusCode, response.body).toBe(200);
  return response.json() as UserProfile;
}

async function connectClient(env: TestEnvironment, cookie: string): Promise<TestClient> {
  const client = new TestClient(env.url, cookie);
  activeClients.push(client);
  await client.open();
  await client.waitFor('welcome');
  await client.waitFor('roomList');
  return client;
}

async function registerAndConnect(
  env: TestEnvironment,
  username: string,
  inviteCode: string,
): Promise<{ user: PublicUser; cookie: string; client: TestClient }> {
  const registered = await registerViaHttp(env, username, inviteCode);
  const client = await connectClient(env, registered.cookie);
  return { ...registered, client };
}

function unauthorizedUpgradeStatus(url: string, cookie?: string): Promise<number> {
  return new Promise<number>((resolve, reject) => {
    let settled = false;
    const ws = new WebSocket(url, cookie ? { headers: { Cookie: cookie } } : undefined);
    const timer = setTimeout(() => {
      if (settled) return;
      settled = true;
      ws.terminate();
      reject(new Error('Timed out waiting for WebSocket rejection'));
    }, 2_500);
    ws.once('unexpected-response', (_request, response) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      resolve(response.statusCode ?? 0);
      ws.terminate();
    });
    ws.once('open', () => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      ws.terminate();
      reject(new Error('Unauthenticated WebSocket unexpectedly opened'));
    });
    ws.once('error', (error) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      reject(error);
    });
  });
}

function validMapPayload(name: string) {
  const terrain = new Uint8Array(16).fill(TileType.Empty);
  terrain[0] = TileType.Base;
  terrain[1] = TileType.Base;
  return {
    type: 'publishMap' as const,
    name,
    width: 4,
    height: 4,
    tiles: encodeTileGrid(terrain),
  };
}

afterEach(async () => {
  for (const client of activeClients.splice(0)) client.close();
  if (environment) {
    await environment.bundle.close();
    fs.rmSync(environment.dir, { recursive: true, force: true });
    environment = null;
  }
});

describe('account bans over HTTP and WebSocket', () => {
  it('allows only an admin to ban another account and invalidates its sessions and sockets', async () => {
    const env = await startServer();
    const codes = pendingNormalInviteCodes(env.bundle);
    const target = await registerViaHttp(env, 'BanTarget', codes[0]!);
    const other = await registerViaHttp(env, 'StayActive', codes[1]!);
    env.bundle.persistence.settleMatch({
      matchId: 'before-ban',
      durationMs: 1_000,
      mapSnapshot: { name: 'Ban Map' },
      rated: true,
      playedAt: 20_000,
      participants: [
        { userId: target.user.id, kills: 1, deathTick: 0, winner: true },
        { userId: other.user.id, kills: 0, deathTick: 5, winner: false },
      ],
    });
    expect(env.bundle.persistence.getUserById(target.user.id)!.rating).toBeGreaterThan(0);

    const admin = await registerViaHttp(
      env,
      'BanAdmin',
      env.bundle.persistence.createAdminInviteCode().code,
    );
    const targetClient = await connectClient(env, target.cookie);
    await connectClient(env, admin.cookie);
    targetClient.send({ type: 'createRoom' });
    const joined = await targetClient.waitFor('joined');
    const waitingRoomId = joined.roomId;
    await targetClient.waitFor('roomState', (message) => message.room.id === waitingRoomId);
    const banUrl = `/api/admin/users/${target.user.id}/ban`;

    const anonymous = await env.bundle.app.inject({ method: 'POST', url: banUrl });
    expect(anonymous.statusCode).toBe(401);

    const ordinaryUser = await env.bundle.app.inject({
      method: 'POST',
      url: banUrl,
      headers: { cookie: other.cookie },
    });
    expect(ordinaryUser.statusCode).toBe(403);
    expect(ordinaryUser.json()).toMatchObject({ code: 'ADMIN_REQUIRED' });
    expect(env.bundle.persistence.getUserById(target.user.id)).toMatchObject({
      rating: expect.any(Number),
      banned: false,
    });

    const self = await env.bundle.app.inject({
      method: 'POST',
      url: `/api/admin/users/${admin.user.id}/ban`,
      headers: { cookie: admin.cookie },
    });
    expect(self.statusCode).toBe(403);
    expect(self.json()).toMatchObject({ code: 'CANNOT_BAN_SELF' });
    expect(env.bundle.persistence.getUserById(admin.user.id)).toMatchObject({
      role: 'admin',
      banned: false,
    });

    const missing = await env.bundle.app.inject({
      method: 'POST',
      url: '/api/admin/users/999999/ban',
      headers: { cookie: admin.cookie },
    });
    expect(missing.statusCode).toBe(404);
    expect(missing.json()).toMatchObject({ code: 'USER_NOT_FOUND' });

    const malformed = await env.bundle.app.inject({
      method: 'POST',
      url: '/api/admin/users/not-a-number/ban',
      headers: { cookie: admin.cookie },
    });
    expect(malformed.statusCode).toBe(400);
    expect(malformed.json()).toMatchObject({ code: 'INVALID_USER_ID' });

    const banned = await env.bundle.app.inject({
      method: 'POST',
      url: banUrl,
      headers: { cookie: admin.cookie },
    });
    expect(banned.statusCode, banned.body).toBe(200);
    const profile = banned.json() as PublicUserProfile;
    expect(profile).toMatchObject({
      id: target.user.id,
      username: 'BanTarget',
      role: 'user',
      rating: -1,
      banned: true,
    });
    expect(
      profile.matches[0]!.participants.find((participant) => participant.userId === target.user.id),
    ).toMatchObject({ banned: true, ratingAfter: 1 });
    expect(
      profile.matches[0]!.participants.find((participant) => participant.userId === target.user.id)?.ratingBefore,
    ).toBe(0);
    await expect(targetClient.waitForClose()).resolves.toBe(4001);

    const roomsAfterBan = await env.bundle.app.inject({
      method: 'GET',
      url: '/api/rooms',
      headers: { cookie: admin.cookie },
    });
    expect(roomsAfterBan.statusCode, roomsAfterBan.body).toBe(200);
    expect(
      (roomsAfterBan.json() as { rooms: Array<{ id: string }> }).rooms.some(
        (room) => room.id === waitingRoomId,
      ),
    ).toBe(false);

    const oldSession = await env.bundle.app.inject({
      method: 'GET',
      url: '/api/me',
      headers: { cookie: target.cookie },
    });
    expect(oldSession.statusCode).toBe(401);
    const otherStillActive = await env.bundle.app.inject({
      method: 'GET',
      url: '/api/me',
      headers: { cookie: other.cookie },
    });
    expect(otherStillActive.statusCode).toBe(200);

    const relogin = await env.bundle.app.inject({
      method: 'POST',
      url: '/api/auth/login',
      payload: { username: 'BanTarget', password: 'Secret-123' },
    });
    expect(relogin.statusCode).toBe(403);
    expect(relogin.json()).toMatchObject({ code: 'ACCOUNT_BANNED' });
    await expect(unauthorizedUpgradeStatus(env.url, target.cookie)).resolves.toBe(401);

    const leaderboard = await env.bundle.app.inject({
      method: 'GET',
      url: '/api/leaderboard/rating',
      headers: { cookie: admin.cookie },
    });
    const leaderboardBody = leaderboard.json() as {
      entries: Array<{ userId: number; rating: number; banned?: boolean }>;
    };
    expect(leaderboardBody.entries.at(-1)).toMatchObject({
      userId: target.user.id,
      rating: -1,
      banned: true,
    });

    const refreshed = await env.bundle.app.inject({
      method: 'GET',
      url: `/api/users/${target.user.id}/profile`,
      headers: { cookie: admin.cookie },
    });
    expect(refreshed.statusCode, refreshed.body).toBe(200);
    expect(refreshed.json()).toMatchObject({ rating: -1, banned: true });

    // Repeating the admin action is idempotent.
    const repeated = await env.bundle.app.inject({
      method: 'POST',
      url: banUrl,
      headers: { cookie: admin.cookie },
    });
    expect(repeated.statusCode).toBe(200);
    expect(repeated.json()).toMatchObject({ rating: -1, banned: true });
  });
});

describe('v4 authentication, invites, and profiles', () => {
  it('requires login, redeems one-time invites atomically, and persists session cookies', async () => {
    const env = await startServer();
    const codes = pendingNormalInviteCodes(env.bundle);
    expect(codes).toHaveLength(10);

    const anonymous = await env.bundle.app.inject({ method: 'GET', url: '/api/me' });
    expect(anonymous.statusCode).toBe(401);
    expect(anonymous.json()).toMatchObject({ code: 'UNAUTHENTICATED' });

    const malformedInvite = await env.bundle.app.inject({
      method: 'POST',
      url: '/api/auth/register',
      payload: { username: 'Nobody', password: 'Secret-123', inviteCode: '!' },
    });
    expect(malformedInvite.statusCode).toBe(400);
    expect(malformedInvite.json()).toMatchObject({ code: 'INVALID_INVITE_CODE' });

    const alice = await registerViaHttp(env, 'Alice', codes[0]!);
    expect(alice.user).toMatchObject({ username: 'Alice', role: 'user', rating: 0 });
    expect(alice.setCookie).toContain('generals_session=');
    expect(alice.setCookie).toContain('HttpOnly');
    expect(alice.setCookie).toContain('SameSite=Lax');
    expect(alice.setCookie).toContain('Path=/');
    expect(alice.setCookie).toContain('Max-Age=');

    const reused = await env.bundle.app.inject({
      method: 'POST',
      url: '/api/auth/register',
      payload: { username: 'Other', password: 'Secret-123', inviteCode: codes[0]! },
    });
    expect(reused.statusCode).toBe(409);
    expect(reused.json()).toMatchObject({ code: 'INVITE_ALREADY_REDEEMED' });

    const duplicate = await env.bundle.app.inject({
      method: 'POST',
      url: '/api/auth/register',
      payload: { username: 'alice', password: 'Secret-123', inviteCode: codes[1]! },
    });
    expect(duplicate.statusCode).toBe(409);
    expect(duplicate.json()).toMatchObject({ code: 'USERNAME_TAKEN' });
    expect(pendingNormalInviteCodes(env.bundle)).toContain(codes[1]!);

    const profile = await getProfile(env, alice.cookie);
    expect(profile).toMatchObject({
      id: alice.user.id,
      username: 'Alice',
      role: 'user',
      rating: 0,
      stats: { games: 0, wins: 0, losses: 0, bestRating: 0 },
      matches: [],
      invites: [],
    });

    const wrongPassword = await env.bundle.app.inject({
      method: 'POST',
      url: '/api/auth/login',
      payload: { username: 'Alice', password: 'wrong-password' },
    });
    expect(wrongPassword.statusCode).toBe(401);
    expect(wrongPassword.json()).toMatchObject({ code: 'INVALID_CREDENTIALS' });

    const login = await env.bundle.app.inject({
      method: 'POST',
      url: '/api/auth/login',
      payload: { username: 'ALICE', password: 'Secret-123' },
    });
    expect(login.statusCode, login.body).toBe(200);
    const loginSetCookie = login.headers['set-cookie'];
    const loginHeader = Array.isArray(loginSetCookie) ? loginSetCookie[0] : loginSetCookie;
    if (!loginHeader) throw new Error('Login did not set a cookie');
    const loginCookie = loginHeader.split(';')[0]!;
    expect(await getProfile(env, loginCookie)).toMatchObject({ username: 'Alice' });

    const logout = await env.bundle.app.inject({
      method: 'POST',
      url: '/api/auth/logout',
      headers: { cookie: loginCookie },
    });
    expect(logout.statusCode).toBe(200);
    const cleared = logout.headers['set-cookie'];
    const clearedHeader = Array.isArray(cleared) ? cleared[0] : cleared;
    expect(clearedHeader).toContain('Max-Age=0');
    const afterLogout = await env.bundle.app.inject({
      method: 'GET',
      url: '/api/me',
      headers: { cookie: loginCookie },
    });
    expect(afterLogout.statusCode).toBe(401);

    const noRenameRoute = await env.bundle.app.inject({
      method: 'PATCH',
      url: '/api/me',
      headers: { cookie: alice.cookie },
      payload: { username: 'Alice2' },
    });
    expect(noRenameRoute.statusCode).toBe(404);
  });

  it('deducts rating for normal invites and keeps admin-code minting operations-only', async () => {
    const env = await startServer();
    const codes = pendingNormalInviteCodes(env.bundle);
    const alice = await registerViaHttp(env, 'Alice', codes[0]!);
    const bob = await registerViaHttp(env, 'Bob', codes[1]!);

    env.bundle.persistence.settleMatch({
      matchId: 'invite-rating-match',
      durationMs: 1_000,
      mapSnapshot: { name: 'Invite Map' },
      rated: true,
      playedAt: 10_000,
      participants: [
        { userId: alice.user.id, kills: 0, deathTick: 0, winner: true },
        { userId: bob.user.id, kills: 0, deathTick: 5, winner: false },
      ],
    });
    expect(env.bundle.persistence.getUserById(alice.user.id)!.rating).toBe(1);

    const generated = await env.bundle.app.inject({
      method: 'POST',
      url: '/api/invites',
      headers: { cookie: alice.cookie },
      payload: { expectedPrice: 1 },
    });
    expect(generated.statusCode, generated.body).toBe(200);
    const generatedBody = generated.json() as {
      invite: { code: string; kind: string; consumed: boolean };
    };
    expect(generatedBody.invite.code).toMatch(/^[ABCDEFGHJKLMNPQRSTUVWXYZ23456789]{6}$/);
    expect(generatedBody.invite).toMatchObject({ kind: 'user', consumed: false });
    expect(env.bundle.persistence.getUserById(alice.user.id)!.rating).toBe(0);
    expect(env.bundle.persistence.listInviteCodesByUser(alice.user.id)).toHaveLength(1);

    const insufficient = await env.bundle.app.inject({
      method: 'POST',
      url: '/api/invites',
      headers: { cookie: alice.cookie },
      payload: { expectedPrice: 1 },
    });
    expect(insufficient.statusCode).toBe(403);
    expect(insufficient.json()).toMatchObject({ code: 'INSUFFICIENT_RATING' });

    const adminCode = env.bundle.persistence.createAdminInviteCode().code;
    expect(adminCode).toMatch(/^ADM-[ABCDEFGHJKLMNPQRSTUVWXYZ23456789]{8}$/);
    const admin = await registerViaHttp(env, 'Admin', adminCode);
    expect(admin.user.role).toBe('admin');

    const hiddenRoute = await env.bundle.app.inject({
      method: 'POST',
      url: '/api/admin/invites',
      headers: { cookie: admin.cookie },
    });
    expect(hiddenRoute.statusCode).toBe(404);

    // Even an administrator with enough rating only receives a normal invite.
    env.bundle.persistence.settleMatch({
      matchId: 'admin-rating-match',
      durationMs: 1_000,
      mapSnapshot: { name: 'Admin Map' },
      rated: true,
      playedAt: 20_000,
      participants: [
        { userId: admin.user.id, kills: 0, deathTick: 0, winner: true },
        { userId: bob.user.id, kills: 0, deathTick: 5, winner: false },
      ],
    });
    const adminGenerated = await env.bundle.app.inject({
      method: 'POST',
      url: '/api/invites',
      headers: { cookie: admin.cookie },
      payload: { expectedPrice: 1 },
    });
    expect(adminGenerated.statusCode, adminGenerated.body).toBe(200);
    expect((adminGenerated.json() as { invite: { kind: string } }).invite.kind).toBe('user');

    const opsDatabase = path.join(env.dir, 'operations-admin.db');
    const opsCode = generateAdminInvite(opsDatabase);
    expect(opsCode).toMatch(/^ADM-[ABCDEFGHJKLMNPQRSTUVWXYZ23456789]{8}$/);
    const ops = new Persistence(opsDatabase);
    const registered = await ops.register({
      username: 'Root',
      password: 'Secret-123',
      inviteCode: opsCode,
    });
    expect(registered.role).toBe('admin');
    ops.close();

    const output: string[] = [];
    const stdout = {
      write(chunk: string | Uint8Array) {
        output.push(String(chunk));
        return true;
      },
    } as unknown as Pick<NodeJS.WriteStream, 'write'>;
    const cliCode = runGenerateAdminInviteCli({
      env: { DATABASE_FILE: opsDatabase },
      stdout,
    });
    expect(output).toEqual([`${cliCode}\n`]);
    expect(() => generateAdminInvite(':memory:')).toThrow(/:memory:/);
  });
});

describe('invite confirmation price and admin precision', () => {
  async function earnRating(env: Awaited<ReturnType<typeof startServer>>, winnerId: number, loserId: number, count: number): Promise<void> {
    for (let index = 1; index <= count; index += 1) {
      env.bundle.persistence.settleMatch({
        matchId: `earn-${winnerId}-${index}`,
        durationMs: 1_000,
        mapSnapshot: { mapName: 'Earn Map' },
        rated: true,
        playedAt: index * 10_000,
        participants: [
          { userId: winnerId, kills: 1, deathTick: 0, winner: true },
          { userId: loserId, kills: 0, deathTick: 5, winner: false },
        ],
      });
    }
  }

  it('rejects a stale price without charging, then charges the exact refreshed 4-decimal price', async () => {
    const env = await startServer();
    const codes = pendingNormalInviteCodes(env.bundle);
    const alice = await registerViaHttp(env, 'PriceAlice', codes[0]!);
    const bob = await registerViaHttp(env, 'PriceBob', codes[1]!);
    const admin = await registerViaHttp(
      env,
      'PriceAdmin',
      env.bundle.persistence.createAdminInviteCode().code,
    );
    await earnRating(env, alice.user.id, bob.user.id, 4);
    const ratedBefore = env.bundle.persistence.getUserById(alice.user.id)!.rating;
    expect(ratedBefore).toBeGreaterThan(3);
    expect((await getProfile(env, alice.cookie)).invitePrice).toBe(1);

    // Admin raises the price to a value that only survives with 4 decimals.
    const update = await env.bundle.app.inject({
      method: 'PUT',
      url: '/api/admin/rating-settings',
      headers: { cookie: admin.cookie },
      payload: { eloWeight: 0.7123, firstPlaceBonus: 0.1234, invitePrice: 0.1234 },
    });
    expect(update.statusCode, update.body).toBe(200);
    expect((update.json() as { settings: Record<string, number> }).settings).toMatchObject({
      eloWeight: 0.7123,
      firstPlaceBonus: 0.1234,
      invitePrice: 0.1234,
    });

    // The user confirmed the old 1 rating shown when they opened the box.
    const stale = await env.bundle.app.inject({
      method: 'POST',
      url: '/api/invites',
      headers: { cookie: alice.cookie },
      payload: { expectedPrice: 1 },
    });
    expect(stale.statusCode, stale.body).toBe(409);
    expect(stale.json()).toMatchObject({
      code: 'INVITE_PRICE_CHANGED',
      message: expect.stringContaining('0.1234'),
    });
    // Nothing was charged and no invite was minted.
    expect(env.bundle.persistence.getUserById(alice.user.id)!.rating).toBe(ratedBefore);
    expect(env.bundle.persistence.listInviteCodesByUser(alice.user.id)).toHaveLength(0);

    // The refreshed profile reports the new price; confirming that succeeds.
    expect((await getProfile(env, alice.cookie)).invitePrice).toBe(0.1234);
    const fresh = await env.bundle.app.inject({
      method: 'POST',
      url: '/api/invites',
      headers: { cookie: alice.cookie },
      payload: { expectedPrice: 0.1234 },
    });
    expect(fresh.statusCode, fresh.body).toBe(200);
    expect(env.bundle.persistence.getUserById(alice.user.id)!.rating).toBeCloseTo(
      ratedBefore - 0.1234,
      4,
    );
    expect(env.bundle.persistence.listInviteCodesByUser(alice.user.id)).toHaveLength(1);

    // Confirmation payload is mandatory and validated.
    const missing = await env.bundle.app.inject({
      method: 'POST',
      url: '/api/invites',
      headers: { cookie: alice.cookie },
    });
    expect(missing.statusCode).toBe(400);
    expect(missing.json()).toMatchObject({ code: 'INVALID_INPUT' });
    const invalid = await env.bundle.app.inject({
      method: 'POST',
      url: '/api/invites',
      headers: { cookie: alice.cookie },
      payload: { expectedPrice: '0.1234' },
    });
    expect(invalid.statusCode).toBe(400);
  });

  it('keeps zero-price invites free and still rejects an insufficient balance', async () => {
    const env = await startServer();
    const codes = pendingNormalInviteCodes(env.bundle);
    const admin = await registerViaHttp(
      env,
      'FreeAdmin',
      env.bundle.persistence.createAdminInviteCode().code,
    );
    const carol = await registerViaHttp(env, 'PriceCarol', codes[0]!);
    expect(carol.user.rating).toBe(0);

    const makeFree = await env.bundle.app.inject({
      method: 'PUT',
      url: '/api/admin/rating-settings',
      headers: { cookie: admin.cookie },
      payload: { eloWeight: 0.7, firstPlaceBonus: 0.3, invitePrice: 0 },
    });
    expect(makeFree.statusCode, makeFree.body).toBe(200);
    expect((await getProfile(env, carol.cookie)).invitePrice).toBe(0);

    const free = await env.bundle.app.inject({
      method: 'POST',
      url: '/api/invites',
      headers: { cookie: carol.cookie },
      payload: { expectedPrice: 0 },
    });
    expect(free.statusCode, free.body).toBe(200);
    expect(env.bundle.persistence.getUserById(carol.user.id)!.rating).toBe(0);
    expect(env.bundle.persistence.listInviteCodesByUser(carol.user.id)).toHaveLength(1);

    // Raising the price again makes Carol's zero balance insufficient.
    await env.bundle.app.inject({
      method: 'PUT',
      url: '/api/admin/rating-settings',
      headers: { cookie: admin.cookie },
      payload: { eloWeight: 0.7, firstPlaceBonus: 0.3, invitePrice: 0.5 },
    });
    const insufficient = await env.bundle.app.inject({
      method: 'POST',
      url: '/api/invites',
      headers: { cookie: carol.cookie },
      payload: { expectedPrice: 0.5 },
    });
    expect(insufficient.statusCode).toBe(403);
    expect(insufficient.json()).toMatchObject({ code: 'INSUFFICIENT_RATING' });
    expect(env.bundle.persistence.getUserById(carol.user.id)!.rating).toBe(0);
    expect(env.bundle.persistence.listInviteCodesByUser(carol.user.id)).toHaveLength(1);

    // A stale confirmation after the price changed again is refused, even
    // though this time the new price (free) would have been affordable.
    await env.bundle.app.inject({
      method: 'PUT',
      url: '/api/admin/rating-settings',
      headers: { cookie: admin.cookie },
      payload: { eloWeight: 0.7, firstPlaceBonus: 0.3, invitePrice: 0 },
    });
    const stale = await env.bundle.app.inject({
      method: 'POST',
      url: '/api/invites',
      headers: { cookie: carol.cookie },
      payload: { expectedPrice: 0.5 },
    });
    expect(stale.statusCode).toBe(409);
    expect(stale.json()).toMatchObject({ code: 'INVITE_PRICE_CHANGED' });
  });
});

describe('v4 rooms and spectators', () => {
  it('lists nameless rooms in realtime, transfers host, clears votes on rated changes, and starts at 70% ceil', async () => {
    const env = await startServer();
    const codes = pendingNormalInviteCodes(env.bundle);
    const host = await registerAndConnect(env, 'Host', codes[0]!);
    const guest = await registerAndConnect(env, 'Guest', codes[1]!);
    const third = await registerAndConnect(env, 'Third', codes[2]!);

    host.client.send({ type: 'createRoom' });
    const hostJoined = await host.client.waitFor('joined');
    expect(hostJoined).toMatchObject({ role: 'player' });
    const roomId = hostJoined.roomId;
    const initial = await host.client.waitFor('roomState', (message) => message.room.id === roomId);
    expect('name' in initial.room).toBe(false);
    expect(initial.room).toMatchObject({ rated: true, phase: 'waiting' });
    const createdList = await host.client.waitFor(
      'roomList',
      (message) => message.rooms.some((room) => room.id === roomId),
    );
    const createdSummary = createdList.rooms.find((room) => room.id === roomId)!;
    expect('name' in createdSummary).toBe(false);
    expect(createdSummary.players[0]).toMatchObject({
      username: 'Host',
      rating: 0,
      isHost: true,
    });

    guest.client.send({ type: 'joinRoom', roomId });
    const guestJoined = await guest.client.waitFor('joined', (message) => message.roomId === roomId);
    third.client.send({ type: 'joinRoom', roomId });
    const thirdJoined = await third.client.waitFor('joined', (message) => message.roomId === roomId);
    if (
      hostJoined.playerId === null ||
      guestJoined.playerId === null ||
      thirdJoined.playerId === null
    ) {
      throw new Error('Expected player seats');
    }

    const fullState = await host.client.waitFor(
      'roomState',
      (message) => message.room.id === roomId && message.room.players.length === 3,
    );
    expect(fullState.room.votes).toMatchObject({ voted: 0, required: 3, total: 3 });
    const liveList = await third.client.waitFor(
      'roomList',
      (message) =>
        message.rooms.some((room) => room.id === roomId && room.playerCount === 3),
    );
    const liveSummary = liveList.rooms.find((room) => room.id === roomId)!;
    expect('name' in liveSummary).toBe(false);
    expect(liveSummary.players.map((player) => player.username)).toEqual(['Host', 'Guest', 'Third']);

    host.client.send({ type: 'voteStart', vote: true });
    guest.client.send({ type: 'voteStart', vote: true });
    const twoVotes = await host.client.waitFor(
      'roomState',
      (message) => message.room.votes.voted === 2 && message.room.phase === 'waiting',
    );
    expect(twoVotes.room.canStart).toBe(false);

    host.client.send({ type: 'transferHost', playerId: guestJoined.playerId });
    const transferred = await host.client.waitFor(
      'roomState',
      (message) => message.room.hostId === guestJoined.playerId,
    );
    expect(transferred.room.votes.voted).toBe(2);
    expect(transferred.room.players.find((player) => player.id === guestJoined.playerId)?.isHost).toBe(
      true,
    );

    host.client.send({ type: 'transferHost', playerId: thirdJoined.playerId });
    await host.client.waitFor('error', (message) => message.code === 'NOT_HOST');

    guest.client.send({ type: 'setRoomRated', rated: false });
    const unrated = await host.client.waitFor(
      'roomState',
      (message) => message.room.rated === false,
    );
    expect(unrated.room.votes.voted).toBe(0);

    host.client.send({ type: 'setRoomRated', rated: true });
    await host.client.waitFor('error', (message) => message.code === 'NOT_HOST');

    guest.client.send({ type: 'setRoomRated', rated: true });
    const ratedAgain = await host.client.waitFor(
      'roomState',
      (message) => message.room.rated === true && message.room.votes.voted === 0,
    );
    expect(ratedAgain.room.phase).toBe('waiting');

    host.client.send({ type: 'voteStart', vote: true });
    guest.client.send({ type: 'voteStart', vote: true });
    await host.client.waitFor(
      'roomState',
      (message) => message.room.votes.voted === 2 && message.room.phase === 'waiting',
    );
    third.client.send({ type: 'voteStart', vote: true });
    const started = await host.client.waitFor('gameStarted');
    expect(started).toMatchObject({ roomId, rated: true });
    expect(started.players.map((player) => player.nickname)).toEqual(['Host', 'Guest', 'Third']);
  });

  it('lets authenticated users watch live games but rejects every in-room action from a spectator', async () => {
    const env = await startServer();
    const codes = pendingNormalInviteCodes(env.bundle);
    const host = await registerAndConnect(env, 'Host', codes[0]!);
    const guest = await registerAndConnect(env, 'Guest', codes[1]!);

    host.client.send({ type: 'createRoom' });
    const hostJoined = await host.client.waitFor('joined');
    const roomId = hostJoined.roomId;
    guest.client.send({ type: 'joinRoom', roomId });
    await guest.client.waitFor('joined');
    host.client.send({ type: 'voteStart', vote: true });
    guest.client.send({ type: 'voteStart', vote: true });
    await host.client.waitFor('gameStarted');

    const watcher = await registerAndConnect(env, 'Watcher', codes[2]!);
    watcher.client.send({ type: 'watchRoom', roomId });
    const watched = await watcher.client.waitFor('joined', (message) => message.roomId === roomId);
    expect(watched).toMatchObject({ role: 'spectator', playerId: null });
    await watcher.client.waitFor('roomState', (message) => message.room.id === roomId);
    const started = await watcher.client.waitFor('gameStarted', (message) => message.roomId === roomId);
    expect(started.rated).toBe(true);
    const snapshot = await watcher.client.waitFor('snapshot');
    expect(snapshot.view.visible.every((value) => value === 1)).toBe(true);

    const spectatorMessages: ClientToServerMessage[] = [
      {
        type: 'move',
        routeId: 'spectator-route',
        seq: 1,
        from: { x: 0, y: 0 },
        to: { x: 1, y: 0 },
      },
      { type: 'cancelMoves' },
      { type: 'voteStart', vote: true },
      { type: 'transferHost', playerId: 1 },
      { type: 'setRoomRated', rated: false },
      { type: 'chat', text: 'spectator chat' },
    ];
    for (const message of spectatorMessages) {
      watcher.client.send(message);
      const error = await watcher.client.waitFor('error', (candidate) => candidate.code === 'NOT_A_PLAYER');
      expect(error.message).toContain('旁观者');
    }
    const room = env.bundle.manager.getRoom(roomId)!;
    expect(room.phase).toBe('playing');
    expect(room.rated).toBe(true);
  });

  it('reuses a seated account after a transient WebSocket loss during play', async () => {
    const env = await startServer();
    const codes = pendingNormalInviteCodes(env.bundle);
    const host = await registerAndConnect(env, 'Host', codes[0]!);
    const guest = await registerAndConnect(env, 'Guest', codes[1]!);

    host.client.send({ type: 'createRoom' });
    const joined = await host.client.waitFor('joined');
    const roomId = joined.roomId;
    if (joined.playerId === null) throw new Error('Host did not receive a seat');
    guest.client.send({ type: 'joinRoom', roomId });
    await guest.client.waitFor('joined');
    host.client.send({ type: 'voteStart', vote: true });
    guest.client.send({ type: 'voteStart', vote: true });
    await host.client.waitFor('gameStarted');

    host.client.close();
    await new Promise<void>((resolve) => setTimeout(resolve, 20));
    const reconnected = await connectClient(env, host.cookie);
    reconnected.send({ type: 'joinRoom', roomId });
    const resumed = await reconnected.waitFor('joined', (message) => message.roomId === roomId);
    expect(resumed).toMatchObject({ role: 'player', playerId: joined.playerId });
    const snapshot = await reconnected.waitFor('snapshot');
    expect(snapshot.tick).toBeGreaterThanOrEqual(0);
    const room = env.bundle.manager.getRoom(roomId)!;
    expect(
      room.state().players.find((player) => player.id === joined.playerId),
    ).toMatchObject({ connected: true });
  });

  it('enforces map deletion by creator or admin over both WebSocket and HTTP', async () => {
    const env = await startServer();
    const codes = pendingNormalInviteCodes(env.bundle);
    const owner = await registerAndConnect(env, 'Owner', codes[0]!);
    const other = await registerAndConnect(env, 'Other', codes[1]!);
    const adminCode = env.bundle.persistence.createAdminInviteCode().code;
    const admin = await registerAndConnect(env, 'Admin', adminCode);

    owner.client.send(validMapPayload('Owner Map'));
    const published = await owner.client.waitFor('mapPublished');
    expect(published.map.ownerId).toBe(owner.user.id);

    other.client.send({ type: 'deleteMap', id: published.map.id });
    const forbiddenWs = await other.client.waitFor(
      'error',
      (message) => message.code === 'MAP_FORBIDDEN',
    );
    expect(forbiddenWs.message).toContain('创建者或管理员');
    expect(env.bundle.manager.mapStore.get(published.map.id)).toBeDefined();

    admin.client.send({ type: 'deleteMap', id: published.map.id });
    await owner.client.waitFor('mapList', (message) => message.maps.length === 0);
    expect(env.bundle.manager.mapStore.get(published.map.id)).toBeUndefined();

    owner.client.send(validMapPayload('HTTP Map'));
    const httpMap = await owner.client.waitFor(
      'mapPublished',
      (message) => message.map.name === 'HTTP Map',
    );
    const forbiddenHttp = await env.bundle.app.inject({
      method: 'DELETE',
      url: `/api/maps/${httpMap.map.id}`,
      headers: { cookie: other.cookie },
    });
    expect(forbiddenHttp.statusCode).toBe(403);
    expect(forbiddenHttp.json()).toMatchObject({ code: 'MAP_FORBIDDEN' });
    expect(env.bundle.manager.mapStore.get(httpMap.map.id)).toBeDefined();

    const ownerDelete = await env.bundle.app.inject({
      method: 'DELETE',
      url: `/api/maps/${httpMap.map.id}`,
      headers: { cookie: owner.cookie },
    });
    expect(ownerDelete.statusCode).toBe(200);
    expect(env.bundle.manager.mapStore.get(httpMap.map.id)).toBeUndefined();

    other.client.send(validMapPayload('Admin HTTP Map'));
    const adminHttpMap = await other.client.waitFor(
      'mapPublished',
      (message) => message.map.name === 'Admin HTTP Map',
    );
    const adminDelete = await env.bundle.app.inject({
      method: 'DELETE',
      url: `/api/maps/${adminHttpMap.map.id}`,
      headers: { cookie: admin.cookie },
    });
    expect(adminDelete.statusCode).toBe(200);
    expect(env.bundle.manager.mapStore.get(adminHttpMap.map.id)).toBeUndefined();
  });
});

describe('v4 rating, ranking, and match history', () => {
  it('ranks by kills then later deathTick, awards 0-vs-0 winner +1, floors at 0, and records profile history', async () => {
    const env = await startServer();
    const codes = pendingNormalInviteCodes(env.bundle);
    const players: Array<{ user: PublicUser; cookie: string; setCookie: string }> = [];
    for (let i = 0; i < 4; i += 1) {
      players.push(await registerViaHttp(env, `Player${i + 1}`, codes[i]!));
    }

    env.bundle.persistence.settleMatch({
      matchId: 'unrated-history',
      durationMs: 2_000,
      mapSnapshot: { mapName: 'Warmup Map' },
      rated: false,
      playedAt: 1_000,
      participants: [
        { userId: players[0]!.user.id, kills: 0, deathTick: 0, winner: true },
        { userId: players[1]!.user.id, kills: 0, deathTick: 3, winner: false },
      ],
    });
    for (const player of players) {
      expect(env.bundle.persistence.getUserById(player.user.id)!.rating).toBe(0);
    }

    const settled = env.bundle.persistence.settleMatch({
      matchId: 'rated-ranking',
      durationMs: 120_000,
      mapSnapshot: { mapName: 'Ranking Map' },
      rated: true,
      playedAt: 2_000,
      participants: [
        { userId: players[0]!.user.id, kills: 0, deathTick: 0, winner: true },
        { userId: players[1]!.user.id, kills: 5, deathTick: 20, winner: false },
        { userId: players[2]!.user.id, kills: 5, deathTick: 10, winner: false },
        { userId: players[3]!.user.id, kills: 2, deathTick: 50, winner: false },
      ],
    });

    const byUser = new Map(settled.participants.map((participant) => [participant.userId, participant]));
    expect(byUser.get(players[0]!.user.id)).toMatchObject({
      rank: 1,
      ratingBefore: 0,
      ratingAfter: 1,
      ratingDelta: 1,
    });
    expect(byUser.get(players[1]!.user.id)).toMatchObject({
      rank: 2,
      ratingBefore: 0,
      ratingAfter: 0.2333,
      ratingDelta: 0.2333,
    });
    expect(byUser.get(players[2]!.user.id)).toMatchObject({
      rank: 3,
      ratingBefore: 0,
      ratingAfter: 0,
      ratingDelta: 0,
    });
    expect(byUser.get(players[3]!.user.id)).toMatchObject({
      rank: 4,
      ratingBefore: 0,
      ratingAfter: 0,
      ratingDelta: 0,
    });
    expect(env.bundle.persistence.getUserById(players[0]!.user.id)!.rating).toBe(1);
    expect(env.bundle.persistence.getUserById(players[1]!.user.id)!.rating).toBe(0.2333);
    expect(env.bundle.persistence.getUserById(players[2]!.user.id)!.rating).toBe(0);
    expect(env.bundle.persistence.getUserById(players[3]!.user.id)!.rating).toBe(0);

    const winnerProfile = await getProfile(env, players[0]!.cookie);
    expect(winnerProfile.rating).toBe(1);
    expect(winnerProfile.stats).toMatchObject({ games: 2, wins: 2, losses: 0, bestRating: 1 });
    expect(winnerProfile.matches).toHaveLength(2);
    expect(winnerProfile.matches[0]).toMatchObject({
      id: 'rated-ranking',
      mapName: 'Ranking Map',
      rated: true,
      winnerUserId: players[0]!.user.id,
      winnerUsername: 'Player1',
      durationMs: 120_000,
    });
    expect(winnerProfile.matches[0]!.participants).toHaveLength(4);
    expect(winnerProfile.matches[0]!.participants[0]).toMatchObject({
      username: 'Player1',
      rank: 1,
      ratingDelta: 1,
    });

    const lastProfile = await getProfile(env, players[3]!.cookie);
    expect(lastProfile.rating).toBe(0);
    expect(lastProfile.stats).toMatchObject({ games: 1, wins: 0, losses: 1, bestRating: 0 });
    expect(lastProfile.matches[0]?.participants.find((participant) => participant.userId === players[3]!.user.id)).toMatchObject({
      rank: 4,
      ratingBefore: 0,
      ratingAfter: 0,
      ratingDelta: 0,
    });
  });

  it('requires auth and returns the rating leaderboard without private fields', async () => {
    const env = await startServer();
    const unauth = await env.bundle.app.inject({
      method: 'GET',
      url: '/api/leaderboard/rating',
    });
    expect(unauth.statusCode).toBe(401);
    expect(unauth.json()).toMatchObject({ code: 'UNAUTHENTICATED' });

    const codes = pendingNormalInviteCodes(env.bundle);
    const players: Array<{ user: PublicUser; cookie: string }> = [];
    for (let i = 0; i < 5; i += 1) {
      const registered = await registerViaHttp(env, `Rank${i + 1}`, codes[i]!);
      players.push({ user: registered.user, cookie: registered.cookie });
    }

    env.bundle.persistence.settleMatch({
      matchId: 'leaderboard-unrated',
      durationMs: 1_000,
      mapSnapshot: { mapName: 'Warmup' },
      rated: false,
      playedAt: 1_000,
      participants: [
        { userId: players[0]!.user.id, kills: 0, deathTick: 0, winner: true },
        { userId: players[1]!.user.id, kills: 0, deathTick: 3, winner: false },
      ],
    });
    env.bundle.persistence.settleMatch({
      matchId: 'leaderboard-rated',
      durationMs: 2_000,
      mapSnapshot: { mapName: 'Ranked' },
      rated: true,
      playedAt: 2_000,
      participants: [
        { userId: players[0]!.user.id, kills: 0, deathTick: 0, winner: true },
        { userId: players[1]!.user.id, kills: 4, deathTick: 10, winner: false },
        { userId: players[2]!.user.id, kills: 2, deathTick: 20, winner: false },
        { userId: players[3]!.user.id, kills: 1, deathTick: 30, winner: false },
      ],
    });

    const response = await env.bundle.app.inject({
      method: 'GET',
      url: '/api/leaderboard/rating',
      headers: { cookie: players[0]!.cookie },
    });
    expect(response.statusCode, response.body).toBe(200);
    const body = response.json() as {
      entries: Array<{
        rank: number;
        userId: number;
        username: string;
        rating: number;
        games: number;
        wins: number;
      }>;
      total: number;
    };
    expect(body.total).toBe(5);
    expect(body.entries.map((entry) => entry.userId)).toEqual([
      players[0]!.user.id,
      players[1]!.user.id,
      players[4]!.user.id,
      players[2]!.user.id,
      players[3]!.user.id,
    ]);
    expect(body.entries.map((entry) => entry.rank)).toEqual([1, 2, 3, 4, 5]);
    expect(
      body.entries.map((entry) => ({
        rating: entry.rating,
        games: entry.games,
        wins: entry.wins,
      })),
    ).toEqual([
      { rating: 1, games: 2, wins: 2 },
      { rating: 0.23, games: 2, wins: 0 },
      { rating: 0, games: 0, wins: 0 },
      { rating: 0, games: 1, wins: 0 },
      { rating: 0, games: 1, wins: 0 },
    ]);
    for (const entry of body.entries) {
      expect(Object.keys(entry).sort()).toEqual([
        'banned',
        'games',
        'rank',
        'rating',
        'userId',
        'username',
        'wins',
      ]);
      expect(entry).not.toHaveProperty('role');
      expect(entry).not.toHaveProperty('password');
      expect(entry).not.toHaveProperty('password_hash');
    }
    expect(JSON.stringify(body)).not.toContain('password');
  });

  it('lets only admins tune future rating/invite rules and serves public profiles without private fields', async () => {
    const env = await startServer();
    const codes = pendingNormalInviteCodes(env.bundle);
    const alice = await registerViaHttp(env, 'RuleAlice', codes[0]!);
    const bob = await registerViaHttp(env, 'RuleBob', codes[1]!);
    const adminCode = env.bundle.persistence.createAdminInviteCode().code;
    const admin = await registerViaHttp(env, 'RuleRoot', adminCode);

    const unauthSettings = await env.bundle.app.inject({
      method: 'GET',
      url: '/api/admin/rating-settings',
    });
    expect(unauthSettings.statusCode).toBe(401);
    const userSettings = await env.bundle.app.inject({
      method: 'GET',
      url: '/api/admin/rating-settings',
      headers: { cookie: alice.cookie },
    });
    expect(userSettings.statusCode).toBe(403);
    expect(userSettings.json()).toMatchObject({ code: 'ADMIN_REQUIRED' });

    const defaults = await env.bundle.app.inject({
      method: 'GET',
      url: '/api/admin/rating-settings',
      headers: { cookie: admin.cookie },
    });
    expect(defaults.statusCode, defaults.body).toBe(200);
    expect((defaults.json() as { settings: { eloWeight: number; firstPlaceBonus: number; invitePrice: number } }).settings).toMatchObject({
      eloWeight: 0.7,
      firstPlaceBonus: 0.3,
      invitePrice: 1,
    });

    env.bundle.persistence.settleMatch({
      matchId: 'rule-before-change',
      roomId: 'RUL1',
      durationMs: 1_000,
      mapSnapshot: { mapName: 'Rule Map' },
      rated: true,
      playedAt: 10_000,
      participants: [
        { userId: alice.user.id, kills: 0, deathTick: 0, winner: true },
        { userId: bob.user.id, kills: 0, deathTick: 5, winner: false },
      ],
    });

    const invalidUpdate = await env.bundle.app.inject({
      method: 'PUT',
      url: '/api/admin/rating-settings',
      headers: { cookie: admin.cookie },
      payload: { eloWeight: 0.5, firstPlaceBonus: 2, invitePrice: -1 },
    });
    expect(invalidUpdate.statusCode).toBe(400);

    const update = await env.bundle.app.inject({
      method: 'PUT',
      url: '/api/admin/rating-settings',
      headers: { cookie: admin.cookie },
      payload: { eloWeight: 0.5, firstPlaceBonus: 2, invitePrice: 2 },
    });
    expect(update.statusCode, update.body).toBe(200);
    expect((update.json() as { settings: { eloWeight: number; firstPlaceBonus: number; invitePrice: number; updatedAt: number } }).settings).toMatchObject({
      eloWeight: 0.5,
      firstPlaceBonus: 2,
      invitePrice: 2,
    });

    env.bundle.persistence.settleMatch({
      matchId: 'rule-after-change',
      roomId: 'RUL2',
      durationMs: 1_000,
      mapSnapshot: { mapName: 'Rule Map' },
      rated: true,
      playedAt: 20_000,
      participants: [
        { userId: alice.user.id, kills: 0, deathTick: 0, winner: true },
        { userId: bob.user.id, kills: 0, deathTick: 5, winner: false },
      ],
    });

    const aliceProfile = await getProfile(env, alice.cookie);
    expect(aliceProfile.invitePrice).toBe(2);
    expect(aliceProfile.rating).toBeCloseTo(3.4712, 4);
    expect(aliceProfile.matches.find((match) => match.id === 'rule-before-change')).toMatchObject({
      roomId: 'RUL1',
      participants: expect.arrayContaining([
        expect.objectContaining({ userId: alice.user.id, ratingDelta: 1 }),
      ]),
    });
    expect(aliceProfile.matches.find((match) => match.id === 'rule-after-change')).toMatchObject({
      roomId: 'RUL2',
      participants: expect.arrayContaining([
        expect.objectContaining({ userId: alice.user.id, ratingDelta: 2.4712 }),
      ]),
    });

    const generated = await env.bundle.app.inject({
      method: 'POST',
      url: '/api/invites',
      headers: { cookie: alice.cookie },
      payload: { expectedPrice: 2 },
    });
    expect(generated.statusCode, generated.body).toBe(200);
    expect((await getProfile(env, alice.cookie)).rating).toBeCloseTo(1.4712, 4);

    const publicProfile = await env.bundle.app.inject({
      method: 'GET',
      url: `/api/users/${bob.user.id}/profile`,
      headers: { cookie: alice.cookie },
    });
    expect(publicProfile.statusCode, publicProfile.body).toBe(200);
    const publicBody = publicProfile.json() as Record<string, unknown>;
    expect(publicBody).toMatchObject({ id: bob.user.id, username: 'RuleBob' });
    expect(publicBody).not.toHaveProperty('invites');
    expect(publicBody).not.toHaveProperty('invitePrice');
    expect((publicBody.matches as Array<{ id: string; roomId: string | null }>).map((match) => match.roomId)).toEqual([
      'RUL2',
      'RUL1',
    ]);

    const missingProfile = await env.bundle.app.inject({
      method: 'GET',
      url: '/api/users/99999/profile',
      headers: { cookie: alice.cookie },
    });
    expect(missingProfile.statusCode).toBe(404);
    const invalidProfile = await env.bundle.app.inject({
      method: 'GET',
      url: '/api/users/not-an-id/profile',
      headers: { cookie: alice.cookie },
    });
    expect(invalidProfile.statusCode).toBe(400);
  });
});

describe('v4 match-history paging and rating curve', () => {
  it('pages ended matches and user matches, and keeps unrated matches off the curve', async () => {
    const env = await startServer();
    const codes = pendingNormalInviteCodes(env.bundle);
    const alice = await registerViaHttp(env, 'PageAlice', codes[0]!);
    const bob = await registerViaHttp(env, 'PageBob', codes[1]!);

    const anonymous = await env.bundle.app.inject({ method: 'GET', url: '/api/matches/recent' });
    expect(anonymous.statusCode).toBe(401);

    for (let index = 1; index <= 12; index += 1) {
      env.bundle.persistence.settleMatch({
        matchId: `page-${index}`,
        roomId: `PG${index}`,
        durationMs: 1_000,
        mapSnapshot: { mapName: `Page Map ${index}` },
        rated: index !== 1,
        playedAt: index * 10_000,
        participants: [
          { userId: alice.user.id, kills: 1, deathTick: 0, winner: true },
          { userId: bob.user.id, kills: 0, deathTick: 5, winner: false },
        ],
      });
    }

    const firstPage = await env.bundle.app.inject({
      method: 'GET',
      url: '/api/matches/recent?limit=10&offset=0',
      headers: { cookie: alice.cookie },
    });
    expect(firstPage.statusCode, firstPage.body).toBe(200);
    const recent = firstPage.json() as MatchHistoryPage;
    expect(recent).toMatchObject({ total: 12, limit: 10, offset: 0, hasMore: true });
    expect(recent.items).toHaveLength(10);
    expect(recent.items[0]).toMatchObject({ id: 'page-12', roomId: 'PG12' });

    const secondPage = await env.bundle.app.inject({
      method: 'GET',
      url: '/api/matches/recent?limit=10&offset=10',
      headers: { cookie: alice.cookie },
    });
    const recentTail = secondPage.json() as MatchHistoryPage;
    expect(recentTail).toMatchObject({ total: 12, offset: 10, hasMore: false });
    expect(recentTail.items.map((item) => item.id)).toEqual(['page-2', 'page-1']);

    const badLimit = await env.bundle.app.inject({
      method: 'GET',
      url: '/api/matches/recent?limit=0',
      headers: { cookie: alice.cookie },
    });
    expect(badLimit.statusCode).toBe(400);
    expect(badLimit.json()).toMatchObject({ code: 'INVALID_PAGINATION' });

    const badOffset = await env.bundle.app.inject({
      method: 'GET',
      url: '/api/matches/recent?limit=10&offset=-1',
      headers: { cookie: alice.cookie },
    });
    expect(badOffset.statusCode).toBe(400);

    const scientificLimit = await env.bundle.app.inject({
      method: 'GET',
      url: '/api/matches/recent?limit=1e1',
      headers: { cookie: alice.cookie },
    });
    expect(scientificLimit.statusCode).toBe(400);
    expect(scientificLimit.json()).toMatchObject({ code: 'INVALID_PAGINATION' });

    const profile = await getProfile(env, alice.cookie);
    expect(profile.matches).toHaveLength(10);
    expect(profile.matchesTotal).toBe(12);
    expect(profile.matchesHasMore).toBe(true);
    expect(profile.ratingHistoryTotal).toBe(11);
    expect(profile.ratingHistory?.map((item) => item.matchId)).toEqual(
      Array.from({ length: 11 }, (_, index) => `page-${index + 2}`),
    );
    expect(profile.ratingHistory?.some((item) => item.matchId === 'page-1')).toBe(false);
    expect(profile.ratingHistory?.[0]).toMatchObject({ rank: 1, endedAt: 20_000 });

    const userPage = await env.bundle.app.inject({
      method: 'GET',
      url: `/api/users/${alice.user.id}/matches?limit=10&offset=10`,
      headers: { cookie: bob.cookie },
    });
    expect(userPage.statusCode, userPage.body).toBe(200);
    const historyTail = userPage.json() as MatchHistoryPage;
    expect(historyTail).toMatchObject({ total: 12, offset: 10, hasMore: false });
    expect(historyTail.items.map((item) => item.id)).toEqual(['page-2', 'page-1']);

    const missingUser = await env.bundle.app.inject({
      method: 'GET',
      url: '/api/users/99999/matches',
      headers: { cookie: alice.cookie },
    });
    expect(missingUser.statusCode).toBe(404);

    const invalidUser = await env.bundle.app.inject({
      method: 'GET',
      url: '/api/users/not-an-id/matches',
      headers: { cookie: alice.cookie },
    });
    expect(invalidUser.statusCode).toBe(400);

    const unauthenticatedUser = await env.bundle.app.inject({
      method: 'GET',
      url: `/api/users/${alice.user.id}/matches`,
    });
    expect(unauthenticatedUser.statusCode).toBe(401);
  });

  it('pages both history routes with an exclusive before cursor and exposes nextBefore', async () => {
    const env = await startServer();
    const codes = pendingNormalInviteCodes(env.bundle);
    const alice = await registerViaHttp(env, 'CursorAlice', codes[0]!);
    const bob = await registerViaHttp(env, 'CursorBob', codes[1]!);
    for (let index = 1; index <= 14; index += 1) {
      env.bundle.persistence.settleMatch({
        matchId: `cursor-${index}`,
        roomId: `CU${index}`,
        durationMs: 1_000,
        mapSnapshot: { mapName: `Cursor Map ${index}` },
        rated: false,
        playedAt: index * 10_000,
        participants: [
          { userId: alice.user.id, kills: 1, deathTick: 0, winner: true },
          { userId: bob.user.id, kills: 0, deathTick: 5, winner: false },
        ],
      });
    }

    const first = await env.bundle.app.inject({
      method: 'GET',
      url: '/api/matches/recent?limit=10',
      headers: { cookie: alice.cookie },
    });
    expect(first.statusCode, first.body).toBe(200);
    const firstPage = first.json() as MatchHistoryPage;
    expect(firstPage.items.map((item) => item.id)).toEqual(
      Array.from({ length: 10 }, (_, index) => `cursor-${14 - index}`),
    );
    expect(firstPage).toMatchObject({ total: 14, hasMore: true, nextBefore: 'cursor-5' });

    // New matches land above the cursor. Following nextBefore still returns
    // the rows older than cursor-5, not a shifted offset window.
    for (let index = 15; index <= 19; index += 1) {
      env.bundle.persistence.settleMatch({
        matchId: `cursor-${index}`,
        roomId: `CU${index}`,
        durationMs: 1_000,
        mapSnapshot: { mapName: `Cursor Map ${index}` },
        rated: false,
        playedAt: index * 10_000,
        participants: [
          { userId: alice.user.id, kills: 1, deathTick: 0, winner: true },
          { userId: bob.user.id, kills: 0, deathTick: 5, winner: false },
        ],
      });
    }
    const second = await env.bundle.app.inject({
      method: 'GET',
      url: `/api/matches/recent?limit=10&before=${firstPage.nextBefore}`,
      headers: { cookie: alice.cookie },
    });
    expect(second.statusCode, second.body).toBe(200);
    const secondPage = second.json() as MatchHistoryPage;
    expect(secondPage.items.map((item) => item.id)).toEqual([
      'cursor-4',
      'cursor-3',
      'cursor-2',
      'cursor-1',
    ]);
    expect(secondPage).toMatchObject({ total: 19, hasMore: false, nextBefore: null });

    const userFirst = await env.bundle.app.inject({
      method: 'GET',
      url: `/api/users/${alice.user.id}/matches?limit=10`,
      headers: { cookie: bob.cookie },
    });
    const userFirstPage = userFirst.json() as MatchHistoryPage;
    expect(userFirstPage).toMatchObject({ total: 19, hasMore: true, nextBefore: 'cursor-10' });
    const userSecond = await env.bundle.app.inject({
      method: 'GET',
      url: `/api/users/${alice.user.id}/matches?limit=10&before=${userFirstPage.nextBefore}`,
      headers: { cookie: bob.cookie },
    });
    const userSecondPage = userSecond.json() as MatchHistoryPage;
    expect(userSecondPage.items.map((item) => item.id)).toEqual(
      Array.from({ length: 9 }, (_, index) => `cursor-${9 - index}`),
    );
    expect(userSecondPage).toMatchObject({ total: 19, hasMore: false, nextBefore: null });

    const badCursor = await env.bundle.app.inject({
      method: 'GET',
      url: '/api/matches/recent?before=cursor-missing',
      headers: { cookie: alice.cookie },
    });
    expect(badCursor.statusCode).toBe(400);
    expect(badCursor.json()).toMatchObject({ code: 'INVALID_PAGINATION' });

    const mixed = await env.bundle.app.inject({
      method: 'GET',
      url: '/api/matches/recent?limit=10&offset=10&before=cursor-10',
      headers: { cookie: alice.cookie },
    });
    expect(mixed.statusCode).toBe(400);
  });
});
