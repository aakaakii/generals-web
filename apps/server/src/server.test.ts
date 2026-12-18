import fs from 'node:fs';
import type { AddressInfo } from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { WebSocket } from 'ws';
import { DEFAULT_GAME_CONFIG, TileType, tileIndex, type GameState } from '@generals/game-core';
import {
  decodeCityArmies,
  decodeTileGrid,
  encodeCityArmies,
  encodeTileGrid,
  type ClientToServerMessage,
  type ServerToClientMessage,
} from '@generals/protocol';
import { createApp, type AppBundle } from './app.js';
import type { ServerConfig } from './config.js';
import { MapStore } from './mapStore.js';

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

  constructor(url: string) {
    this.ws = new WebSocket(url);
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
    timeoutMs = 2500,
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

const TEST_CONFIG: ServerConfig = {
  host: '127.0.0.1',
  port: 0,
  webDistDir: null,
  disconnectGraceMs: 1000,
  mapStoreFile: path.join(os.tmpdir(), 'generals-web-test-unused-maps.json'),
  game: {
    ...DEFAULT_GAME_CONFIG,
    width: 8,
    height: 8,
    tickMs: 40,
    maxPlayers: 4,
    mountainRatio: 0,
    cityRatio: 0,
  },
};

let bundle: AppBundle | null = null;
const clients: TestClient[] = [];

async function startServer(overrides: Partial<ServerConfig> = {}): Promise<string> {
  bundle = createApp({ config: { ...TEST_CONFIG, ...overrides } });
  await bundle.app.listen({ port: 0, host: '127.0.0.1' });
  const address = bundle.app.server.address() as AddressInfo;
  return `ws://127.0.0.1:${address.port}/ws`;
}

async function connect(url: string): Promise<TestClient> {
  const client = new TestClient(url);
  clients.push(client);
  await client.open();
  await client.waitFor('welcome');
  return client;
}

async function startTwoPlayerMatch(url: string) {
  const c1 = await connect(url);
  const c2 = await connect(url);
  c1.send({ type: 'hello', nickname: 'Alpha' });
  c2.send({ type: 'hello', nickname: 'Beta' });

  c1.send({ type: 'createRoom', name: 'Match Room' });
  const joined1 = await c1.waitFor('joined');
  await c1.waitFor('roomState');
  c2.send({ type: 'joinRoom', roomId: joined1.roomId });
  const joined2 = await c2.waitFor('joined');
  await c2.waitFor('roomState', (message) => message.room.players.length === 2);

  c1.send({ type: 'voteStart', vote: true });
  await c1.waitFor('roomState', (message) => message.room.votes.voted === 1);
  c2.send({ type: 'voteStart', vote: true });
  await c1.waitFor('gameStarted');
  await c2.waitFor('gameStarted');
  await c1.waitFor('snapshot');
  await c2.waitFor('snapshot');
  return { c1, c2, joined1, joined2, roomId: joined1.roomId };
}

afterEach(async () => {
  for (const client of clients.splice(0)) client.close();
  if (bundle) {
    await bundle.close();
    bundle = null;
  }
});

describe('websocket server', () => {
  it('requires voting, starts a game, sends snapshot/diffs/events, and supports reconnect', async () => {
    const url = await startServer();
    const c1 = await connect(url);
    const c2 = await connect(url);

    c1.send({ type: 'hello', nickname: 'Alpha' });
    c2.send({ type: 'hello', nickname: 'Beta' });

    c1.send({ type: 'createRoom', name: 'Test Room' });
    const joined1 = await c1.waitFor('joined');
    const roomId = joined1.roomId;
    const roomState1 = await c1.waitFor('roomState');
    expect(roomState1.room.players).toHaveLength(1);
    expect(roomState1.room.players[0]?.isHost).toBe(true);

    c2.send({ type: 'joinRoom', roomId });
    const joined2 = await c2.waitFor('joined');
    const roomState2 = await c2.waitFor('roomState', (m) => m.room.players.length === 2);
    expect(roomState2.room.players).toHaveLength(2);
    expect(roomState2.room.canStart).toBe(false);

    await new Promise((resolve) => setTimeout(resolve, 100));
    expect(c1.hasBuffered('gameStarted')).toBe(false);
    expect(c2.hasBuffered('gameStarted')).toBe(false);

    c1.send({ type: 'voteStart', vote: true });
    const oneVote = await c1.waitFor('roomState', (m) => m.room.votes.voted === 1);
    expect(oneVote.room.votes).toEqual({ voted: 1, total: 2 });
    await new Promise((resolve) => setTimeout(resolve, 80));
    expect(c1.hasBuffered('gameStarted')).toBe(false);

    c2.send({ type: 'voteStart', vote: true });
    const started1 = await c1.waitFor('gameStarted');
    const started2 = await c2.waitFor('gameStarted');
    expect(started1.roomId).toBe(roomId);
    expect(started1.width).toBe(8);
    expect(started1.height).toBe(8);
    expect(started1.preset).toBe(false);
    expect(started2.preset).toBe(false);
    expect(started2.players).toHaveLength(2);

    const snapshot1 = await c1.waitFor('snapshot');
    const snapshot2 = await c2.waitFor('snapshot');
    expect(snapshot1.view.terrain).toHaveLength(64);
    expect(snapshot2.view.terrain).toHaveLength(64);

    c1.send({ type: 'chat', text: 'hello from alpha' });
    const chat1 = await c1.waitFor('chat');
    const chat2 = await c2.waitFor('chat');
    expect(chat1.message.text).toBe('hello from alpha');
    expect(chat2.message.nickname).toBe('Alpha');

    const playerId = joined1.playerId;
    let baseX = -1;
    let baseY = -1;
    for (let y = 0; y < snapshot1.view.height; y += 1) {
      for (let x = 0; x < snapshot1.view.width; x += 1) {
        const idx = y * snapshot1.view.width + x;
        if (snapshot1.view.terrain[idx] === TileType.Base && snapshot1.view.owner[idx] === playerId) {
          baseX = x;
          baseY = y;
        }
      }
    }
    expect(baseX).toBeGreaterThanOrEqual(0);
    const toX = baseX + 1 < 8 ? baseX + 1 : baseX - 1;
    const toY = baseY;

    c1.send({
      type: 'move',
      routeId: 'integration-route',
      seq: 1,
      from: { x: baseX, y: baseY },
      to: { x: toX, y: toY },
    });
    const tickWithMove = await c1.waitFor(
      'tick',
      (message) => message.events.some((event) => event.type === 'moveResolved'),
      3000,
    );
    expect(tickWithMove.tick).toBeGreaterThan(0);

    c2.close();
    const disconnectedState = await c1.waitFor(
      'roomState',
      (m) => m.room.players.some((player) => player.id === joined2.playerId && !player.connected),
    );
    expect(disconnectedState.room.players.find((p) => p.id === joined2.playerId)?.connected).toBe(false);

    const c2Reconnect = await connect(url);
    c2Reconnect.send({ type: 'joinRoom', roomId, token: joined2.token });
    const rejoined = await c2Reconnect.waitFor('joined');
    expect(rejoined.playerId).toBe(joined2.playerId);
    const reconnectedGame = await c2Reconnect.waitFor('gameStarted');
    expect(reconnectedGame.preset).toBe(false);
    const reconnectSnapshot = await c2Reconnect.waitFor('snapshot');
    expect(reconnectSnapshot.view.terrain).toHaveLength(64);
  });

  it('keeps a replacement connection alive past the disconnect grace period', async () => {
    const url = await startServer({ disconnectGraceMs: 120 });
    const { c1, c2, joined2, roomId } = await startTwoPlayerMatch(url);

    const replacement = await connect(url);
    replacement.send({ type: 'joinRoom', roomId, token: joined2.token });
    const rejoined = await replacement.waitFor('joined');
    expect(rejoined.playerId).toBe(joined2.playerId);
    const snapshot = await replacement.waitFor('snapshot');
    expect(snapshot.view.terrain).toHaveLength(64);

    // The old socket closes with code 4000 after the replacement takes the seat.
    // That late close must not schedule an elimination for the new socket.
    await new Promise((resolve) => setTimeout(resolve, 240));
    expect(c1.hasBuffered('gameEnded')).toBe(false);
    replacement.send({ type: 'chat', text: 'still connected' });
    const chat = await c1.waitFor('chat', (message) => message.message.text === 'still connected');
    expect(chat.message.nickname).toBe('Beta');
    c2.close();
  });

  it('keeps an all-disconnected match recoverable until the grace period expires', async () => {
    const url = await startServer({ disconnectGraceMs: 400 });
    const { c1, c2, joined1, roomId } = await startTwoPlayerMatch(url);

    c1.close();
    c2.close();
    await new Promise((resolve) => setTimeout(resolve, 100));
    expect(bundle?.manager.getRoom(roomId)).toBeDefined();

    const replacement = await connect(url);
    replacement.send({ type: 'joinRoom', roomId, token: joined1.token });
    const rejoined = await replacement.waitFor('joined');
    expect(rejoined.playerId).toBe(joined1.playerId);
    const snapshot = await replacement.waitFor('snapshot');
    expect(snapshot.view.terrain).toHaveLength(64);
    replacement.close();
  });

  it('requires at least two players before starting a match', async () => {
    const url = await startServer();
    const host = await connect(url);
    host.send({ type: 'hello', nickname: 'Solo' });
    host.send({ type: 'createRoom', name: 'Solo Room' });
    await host.waitFor('joined');
    const roomState = await host.waitFor('roomState');
    expect(roomState.room.canStart).toBe(false);

    host.send({ type: 'startGame' });
    const error = await host.waitFor('error');
    expect(error.code).toBe('NEED_MORE_PLAYERS');
  });

  it('keeps the current room when joining another room fails', async () => {
    const url = await startServer();
    const client = await connect(url);
    client.send({ type: 'hello', nickname: 'Stay' });
    client.send({ type: 'createRoom', name: 'Original Room' });
    const joined = await client.waitFor('joined');
    await client.waitFor('roomState');

    client.send({ type: 'joinRoom', roomId: 'ZZZZ' });
    const error = await client.waitFor('error');
    expect(error.code).toBe('ROOM_NOT_FOUND');

    client.send({ type: 'chat', text: 'still in original room' });
    const chat = await client.waitFor('chat');
    expect(chat.message.text).toBe('still in original room');
    expect(joined.roomId).not.toBe('ZZZZ');
  });

  it('eliminates a player after the disconnect grace period and ends the match', async () => {
    const url = await startServer({ disconnectGraceMs: 90 });
    const { c1, c2, joined1, joined2 } = await startTwoPlayerMatch(url);

    c2.close();
    const disconnectedState = await c1.waitFor(
      'roomState',
      (message) => message.room.players.some((player) => player.id === joined2.playerId && !player.connected),
    );
    expect(disconnectedState.room.players.find((player) => player.id === joined2.playerId)?.connected).toBe(false);

    const eliminationTick = await c1.waitFor(
      'tick',
      (message) => message.events.some((event) => event.type === 'playerEliminated' && event.playerId === joined2.playerId),
      2000,
    );
    expect(eliminationTick.events.some((event) => event.type === 'playerEliminated')).toBe(true);

    const ended = await c1.waitFor('gameEnded', (message) => message.winnerId === joined1.playerId, 2000);
    expect(ended.winnerName).toBe('Alpha');
    expect(ended.reason).toBe('lastPlayerStanding');
  });

  it('keeps a waiting-room seat available during the reconnect grace period', async () => {
    const url = await startServer({ disconnectGraceMs: 300 });
    const first = await connect(url);
    first.send({ type: 'hello', nickname: 'Alpha' });
    first.send({ type: 'createRoom', name: 'Refresh Room' });
    const joined = await first.waitFor('joined');
    await first.waitFor('roomState');

    first.close();
    await new Promise((resolve) => setTimeout(resolve, 40));
    const reconnected = await connect(url);
    reconnected.send({ type: 'joinRoom', roomId: joined.roomId, token: joined.token });
    const rejoined = await reconnected.waitFor('joined');
    expect(rejoined.playerId).toBe(joined.playerId);
    const roomState = await reconnected.waitFor('roomState');
    expect(roomState.room.players).toHaveLength(1);
    expect(roomState.room.players[0]?.connected).toBe(true);
  });

  it('returns protocol errors without crashing', async () => {
    const url = await startServer();
    const client = await connect(url);
    client.send({ type: 'hello', nickname: 'Tester' });

    client.send({ type: 'ping', t: 123 });
    const pong = await client.waitFor('pong');
    expect(pong.t).toBe(123);

    (client as unknown as { ws: WebSocket }).ws.send('{broken');
    const error = await client.waitFor('error');
    expect(error.code).toBe('INVALID_MESSAGE');

    client.send({ type: 'voteStart', vote: true });
    const notInRoom = await client.waitFor('error', (m) => m.code === 'NOT_IN_ROOM');
    expect(notInRoom.message).toContain('房间');
  });

  it('publishes maps, broadcasts map lists, serves details on request, and rejects invalid maps', async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'generals-ws-maps-'));
    const file = path.join(dir, 'maps.json');
    const url = await startServer({ mapStoreFile: file });
    try {
      const publisher = await connect(url);
      const observer = await connect(url);
      publisher.send({ type: 'hello', nickname: 'Mapper' });

      const terrain = new Uint8Array(16).fill(TileType.Empty);
      terrain[0] = TileType.Base;
      terrain[15] = TileType.Base;
      terrain[5] = TileType.City;
      const armies = new Int32Array(16);
      armies[5] = 45;
      publisher.send({
        type: 'publishMap',
        name: '  对角王城  ',
        width: 4,
        height: 4,
        tiles: encodeTileGrid(terrain),
        cityArmies: encodeCityArmies(armies),
      });
      const published = await publisher.waitFor('mapPublished');
      expect(published.map).toMatchObject({ name: '对角王城', width: 4, height: 4 });
      expect(published.map.id).toMatch(/^M[A-Z0-9]{6}$/);

      const publisherList = await publisher.waitFor('mapList', (message) =>
        message.maps.some((map) => map.id === published.map.id),
      );
      const observerList = await observer.waitFor('mapList', (message) =>
        message.maps.some((map) => map.id === published.map.id),
      );
      expect(publisherList.maps).toHaveLength(1);
      expect(observerList.maps[0]).toEqual(published.map);
      expect(observer.hasBuffered('mapPublished')).toBe(false);

      observer.send({ type: 'getMap', id: published.map.id });
      const detail = await observer.waitFor('mapDetail');
      expect(detail.map).toMatchObject({ id: published.map.id, name: '对角王城', width: 4, height: 4 });
      expect(decodeTileGrid(detail.map.tiles, 16)).toEqual(terrain);
      expect(Array.from(decodeCityArmies(detail.map.cityArmies, 16)!)).toEqual(Array.from(armies));
      expect(publisher.hasBuffered('mapDetail')).toBe(false);

      observer.send({ type: 'getMap', id: 'MZZZZZZ' });
      const missing = await observer.waitFor('error', (message) => message.code === 'MAP_NOT_FOUND');
      expect(missing.message).toContain('地图');

      const badTerrain = new Uint8Array(16).fill(TileType.Mountain);
      badTerrain[0] = TileType.Empty;
      badTerrain[1] = TileType.City;
      publisher.send({
        type: 'publishMap',
        name: '太小',
        width: 4,
        height: 4,
        tiles: encodeTileGrid(badTerrain),
      });
      const invalid = await publisher.waitFor('error', (message) => message.code === 'MAP_INVALID');
      expect(invalid.message).toMatch(/可站立格/);

      observer.send({ type: 'listMaps' });
      const listing = await observer.waitFor('mapList');
      expect(listing.maps.map((map) => map.id)).toEqual([published.map.id]);

      expect(fs.existsSync(file)).toBe(true);
      expect(bundle?.manager.mapStore.get(published.map.id)?.name).toBe('对角王城');
      const httpResponse = await bundle!.app.inject({ method: 'GET', url: '/api/maps' });
      expect(httpResponse.statusCode).toBe(200);
      expect(httpResponse.json().maps.map((map: { id: string }) => map.id)).toContain(published.map.id);
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });

  it('wires host settings and map selection through websocket and starts the preset map', async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'generals-ws-settings-'));
    const file = path.join(dir, 'maps.json');
    const url = await startServer({ mapStoreFile: file });
    try {
      const c1 = await connect(url);
      const c2 = await connect(url);
      c1.send({ type: 'hello', nickname: 'Host' });
      c2.send({ type: 'hello', nickname: 'Guest' });
      c1.send({ type: 'createRoom', name: 'Configured Room' });
      const joined1 = await c1.waitFor('joined');
      const roomId = joined1.roomId;
      await c1.waitFor('roomState');
      c2.send({ type: 'joinRoom', roomId });
      await c2.waitFor('joined');
      await c2.waitFor('roomState', (message) => message.room.players.length === 2);

      c2.send({ type: 'updateRoomSettings', settings: { speed: 2 } });
      const notHost = await c2.waitFor('error', (message) => message.code === 'NOT_HOST');
      expect(notHost.message).toContain('房主');

      c1.send({ type: 'updateRoomSettings', settings: { speed: 3.5 } });
      const invalid = await c1.waitFor('error', (message) => message.code === 'INVALID_SETTING');
      expect(invalid.message).toContain('倍速');

      c1.send({
        type: 'updateRoomSettings',
        settings: { maxPlayers: 3 },
      } as unknown as ClientToServerMessage);
      const invalidCapacity = await c1.waitFor(
        'error',
        (message) => message.code === 'INVALID_SETTING',
      );
      expect(invalidCapacity.message).toContain('maxPlayers');

      c1.send({
        type: 'updateRoomSettings',
        settings: { speed: 2, width: 10, height: 11 },
      });
      const state1 = await c1.waitFor('roomState', (message) => message.room.settings.speed === 2);
      const state2 = await c2.waitFor('roomState', (message) => message.room.settings.speed === 2);
      expect(state1.room.settings).toMatchObject({ speed: 2, width: 10, height: 11 });
      expect(state1.room.settings).not.toHaveProperty('maxPlayers');
      expect(state2.room.maxPlayers).toBe(TEST_CONFIG.game.maxPlayers);
      expect(state1.room.tickMs).toBe(20);
      expect(state1.room.baseTickMs).toBe(40);
      expect(state1.room.players.every((player) => !player.voted && !player.spectating)).toBe(true);

      const width = 6;
      const height = 5;
      const terrain = new Uint8Array(width * height).fill(TileType.Empty);
      const armies = new Int32Array(width * height);
      terrain[tileIndex(0, 0, width)] = TileType.Base;
      terrain[tileIndex(5, 4, width)] = TileType.Base;
      terrain[tileIndex(2, 2, width)] = TileType.City;
      armies[tileIndex(2, 2, width)] = 44;
      terrain[tileIndex(3, 2, width)] = TileType.Ocean;
      c1.send({
        type: 'publishMap',
        name: '六乘五',
        width,
        height,
        tiles: encodeTileGrid(terrain),
        cityArmies: encodeCityArmies(armies),
      });
      const published = await c1.waitFor('mapPublished');
      await c2.waitFor('mapList', (message) => message.maps.some((map) => map.id === published.map.id));

      c2.send({ type: 'setRoomMap', mapId: published.map.id });
      await c2.waitFor('error', (message) => message.code === 'NOT_HOST');
      c1.send({ type: 'setRoomMap', mapId: published.map.id });
      const mapState = await c1.waitFor('roomState', (message) => message.room.mapId === published.map.id);
      expect(mapState.room.mapName).toBe('六乘五');
      await c2.waitFor('roomState', (message) => message.room.mapId === published.map.id);

      c1.send({ type: 'voteStart', vote: true });
      await c1.waitFor('roomState', (message) => message.room.votes.voted === 1);
      c2.send({ type: 'voteStart', vote: true });
      const started1 = await c1.waitFor('gameStarted');
      const started2 = await c2.waitFor('gameStarted');
      expect(started1).toMatchObject({ width: 6, height: 5, preset: true });
      expect(started2).toMatchObject({ width: 6, height: 5, preset: true });
      const snapshot1 = await c1.waitFor('snapshot');
      const snapshot2 = await c2.waitFor('snapshot');
      const cityIdx = tileIndex(2, 2, width);
      expect(snapshot1.view.width).toBe(6);
      expect(snapshot1.view.terrain).toHaveLength(30);
      expect(snapshot1.view.terrain[cityIdx]).toBe(TileType.City);
      expect(snapshot1.view.army[cityIdx]).toBe(44);
      expect(snapshot1.view.visible[cityIdx]).toBe(0);
      expect(snapshot2.view.army[cityIdx]).toBe(44);
      expect(snapshot1.view.terrain[tileIndex(3, 2, width)]).toBe(TileType.Ocean);

      c1.send({ type: 'updateRoomSettings', settings: { speed: 4 } });
      const locked = await c1.waitFor('error', (message) => message.code === 'ROOM_NOT_WAITING');
      expect(locked.message).toContain('对局');
      c1.send({ type: 'setRoomMap', mapId: null });
      await c1.waitFor('error', (message) => message.code === 'ROOM_NOT_WAITING');
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });

  it('accepts valid messages above the old 16KiB payload limit', async () => {
    const url = await startServer();
    const client = await connect(url);
    const ws = (client as unknown as { ws: WebSocket }).ws;
    ws.send(JSON.stringify({ type: 'ping', t: 9876, padding: 'x'.repeat(20_000) }));
    const pong = await client.waitFor('pong', (message) => message.t === 9876);
    expect(pong.t).toBe(9876);
  });

  it('broadcasts auto-start MAP_TOO_SMALL to all three players, rolls back, and allows a retry', async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'generals-ws-startfail-'));
    const file = path.join(dir, 'maps.json');
    const url = await startServer({ mapStoreFile: file });
    try {
      const c1 = await connect(url);
      const c2 = await connect(url);
      const c3 = await connect(url);
      c1.send({ type: 'hello', nickname: 'Host' });
      c2.send({ type: 'hello', nickname: 'Guest2' });
      c3.send({ type: 'hello', nickname: 'Guest3' });
      c1.send({ type: 'createRoom', name: 'Failure Room' });
      const joined1 = await c1.waitFor('joined');
      const roomId = joined1.roomId;
      await c1.waitFor('roomState');
      c2.send({ type: 'joinRoom', roomId });
      await c2.waitFor('joined');
      await c2.waitFor('roomState', (message) => message.room.players.length === 2);
      c3.send({ type: 'joinRoom', roomId });
      await c3.waitFor('joined');
      await c3.waitFor('roomState', (message) => message.room.players.length === 3);

      const terrain = new Uint8Array(16).fill(TileType.Mountain);
      terrain[0] = TileType.Base;
      terrain[1] = TileType.Empty;
      c1.send({
        type: 'publishMap',
        name: '三缺一',
        width: 4,
        height: 4,
        tiles: encodeTileGrid(terrain),
      });
      const published = await c1.waitFor('mapPublished');
      await c2.waitFor('mapList', (message) => message.maps.some((map) => map.id === published.map.id));
      await c3.waitFor('mapList', (message) => message.maps.some((map) => map.id === published.map.id));
      c1.send({ type: 'setRoomMap', mapId: published.map.id });
      await c1.waitFor('roomState', (message) => message.room.mapId === published.map.id);
      await c2.waitFor('roomState', (message) => message.room.mapId === published.map.id);
      await c3.waitFor('roomState', (message) => message.room.mapId === published.map.id);

      c1.send({ type: 'voteStart', vote: true });
      await c1.waitFor('roomState', (message) => message.room.votes.voted === 1);
      c2.send({ type: 'voteStart', vote: true });
      await c1.waitFor('roomState', (message) => message.room.votes.voted === 2);
      c3.send({ type: 'voteStart', vote: true });
      const error1 = await c1.waitFor('error', (message) => message.code === 'MAP_TOO_SMALL');
      const error2 = await c2.waitFor('error', (message) => message.code === 'MAP_TOO_SMALL');
      const error3 = await c3.waitFor('error', (message) => message.code === 'MAP_TOO_SMALL');
      for (const error of [error1, error2, error3]) {
        expect(error.message).toMatch(/可站立格不足/);
      }
      await c1.waitFor(
        'roomState',
        (message) =>
          message.room.phase === 'waiting' &&
          message.room.votes.voted === 0 &&
          message.room.canStart === false,
      );
      await c2.waitFor(
        'roomState',
        (message) =>
          message.room.phase === 'waiting' &&
          message.room.votes.voted === 0 &&
          message.room.canStart === false,
      );
      await c3.waitFor(
        'roomState',
        (message) =>
          message.room.phase === 'waiting' &&
          message.room.votes.voted === 0 &&
          message.room.canStart === false,
      );
      // The caller's thrown RoomError was already broadcast by the room, so
      // wsServer must not send a second error toast to that socket.
      await new Promise((resolve) => setTimeout(resolve, 30));
      expect(c1.hasBuffered('error')).toBe(false);
      expect(c2.hasBuffered('error')).toBe(false);
      expect(c3.hasBuffered('error')).toBe(false);
      expect(c1.hasBuffered('gameStarted')).toBe(false);
      expect(c2.hasBuffered('gameStarted')).toBe(false);
      expect(c3.hasBuffered('gameStarted')).toBe(false);

      // Change the settings and clear the bad map; voting again starts normally.
      c1.send({ type: 'setRoomMap', mapId: null });
      c1.send({ type: 'updateRoomSettings', settings: { width: 16, height: 16 } });
      for (const client of [c1, c2, c3]) {
        await client.waitFor(
          'roomState',
          (message) =>
            message.room.settings.width === 16 &&
            message.room.mapId === null,
        );
      }
      c1.send({ type: 'voteStart', vote: true });
      c2.send({ type: 'voteStart', vote: true });
      c3.send({ type: 'voteStart', vote: true });
      const started1 = await c1.waitFor('gameStarted');
      const started2 = await c2.waitFor('gameStarted');
      const started3 = await c3.waitFor('gameStarted');
      expect([started1.width, started2.width, started3.width]).toEqual([16, 16, 16]);
      expect([started1.preset, started2.preset, started3.preset]).toEqual([false, false, false]);
      await c1.waitFor('snapshot');
      await c2.waitFor('snapshot');
      await c3.waitFor('snapshot');
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });

  it('rejects a duplicate map name, accepts a renamed upload, and persists both maps', async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'generals-ws-mapname-'));
    const file = path.join(dir, 'maps.json');
    const url = await startServer({ mapStoreFile: file });
    try {
      const client = await connect(url);
      client.send({ type: 'hello', nickname: 'Mapper' });
      const terrain = new Uint8Array(16).fill(TileType.Empty);
      terrain[0] = TileType.Base;
      terrain[1] = TileType.Base;
      const base = { type: 'publishMap' as const, width: 4, height: 4, tiles: encodeTileGrid(terrain) };

      client.send({ ...base, name: '  同名图  ' });
      const first = await client.waitFor('mapPublished');
      expect(first.map.name).toBe('同名图');
      await client.waitFor('mapList', (message) => message.maps.some((map) => map.id === first.map.id));

      client.send({ ...base, name: '同名图' });
      const error = await client.waitFor('error', (message) => message.code === 'MAP_NAME_TAKEN');
      expect(error.message).toBe('已有同名地图，请换个名称后再发布');
      expect(bundle?.manager.mapStore.list()).toHaveLength(1);

      client.send({ ...base, name: '同名图·改' });
      const second = await client.waitFor('mapPublished');
      expect(second.map.id).not.toBe(first.map.id);
      expect(second.map.name).toBe('同名图·改');
      await client.waitFor('mapList', (message) => message.maps.some((map) => map.id === second.map.id));
      expect(bundle?.manager.mapStore.list()).toHaveLength(2);

      const reloaded = new MapStore(file);
      expect(reloaded.list()).toHaveLength(2);
      expect(reloaded.list().map((map) => map.name).sort()).toEqual(['同名图', '同名图·改'].sort());
      client.send({ type: 'listMaps' });
      const list = await client.waitFor('mapList');
      expect(list.maps).toHaveLength(2);
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });

  it('forwards split moves through websocket and keeps ordinary moves unchanged', async () => {
    const url = await startServer({
      game: { ...TEST_CONFIG.game, tickMs: 60_000, startingArmy: 9 },
    });
    const { c1, c2, joined1, joined2, roomId } = await startTwoPlayerMatch(url);
    const room = bundle!.manager.getRoom(roomId)!;
    const game = (room as unknown as { game: GameState | null }).game;
    if (!game) throw new Error('Missing authoritative game');

    const findMove = (playerId: number, used: Set<string>) => {
      for (let y = 0; y < game.height; y += 1) {
        for (let x = 0; x < game.width; x += 1) {
          const idx = tileIndex(x, y, game.width);
          if (game.terrain[idx] !== TileType.Base || game.owner[idx] !== playerId) continue;
          for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]] as const) {
            const tx = x + dx;
            const ty = y + dy;
            if (tx < 0 || ty < 0 || tx >= game.width || ty >= game.height) continue;
            const targetIdx = tileIndex(tx, ty, game.width);
            const key = `${tx},${ty}`;
            if (game.owner[targetIdx] !== 0 || game.terrain[targetIdx] !== TileType.Empty) continue;
            if (used.has(key)) continue;
            used.add(key);
            return { from: { x, y }, to: { x: tx, y: ty } };
          }
        }
      }
      throw new Error(`No empty target for player ${playerId}`);
    };
    const used = new Set<string>();
    const firstMove = findMove(joined1.playerId, used);
    const secondMove = findMove(joined2.playerId, used);

    c1.send({ type: 'move', routeId: 'split-route', seq: 1, ...firstMove, split: true });
    c2.send({ type: 'move', routeId: 'normal-route', seq: 1, ...secondMove });
    const waitQueued = async (playerId: number) => {
      for (let attempt = 0; attempt < 200; attempt += 1) {
        if ((room.players.get(playerId)?.pendingMoves.length ?? 0) > 0) return;
        await new Promise((resolve) => setTimeout(resolve, 5));
      }
      throw new Error(`Move was not queued for player ${playerId}`);
    };
    await Promise.all([waitQueued(joined1.playerId), waitQueued(joined2.playerId)]);
    (room as unknown as { tick(): void }).tick();

    const firstTick = await c1.waitFor(
      'tick',
      (message) => message.events.some(
        (event) => event.type === 'moveResolved' && event.playerId === joined1.playerId,
      ),
    );
    const secondTick = await c2.waitFor(
      'tick',
      (message) => message.events.some(
        (event) => event.type === 'moveResolved' && event.playerId === joined2.playerId,
      ),
    );
    expect(
      firstTick.events.find(
        (event) => event.type === 'moveResolved' && event.playerId === joined1.playerId,
      ),
    ).toMatchObject({ troopsMoved: 5, targetArmy: 5, result: 'captured' });
    expect(
      secondTick.events.find(
        (event) => event.type === 'moveResolved' && event.playerId === joined2.playerId,
      ),
    ).toMatchObject({ troopsMoved: 9, targetArmy: 9, result: 'captured' });
    expect(
      firstTick.diffs.find(
        (diff) => diff.x === firstMove.from.x && diff.y === firstMove.from.y,
      )?.army,
    ).toBe(5);
    expect(
      firstTick.diffs.find((diff) => diff.x === firstMove.to.x && diff.y === firstMove.to.y)?.army,
    ).toBe(5);
    expect(
      secondTick.diffs.find(
        (diff) => diff.x === secondMove.from.x && diff.y === secondMove.from.y,
      )?.army,
    ).toBe(1);
    expect(
      secondTick.diffs.find((diff) => diff.x === secondMove.to.x && diff.y === secondMove.to.y)?.army,
    ).toBe(9);
  });

  it('deletes maps via websocket and HTTP, broadcasts lists, and clears waiting room selection', async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'generals-ws-delete-'));
    const file = path.join(dir, 'maps.json');
    const url = await startServer({ mapStoreFile: file });
    try {
      const publisher = await connect(url);
      const host = await connect(url);
      publisher.send({ type: 'hello', nickname: 'Observer' });
      host.send({ type: 'hello', nickname: 'Host' });

      const terrain = new Uint8Array(16).fill(TileType.Empty);
      terrain[0] = TileType.Base;
      terrain[1] = TileType.Base;
      const tiles = encodeTileGrid(terrain);
      publisher.send({ type: 'publishMap', name: '地图甲', width: 4, height: 4, tiles });
      const mapA = await publisher.waitFor('mapPublished');
      publisher.send({ type: 'publishMap', name: '地图乙', width: 4, height: 4, tiles });
      const mapB = await publisher.waitFor('mapPublished');

      const detailResponse = await bundle!.app.inject({
        method: 'GET',
        url: `/api/maps/${mapA.map.id}`,
      });
      expect(detailResponse.statusCode).toBe(200);
      expect(detailResponse.json()).toMatchObject({
        id: mapA.map.id,
        name: '地图甲',
        width: 4,
        height: 4,
        tiles,
      });

      host.send({ type: 'createRoom', name: 'Delete Room' });
      const joined = await host.waitFor('joined');
      await host.waitFor('roomState');
      host.send({ type: 'setRoomMap', mapId: mapA.map.id });
      await host.waitFor('roomState', (message) => message.room.mapId === mapA.map.id);
      await publisher.waitFor(
        'roomList',
        (message) => message.rooms.some((room) => room.id === joined.roomId && room.mapName === '地图甲'),
      );
      host.send({ type: 'voteStart', vote: true });
      await host.waitFor('roomState', (message) => message.room.votes.voted === 1);

      publisher.clearBuffered('roomList');
      publisher.clearBuffered('mapList');
      host.clearBuffered('roomState');
      publisher.send({ type: 'deleteMap', id: mapA.map.id });

      const listAfterWs = await publisher.waitFor(
        'mapList',
        (message) => !message.maps.some((entry) => entry.id === mapA.map.id),
      );
      expect(listAfterWs.maps.map((entry) => entry.id)).toEqual([mapB.map.id]);
      const cleared = await host.waitFor(
        'roomState',
        (message) => message.room.mapId === null && message.room.mapName === null,
      );
      expect(cleared.room.votes.voted).toBe(0);
      await publisher.waitFor(
        'roomList',
        (message) => message.rooms.some((room) => room.id === joined.roomId && room.mapName === null),
      );
      expect(
        (await bundle!.app.inject({ method: 'GET', url: `/api/maps/${mapA.map.id}` })).statusCode,
      ).toBe(404);
      expect(
        (await bundle!.app.inject({ method: 'DELETE', url: `/api/maps/${mapA.map.id}` })).statusCode,
      ).toBe(404);
      expect(new MapStore(file).list().map((entry) => entry.id)).toEqual([mapB.map.id]);

      publisher.clearBuffered('mapList');
      const deleted = await bundle!.app.inject({ method: 'DELETE', url: `/api/maps/${mapB.map.id}` });
      expect(deleted.statusCode).toBe(200);
      expect(deleted.json()).toEqual({ ok: true });
      const listAfterHttp = await publisher.waitFor('mapList', (message) => message.maps.length === 0);
      expect(listAfterHttp.maps).toEqual([]);
      expect(bundle!.manager.mapStore.list()).toEqual([]);
      expect(new MapStore(file).list()).toEqual([]);

      const missing = await bundle!.app.inject({ method: 'GET', url: '/api/maps/MZZZZZZ' });
      expect(missing.statusCode).toBe(404);
      expect(missing.json()).toMatchObject({ code: 'MAP_NOT_FOUND' });
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });
});
