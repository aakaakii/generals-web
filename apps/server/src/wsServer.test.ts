import http from 'node:http';
import type { AddressInfo } from 'node:net';
import { describe, expect, it } from 'vitest';
import { WebSocket } from 'ws';
import { DEFAULT_GAME_CONFIG, TileType } from '@generals/game-core';
import {
  encodeTileGrid,
  type ClientToServerMessage,
  type PublicUser,
  type ServerToClientMessage,
} from '@generals/protocol';
import { MapStore } from './mapStore.js';
import { Persistence, type CreatedSession } from './persistence/index.js';
import { RoomManager } from './roomManager.js';
import { GameWsServer, isAllowedWebSocketOrigin } from './wsServer.js';

type MessageOfType<T extends ServerToClientMessage['type']> = Extract<
  ServerToClientMessage,
  { type: T }
>;

class WsProbe {
  private readonly messages: ServerToClientMessage[] = [];

  private constructor(private readonly ws: WebSocket) {
    ws.on('message', (raw) => {
      this.messages.push(JSON.parse(raw.toString()) as ServerToClientMessage);
    });
  }

  static async connect(url: string, cookie?: string): Promise<WsProbe> {
    const ws = new WebSocket(url, cookie ? { headers: { Cookie: cookie } } : undefined);
    const probe = new WsProbe(ws);
    await new Promise<void>((resolve, reject) => {
      ws.once('open', () => resolve());
      ws.once('error', reject);
    });
    return probe;
  }

  send(message: ClientToServerMessage): void {
    this.ws.send(JSON.stringify(message));
  }

  async waitFor<T extends ServerToClientMessage['type']>(
    type: T,
    predicate: (message: MessageOfType<T>) => boolean = () => true,
    timeoutMs = 2_500,
  ): Promise<MessageOfType<T>> {
    const deadline = Date.now() + timeoutMs;
    while (Date.now() < deadline) {
      const index = this.messages.findIndex(
        (message) => message.type === type && predicate(message as MessageOfType<T>),
      );
      if (index >= 0) {
        return this.messages.splice(index, 1)[0] as MessageOfType<T>;
      }
      await new Promise((resolve) => setTimeout(resolve, 10));
    }
    throw new Error(`Timed out waiting for ${type}`);
  }

  clear(): void {
    this.messages.length = 0;
  }

  count(type: ServerToClientMessage['type']): number {
    return this.messages.filter((message) => message.type === type).length;
  }

  close(): void {
    this.ws.close();
  }
}

interface WsHarness {
  persistence: Persistence;
  mapStore: MapStore;
  manager: RoomManager;
  wsServer: GameWsServer;
  httpServer: http.Server;
  url: string;
  close: () => Promise<void>;
}

async function createHarness(): Promise<WsHarness> {
  const persistence = new Persistence();
  const mapStore = new MapStore(null);
  const manager = new RoomManager(
    {
      ...DEFAULT_GAME_CONFIG,
      width: 4,
      height: 4,
      tickMs: 60_000,
      maxPlayers: 2,
      mountainRatio: 0,
      cityRatio: 0,
    },
    1_000,
    mapStore,
    undefined,
    0,
  );
  const httpServer = http.createServer();
  const wsServer = new GameWsServer(httpServer, manager, persistence);
  await new Promise<void>((resolve) => httpServer.listen(0, '127.0.0.1', resolve));
  const port = (httpServer.address() as AddressInfo).port;
  return {
    persistence,
    mapStore,
    manager,
    wsServer,
    httpServer,
    url: `ws://127.0.0.1:${port}/ws`,
    close: async () => {
      wsServer.close();
      manager.destroyAll();
      await new Promise<void>((resolve) => httpServer.close(() => resolve()));
      persistence.close();
    },
  };
}

async function createUserSession(
  persistence: Persistence,
  inviteCode: string,
  username: string,
): Promise<{ user: PublicUser; session: CreatedSession; cookie: string }> {
  const user = await persistence.register({
    username,
    password: 'Secret-123',
    inviteCode,
  });
  const session = persistence.createSession(user.id);
  return {
    user,
    session,
    cookie: `generals_session=${encodeURIComponent(session.token)}`,
  };
}

