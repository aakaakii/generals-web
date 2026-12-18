import fs from 'node:fs';
import Fastify, { type FastifyInstance } from 'fastify';
import fastifyStatic from '@fastify/static';
import { MapStore, MapStoreError } from './mapStore.js';
import { RoomManager } from './roomManager.js';
import { GameWsServer } from './wsServer.js';
import type { ServerConfig } from './config.js';
import { PROTOCOL_VERSION } from '@generals/protocol';

export interface CreateAppOptions {
  config: ServerConfig;
  webDistDir?: string | null;
}

export interface AppBundle {
  app: FastifyInstance;
  manager: RoomManager;
  wsServer: GameWsServer;
  close: () => Promise<void>;
}

export function createApp(options: CreateAppOptions): AppBundle {
  const app = Fastify({ logger: false });
  const mapStore = new MapStore(options.config.mapStoreFile);
  const manager = new RoomManager(
    options.config.game,
    options.config.disconnectGraceMs,
    mapStore,
  );
  const wsServer = new GameWsServer(app.server, manager);
  manager.onRoomsChanged = () => wsServer.sendRoomListToAll();

  app.get('/healthz', async () => ({
    ok: true,
    rooms: manager.listRooms().length,
    protocolVersion: PROTOCOL_VERSION,
  }));

  app.get('/api/rooms', async () => ({
    rooms: manager.listRooms(),
  }));

  app.get('/api/maps', async () => ({
    maps: mapStore.list(),
  }));

  app.get<{ Params: { id: string } }>('/api/maps/:id', async (request, reply) => {
    const map = mapStore.get(request.params.id);
    if (!map) {
      return reply.code(404).send({ code: 'MAP_NOT_FOUND', message: '地图不存在或已失效' });
    }
    return map;
  });

  app.delete<{ Params: { id: string } }>('/api/maps/:id', async (request, reply) => {
    try {
      manager.deleteMap(request.params.id);
    } catch (error) {
      if (error instanceof MapStoreError) {
        return reply.code(error.code === 'MAP_NOT_FOUND' ? 404 : 400).send({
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
    close: async () => {
      wsServer.close();
      manager.destroyAll();
      await app.close();
    },
  };
}
