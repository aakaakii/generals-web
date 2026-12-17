import { createApp } from './app.js';
import { loadServerConfig } from './config.js';

let config: ReturnType<typeof loadServerConfig>;
try {
  config = loadServerConfig();
} catch (error) {
  console.error('Invalid server configuration:', error instanceof Error ? error.message : error);
  process.exit(1);
}
const bundle = createApp({ config });

try {
  await bundle.app.listen({ port: config.port, host: config.host });
  console.log(`Generals web server listening on http://localhost:${config.port}`);
  console.log(`WebSocket endpoint: ws://localhost:${config.port}/ws`);
} catch (error) {
  console.error('Failed to start server', error);
  process.exit(1);
}

let closing = false;
const shutdown = async () => {
  if (closing) return;
  closing = true;
  await bundle.close();
  process.exit(0);
};

process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);
