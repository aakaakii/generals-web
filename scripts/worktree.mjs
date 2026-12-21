#!/usr/bin/env node
/**
 * Isolated worker worktrees.
 *
 *   pnpm worktree:new <name> [--base HEAD] [--branch worker/<name>]
 *   pnpm worktree:list
 *   pnpm worktree:remove <name> [--force]
 *
 * A worker edits and commits inside `.worktrees/<name>`; the main thread only
 * cherry-picks the returned commit. Worktrees and their branch are local.
 */
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const ROOT = path.resolve(__dirname, '..');
const NAME_RE = /^[a-z0-9][a-z0-9-]*$/;

const HELP = `Usage:
  pnpm worktree:new <name> [--base <ref>] [--branch <branch>]
  pnpm worktree:list
  pnpm worktree:remove <name> [--force]

Workers live under .worktrees/<name>. Commit inside the worktree and return the
commit hash; the main thread cherry-picks it. Worktrees and branches are local
and are never pushed by this helper.
`;

function git(args, inherit = false) {
  return spawnSync('git', args, {
    cwd: ROOT,
    encoding: 'utf8',
    stdio: inherit ? 'inherit' : 'pipe',
  });
}

function fail(message) {
  console.error(`[worktree] ${message}`);
  process.exitCode = 1;
}

function parseFlags(args) {
  const flags = {};
  for (let index = 0; index < args.length; index += 1) {
    const arg = args[index];
    if (arg === '--base' || arg === '--branch') {
      const value = args[++index];
      if (!value) throw new Error(`${arg} needs a value`);
      flags[arg.slice(2)] = value;
    } else if (arg === '--force') {
      flags.force = true;
    } else {
      throw new Error(`Unknown option: ${arg}`);
    }
  }
  return flags;
}

function targetFor(name) {
  return path.join(ROOT, '.worktrees', name);
}

function newWorktree(name, rest) {
  if (!name || !NAME_RE.test(name)) {
    fail('name must match [a-z0-9][a-z0-9-]*');
    return;
  }
  const flags = parseFlags(rest);
  const base = flags.base ?? 'HEAD';
  const branch = flags.branch ?? `worker/${name}`;
  const target = targetFor(name);
  if (existsSync(target)) {
    fail(`worktree already exists: ${target}`);
    return;
  }
  mkdirSync(path.dirname(target), { recursive: true });
  const result = git(['worktree', 'add', '-b', branch, target, base], true);
  if (result.status !== 0) {
    fail(`git worktree add failed with exit ${result.status ?? 1}`);
    return;
  }
  console.log(`[worktree] ${name} -> ${target}`);
  console.log(`[worktree] branch ${branch} from ${base}`);
  console.log('[worktree] work, test, commit, then return the commit hash to the main thread');
}

function removeWorktree(name, rest) {
  if (!name || !NAME_RE.test(name)) {
    fail('name must match [a-z0-9][a-z0-9-]*');
    return;
  }
  const flags = parseFlags(rest);
  const target = targetFor(name);
  if (!existsSync(target)) {
    fail(`worktree not found: ${target}`);
    return;
  }
  const args = ['worktree', 'remove'];
  if (flags.force) args.push('--force');
  args.push(target);
  const result = git(args, true);
  if (result.status !== 0) {
    fail(`git worktree remove failed with exit ${result.status ?? 1}`);
    return;
  }
  console.log(`[worktree] removed ${target}; branch worker/${name} (if any) was left in place`);
}

const argv = process.argv.slice(2);
const [command, name, ...rest] = argv;

try {
  if (!command || command === '--help' || command === '-h' || command === 'help') {
    console.log(HELP);
  } else if (command === 'list') {
    const result = git(['worktree', 'list'], true);
    if (result.status !== 0) fail(`git worktree list failed with exit ${result.status ?? 1}`);
  } else if (command === 'new') {
    newWorktree(name, rest);
  } else if (command === 'remove') {
    removeWorktree(name, rest);
  } else {
    console.error(`[worktree] Unknown command: ${command}`);
    console.error(HELP);
    process.exitCode = 1;
  }
} catch (error) {
  fail(error.message);
}
