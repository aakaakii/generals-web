import type { PublicUser } from './persistence/index.js';
import { Persistence } from './persistence/index.js';
import {
  resolveAdminInviteDatabaseFile,
  type AdminInviteCliOptions,
} from './adminInvite.js';

export const BAN_USER_FLAG = '--ban-user';

export interface BanUserCliOptions extends AdminInviteCliOptions {
  username: string;
}

/** Parse `--ban-user <username>` from the process command-line arguments. */
export function parseBanUserArg(argv: readonly string[]): string {
  const index = argv.indexOf(BAN_USER_FLAG);
  if (index < 0) {
    throw new Error(`缺少 ${BAN_USER_FLAG}`);
  }
  const username = argv[index + 1];
  if (!username) {
    throw new Error(`用法：node apps/server/dist/index.js ${BAN_USER_FLAG} <用户名>`);
  }
  return username;
}

/**
 * Operations-only ban command. It uses the same atomic persistence path as
 * the admin HTTP endpoint: set banned=1 and rating=-1, revoke every session.
 * A running server still rejects future sockets/requests; its heartbeat also
 * notices the banned flag and closes already-open sockets.
 */
export function runBanUserCli(options: BanUserCliOptions): PublicUser {
  const databaseFile = resolveAdminInviteDatabaseFile(options.env, options.cwd);
  const persistence = new Persistence(databaseFile);
  try {
    const user = persistence.getUserByUsername(options.username);
    if (!user) {
      throw new Error(`用户不存在：${options.username}`);
    }
    const banned = persistence.banUser(user.id);
    (options.stdout ?? process.stdout).write(
      `已封禁用户 ${banned.username}（rating -1，现有会话已撤销）\n`,
    );
    return banned;
  } finally {
    persistence.close();
  }
}