function rejectionStatus(url: string, cookie?: string): Promise<number> {
  return new Promise<number>((resolve, reject) => {
    let settled = false;
    const ws = new WebSocket(url, cookie ? { headers: { Cookie: cookie } } : undefined);
    const timer = setTimeout(() => {
      if (settled) return;
      settled = true;
      ws.terminate();
      reject(new Error('Timed out waiting for websocket rejection'));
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
      reject(new Error('WebSocket unexpectedly opened'));
    });
    ws.once('error', (error) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      reject(error);
    });
  });
}

describe('websocket origin checks', () => {
  it('allows same-origin browsers and non-browser clients without an Origin header', () => {
    expect(isAllowedWebSocketOrigin('http://localhost:5173', 'localhost:5173')).toBe(true);
    expect(isAllowedWebSocketOrigin('https://play.example.com', 'play.example.com')).toBe(true);
    expect(isAllowedWebSocketOrigin(undefined, 'localhost:8080')).toBe(true);
  });

  it('rejects cross-origin and malformed Origin headers', () => {
    expect(isAllowedWebSocketOrigin('https://evil.example', 'play.example.com')).toBe(false);
    expect(isAllowedWebSocketOrigin('null', 'play.example.com')).toBe(false);
    expect(isAllowedWebSocketOrigin('http://play.example.com', undefined)).toBe(false);
  });
});

