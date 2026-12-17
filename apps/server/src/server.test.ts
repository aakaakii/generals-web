import type { AddressInfo } from 'node:net';
import { afterEach, describe, expect, it } from 'vitest';
import { WebSocket } from 'ws';
import { DEFAULT_GAME_CONFIG, TileType } from '@generals/game-core';
import type { ClientToServerMessage, ServerToClientMessage } from '@generals/protocol';
import { createApp, type AppBundle } from './app.js';
import type { ServerConfig } from './config.js';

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

  close(): void {
    this.ws.close();
  }
}

const TEST_CONFIG: ServerConfig = {
  host: '127.0.0.1',
  port: 0,
  webDistDir: null,
  disconnectGraceMs: 1000,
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
});
