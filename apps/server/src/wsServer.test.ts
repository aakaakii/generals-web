import http from 'node:http';
import type { AddressInfo } from 'node:net';
import { describe, expect, it } from 'vitest';
import { WebSocket } from 'ws';
import { DEFAULT_GAME_CONFIG, TileType } from '@generals/game-core';
import {
  encodeTileGrid,
  type ClientToServerMessage,
  type ServerToClientMessage,
} from '@generals/protocol';
import { MapStore } from './mapStore.js';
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

  static async connect(url: string): Promise<WsProbe> {
    const ws = new WebSocket(url);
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
    timeoutMs = 1500,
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

describe('websocket map deletion', () => {
  it('handles deleteMap, broadcasts mapList, and clears a waiting room selection', async () => {
    const mapStore = new MapStore(null);
    const terrain = new Uint8Array(16).fill(TileType.Empty);
    terrain[0] = TileType.Base;
    terrain[1] = TileType.Base;
    const map = mapStore.publish({
      name: '删除测试图',
      width: 4,
      height: 4,
      tiles: encodeTileGrid(terrain),
    });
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
      1000,
      mapStore,
    );
    const httpServer = http.createServer();
    const wsServer = new GameWsServer(httpServer, manager);
    manager.onRoomsChanged = () => wsServer.sendRoomListToAll();
    await new Promise<void>((resolve) => httpServer.listen(0, '127.0.0.1', resolve));
    const port = (httpServer.address() as AddressInfo).port;
    const url = `ws://127.0.0.1:${port}/ws`;
    const host = await WsProbe.connect(url);
    const observer = await WsProbe.connect(url);

    try {
      await host.waitFor('welcome');
      await observer.waitFor('welcome');
      host.send({ type: 'hello', nickname: 'Host' });
      host.send({ type: 'createRoom', name: 'Delete Map Room' });
      const joined = await host.waitFor('joined');
      await host.waitFor('roomState');
      host.send({ type: 'setRoomMap', mapId: map.id });
      const selected = await host.waitFor('roomState', (message) => message.room.mapId === map.id);
      expect(selected.room.mapName).toBe('删除测试图');
      host.send({ type: 'voteStart', vote: true });
      await host.waitFor('roomState', (message) => message.room.votes.voted === 1);
      await observer.waitFor(
        'roomList',
        (message) =>
          message.rooms.some((room) => room.id === joined.roomId && room.mapName === '删除测试图'),
      );

      observer.send({ type: 'deleteMap', id: map.id });

      const mapList = await observer.waitFor(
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
      await observer.waitFor(
        'roomList',
        (message) =>
          message.rooms.some((room) => room.id === joined.roomId && room.mapName === null),
      );

      observer.send({ type: 'deleteMap', id: 'MZZZZZZ' });
      const missing = await observer.waitFor('error', (message) => message.code === 'MAP_NOT_FOUND');
      expect(missing.message).toContain('地图');
    } finally {
      host.close();
      observer.close();
      wsServer.close();
      manager.destroyAll();
      await new Promise<void>((resolve) => httpServer.close(() => resolve()));
    }
  });
});

describe('websocket list broadcast dedupe', () => {
  it('sends one identical room/map list broadcast until the payload changes', async () => {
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
      1000,
      mapStore,
    );
    const httpServer = http.createServer();
    const wsServer = new GameWsServer(httpServer, manager);
    await new Promise<void>((resolve) => httpServer.listen(0, '127.0.0.1', resolve));
    const port = (httpServer.address() as AddressInfo).port;
    const url = `ws://127.0.0.1:${port}/ws`;
    const first = await WsProbe.connect(url);
    const second = await WsProbe.connect(url);
    try {
      await first.waitFor('welcome');
      await first.waitFor('roomList');
      await second.waitFor('welcome');
      await second.waitFor('roomList');
      first.clear();
      second.clear();

      wsServer.sendRoomListToAll();
      wsServer.sendRoomListToAll();
      wsServer.sendMapListToAll();
      wsServer.sendMapListToAll();
      await new Promise<void>((resolve) => setTimeout(resolve, 50));
      expect(first.count('roomList')).toBe(1);
      expect(second.count('roomList')).toBe(1);
      expect(first.count('mapList')).toBe(1);
      expect(second.count('mapList')).toBe(1);

      first.clear();
      second.clear();
      wsServer.sendRoomListToAll();
      wsServer.sendMapListToAll();
      await new Promise<void>((resolve) => setTimeout(resolve, 50));
      expect(first.count('roomList')).toBe(0);
      expect(second.count('roomList')).toBe(0);
      expect(first.count('mapList')).toBe(0);
      expect(second.count('mapList')).toBe(0);
    } finally {
      first.close();
      second.close();
      wsServer.close();
      manager.destroyAll();
      await new Promise<void>((resolve) => httpServer.close(() => resolve()));
    }
  });
});
