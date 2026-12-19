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
  type PublicUser,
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
      ratingAfter: 0.3333,
      ratingDelta: 0.3333,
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
    expect(env.bundle.persistence.getUserById(players[1]!.user.id)!.rating).toBe(0.3333);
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
      { rating: 0.33, games: 2, wins: 0 },
      { rating: 0, games: 0, wins: 0 },
      { rating: 0, games: 1, wins: 0 },
      { rating: 0, games: 1, wins: 0 },
    ]);
    for (const entry of body.entries) {
      expect(Object.keys(entry).sort()).toEqual([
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
});
