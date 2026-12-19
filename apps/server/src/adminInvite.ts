import path from 'node:path';
import { Persistence } from './persistence/index.js';

export const GENERATE_ADMIN_INVITE_FLAG = '--generate-admin-invite';

export interface AdminInviteCliOptions {
  env?: NodeJS.ProcessEnv;
  cwd?: string;
  stdout?: Pick<NodeJS.WriteStream, 'write'>;
}

/**
 * Resolve the SQLite path used by the operations-only admin invite command.
 * Kept separate from generateAdminInvite so index.ts can wire the CLI flag
 * without making module import perform filesystem or database work.
 */
export function resolveAdminInviteDatabaseFile(
  env: NodeJS.ProcessEnv = process.env,
  cwd: string = process.cwd(),
): string {
  const configured = env.DATABASE_FILE?.trim();
  if (!configured) return path.resolve(cwd, 'data/generals.db');
  if (configured === ':memory:') {
    throw new Error('生成管理员邀请码必须使用持久化 DATABASE_FILE，不能是 :memory:');
  }
  return path.resolve(cwd, configured);
}

/**
 * Operations-only helper: create one single-use ADM-XXXXXXXX code in the
 * configured persistence database and return it. There is intentionally no
 * HTTP/WebSocket route that calls this function or Persistence.createAdminInviteCode.
 */
export function generateAdminInvite(databaseFile: string): string {
  if (typeof databaseFile !== 'string' || databaseFile.trim() === '') {
    throw new Error('DATABASE_FILE 路径不能为空');
  }
  if (databaseFile.trim() === ':memory:') {
    throw new Error('生成管理员邀请码必须使用持久化 DATABASE_FILE，不能是 :memory:');
  }
  const persistence = new Persistence(databaseFile);
  try {
    return persistence.createAdminInviteCode().code;
  } finally {
    persistence.close();
  }
}

/**
 * CLI-friendly wrapper for dist/index.js: resolves DATABASE_FILE, creates the
 * code, writes exactly one line to stdout, and returns the code for tests.
 */
export function runGenerateAdminInviteCli(options: AdminInviteCliOptions = {}): string {
  const databaseFile = resolveAdminInviteDatabaseFile(options.env, options.cwd);
  const code = generateAdminInvite(databaseFile);
  (options.stdout ?? process.stdout).write(`${code}\n`);
  return code;
}
