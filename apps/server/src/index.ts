import { createApp } from './app.js';
import { loadServerConfig } from './config.js';
import {
  GENERATE_ADMIN_INVITE_FLAG,
  runGenerateAdminInviteCli,
} from './adminInvite.js';
import { BAN_USER_FLAG, parseBanUserArg, runBanUserCli } from './adminBan.js';
import { SET_RATING_FLAG, parseSetRatingArgs, runSetRatingCli } from './adminRating.js';

// Operations-only command for the self-contained runtime image. This path is
// intentionally unavailable through HTTP/WebSocket; admins cannot mint admin
// invites from the browser. Handle it before validating unrelated server
// settings so an operations shell does not need a full game configuration.
if (process.argv.includes(GENERATE_ADMIN_INVITE_FLAG)) {
  try {
    runGenerateAdminInviteCli({ env: process.env, cwd: process.cwd() });
    process.exit(0);
  } catch (error) {
    console.error(error instanceof Error ? error.message : String(error));
    process.exit(1);
  }
}

if (process.argv.includes(BAN_USER_FLAG)) {
  try {
    runBanUserCli({
      username: parseBanUserArg(process.argv.slice(2)),
      env: process.env,
      cwd: process.cwd(),
    });
    process.exit(0);
  } catch (error) {
    console.error(error instanceof Error ? error.message : String(error));
    process.exit(1);
  }
}

if (process.argv.includes(SET_RATING_FLAG)) {
  try {
    const { username, rating } = parseSetRatingArgs(process.argv.slice(2));
    runSetRatingCli({
      username,
      rating,
      env: process.env,
      cwd: process.cwd(),
    });
    process.exit(0);
  } catch (error) {
    console.error(error instanceof Error ? error.message : String(error));
    process.exit(1);
  }
}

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
