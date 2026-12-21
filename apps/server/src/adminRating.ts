import type { PublicUser } from './persistence/index.js';
import { Persistence, roundRating } from './persistence/index.js';
import {
  resolveAdminInviteDatabaseFile,
  type AdminInviteCliOptions,
} from './adminInvite.js';

export const SET_RATING_FLAG = '--set-rating';

export interface SetRatingCliOptions extends AdminInviteCliOptions {
  username: string;
  rating: number;
}

/** Parse `--set-rating <username> <rating>` from process command-line args. */
export function parseSetRatingArgs(argv: readonly string[]): { username: string; rating: number } {
  const index = argv.indexOf(SET_RATING_FLAG);
  if (index < 0) {
    throw new Error(`缺少 ${SET_RATING_FLAG}`);
  }
  const usage = `用法：node apps/server/dist/index.js ${SET_RATING_FLAG} <用户名> <rating>`;
  const username = argv[index + 1];
  const rawRating = argv[index + 2];
  if (!username || rawRating === undefined || rawRating.trim() === '') {
    throw new Error(usage);
  }
  const rating = Number(rawRating);
  if (!Number.isFinite(rating) || rating < 0) {
    throw new Error('rating 必须是大于等于 0 的有限数字');
  }
  if (!Number.isFinite(roundRating(rating)) || roundRating(rating) < 0) {
    throw new Error('rating 超出可保存范围');
  }
  return { username, rating };
}

/**
 * Operations-only manual rating override for an existing non-banned account.
 * The CLI writes the same rounded rating the service stores and never touches
 * sessions. Use `--ban-user` for the banned -1 sentinel instead.
 */
export function runSetRatingCli(options: SetRatingCliOptions): PublicUser {
  if (typeof options.rating !== 'number' || !Number.isFinite(options.rating) || options.rating < 0) {
    throw new Error('rating 必须是大于等于 0 的有限数字');
  }
  if (!Number.isFinite(roundRating(options.rating)) || roundRating(options.rating) < 0) {
    throw new Error('rating 超出可保存范围');
  }
  const databaseFile = resolveAdminInviteDatabaseFile(options.env, options.cwd);
  const persistence = new Persistence(databaseFile);
  try {
    const user = persistence.getUserByUsername(options.username);
    if (!user) {
      throw new Error(`用户不存在：${options.username}`);
    }
    const updated = persistence.setUserRating(user.id, options.rating);
    const displayed = Number(updated.rating.toFixed(4)).toString();
    (options.stdout ?? process.stdout).write(
      `已将用户 ${updated.username} 的 rating 设为 ${displayed}\n`,
    );
    return updated;
  } finally {
    persistence.close();
  }
}