describe('authenticated websocket server', () => {
  it('rejects missing and invalid session cookies during the upgrade', async () => {
    const harness = await createHarness();
    try {
      expect(await rejectionStatus(harness.url)).toBe(401);
      expect(await rejectionStatus(harness.url, 'generals_session=not-a-real-token')).toBe(401);
    } finally {
      await harness.close();
    }
  });

  it('requires a valid cookie, scopes map deletion to the owner, and clears a waiting-room selection', async () => {
    const harness = await createHarness();
    const codes = harness.persistence.ensureBootstrapInviteCodes();
    const owner = await createUserSession(harness.persistence, codes[0]!.code, 'Owner');
    const observer = await createUserSession(harness.persistence, codes[1]!.code, 'Observer');
    const terrain = new Uint8Array(16).fill(TileType.Empty);
    terrain[0] = TileType.Base;
    terrain[1] = TileType.Base;
    const map = harness.mapStore.publish(
      {
        name: '删除测试图',
        width: 4,
        height: 4,
        tiles: encodeTileGrid(terrain),
      },
      owner.user.id,
    );
    const host = await WsProbe.connect(harness.url, owner.cookie);
    const watcher = await WsProbe.connect(harness.url, observer.cookie);
    try {
      expect(await host.waitFor('welcome')).toMatchObject({
        user: { id: owner.user.id, username: 'Owner' },
      });
      expect(await watcher.waitFor('welcome')).toMatchObject({
        user: { id: observer.user.id, username: 'Observer' },
      });
      await host.waitFor('roomList');
      await watcher.waitFor('roomList');

      host.send({ type: 'createRoom' });
      const joined = await host.waitFor('joined');
      await host.waitFor('roomState');
      host.send({ type: 'setRoomMap', mapId: map.id });
      const selected = await host.waitFor('roomState', (message) => message.room.mapId === map.id);
      expect(selected.room.mapName).toBe('删除测试图');
      host.send({ type: 'voteStart', vote: true });
      await host.waitFor('roomState', (message) => message.room.votes.voted === 1);
      await watcher.waitFor(
        'roomList',
        (message) =>
          message.rooms.some((room) => room.id === joined.roomId && room.mapName === '删除测试图'),
      );

      watcher.send({ type: 'deleteMap', id: map.id });
      const forbidden = await watcher.waitFor(
        'error',
        (message) => message.code === 'MAP_FORBIDDEN',
      );
      expect(forbidden.message).toContain('创建者或管理员');
      expect(harness.mapStore.get(map.id)).toBeDefined();

      host.send({ type: 'deleteMap', id: map.id });
      const mapList = await watcher.waitFor(
        'mapList',
        (message) => !message.maps.some((entry) => entry.id === map.id),
      );
      expect(mapList.maps).toEqual([]);
      await host.waitFor('mapList', (message) => message.maps.length === 0);
      const cleared = await host.waitFor(
        'roomState',
        (message) => message.room.mapId === null && message.room.mapName === null,
      );
      expect(cleared.room.votes.voted).toBe(0);
      await watcher.waitFor(
        'roomList',
        (message) =>
          message.rooms.some((room) => room.id === joined.roomId && room.mapName === null),
      );

      host.send({ type: 'deleteMap', id: 'MZZZZZZ' });
      const missing = await host.waitFor('error', (message) => message.code === 'MAP_NOT_FOUND');
      expect(missing.message).toContain('地图');
    } finally {
      host.close();
      watcher.close();
      await harness.close();
    }
  });

  it('sends one identical room/map list broadcast until the payload changes', async () => {
    const harness = await createHarness();
    const codes = harness.persistence.ensureBootstrapInviteCodes();
    const firstAuth = await createUserSession(harness.persistence, codes[0]!.code, 'First');
    const secondAuth = await createUserSession(harness.persistence, codes[1]!.code, 'Second');
    const first = await WsProbe.connect(harness.url, firstAuth.cookie);
    const second = await WsProbe.connect(harness.url, secondAuth.cookie);
    try {
      await first.waitFor('welcome');
      await first.waitFor('roomList');
      await second.waitFor('welcome');
      await second.waitFor('roomList');
      first.clear();
      second.clear();

      harness.wsServer.sendRoomListToAll();
      harness.wsServer.sendRoomListToAll();
      harness.wsServer.sendMapListToAll();
      harness.wsServer.sendMapListToAll();
      await new Promise<void>((resolve) => setTimeout(resolve, 50));
      expect(first.count('roomList')).toBe(1);
      expect(second.count('roomList')).toBe(1);
      expect(first.count('mapList')).toBe(1);
      expect(second.count('mapList')).toBe(1);

      first.clear();
      second.clear();
      harness.wsServer.sendRoomListToAll();
      harness.wsServer.sendMapListToAll();
      await new Promise<void>((resolve) => setTimeout(resolve, 50));
      expect(first.count('roomList')).toBe(0);
      expect(second.count('roomList')).toBe(0);
      expect(first.count('mapList')).toBe(0);
      expect(second.count('mapList')).toBe(0);
    } finally {
      first.close();
      second.close();
      await harness.close();
    }
  });

  it('pushes recent ended matches with room codes, rank order, and rating deltas', async () => {
    const harness = await createHarness();
    const codes = harness.persistence.ensureBootstrapInviteCodes();
    const firstAuth = await createUserSession(harness.persistence, codes[0]!.code, 'RankOne');
    const secondAuth = await createUserSession(harness.persistence, codes[1]!.code, 'RankTwo');
    const watcher = await WsProbe.connect(harness.url, firstAuth.cookie);
    try {
      await watcher.waitFor('welcome');
      await watcher.waitFor('roomList');
      harness.persistence.settleMatch({
        matchId: 'lobby-ended-match',
        roomId: 'HIST',
        durationMs: 4_500,
        mapSnapshot: { mapName: 'History Map' },
        rated: true,
        playedAt: 50_000,
        participants: [
          { userId: secondAuth.user.id, kills: 3, deathTick: 40, winner: false },
          { userId: firstAuth.user.id, kills: 0, deathTick: 0, winner: true },
        ],
      });
      watcher.clear();
      harness.wsServer.sendRoomListToAll();
      const update = await watcher.waitFor(
        'roomList',
        (message) => message.endedMatches?.some((match) => match.id === 'lobby-ended-match') === true,
      );
      const ended = update.endedMatches!.find((match) => match.id === 'lobby-ended-match')!;
      expect(ended).toMatchObject({
        roomId: 'HIST',
        mapName: 'History Map',
        rated: true,
        durationMs: 4_500,
        winnerUserId: firstAuth.user.id,
      });
      expect(ended.participants.map((participant) => [participant.rank, participant.username, participant.ratingDelta])).toEqual([
        [1, 'RankOne', 1],
        [2, 'RankTwo', 0],
      ]);
      // The push window itself is complete here; the cursor is null.
      expect(update.endedMatchesTotal).toBe(1);
      expect(update.endedMatchesNextBefore).toBeNull();
    } finally {
      watcher.close();
      await harness.close();
    }
  });
});
