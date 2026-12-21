#!/usr/bin/env node
/**
 * Three-tier verification gate.
 *
 *   fast       typecheck + affected tests (sibling test files, package fallback)
 *   milestone  typecheck + full test suite + production build
 *   release    milestone + real-browser E2E + hardware perf (+ optional capture)
 *
 * A successful gate on a clean working tree is cached under `.verify/cache`,
 * keyed by HEAD + mode + options. Dirty trees never use or write the cache.
 * Every run writes a compact JSON report under `.verify/reports` and updates
 * `.verify/last-<mode>.json`.
 */
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
export const ROOT = path.resolve(__dirname, '..');

const VERIFY_DIR = path.join(ROOT, '.verify');
const CACHE_DIR = path.join(VERIFY_DIR, 'cache');
const REPORT_DIR = path.join(VERIFY_DIR, 'reports');
const TMP_DIR = path.join(VERIFY_DIR, 'tmp');
const CACHE_VERSION = 1;
const MODES = new Set(['fast', 'milestone', 'release']);
const TEST_FILE_RE = /\.(?:test|spec)\.(?:[cm]?[jt]sx?)$/;
const TEST_SUFFIXES = ['.test.ts', '.test.tsx', '.test.js', '.test.jsx', '.test.mjs', '.test.cjs'];
const ROOT_CONFIG_RE = /^(?:package\.json|pnpm-lock\.yaml|pnpm-workspace\.yaml|tsconfig\.base\.json)$/;

const HELP = `Usage:
  pnpm verify:fast [-- --tests <a,b>] [-- --all] [-- --no-cache] [-- --dry-run]
  pnpm verify:milestone [-- --no-cache] [-- --dry-run]
  pnpm verify:release [-- --capture <script>] [-- --no-cache] [-- --dry-run]

Modes:
  fast       typecheck + affected tests. --tests forces repo-relative test paths;
             --all runs the full root test suite instead.
  milestone  typecheck + full test suite + production build.
  release    milestone + real-browser E2E + perf-128 + optional visual capture.
             --capture runs a round-specific screenshot script (ignored directory).

Caching:
  Only a clean tree is cached. A successful run is reused for the same HEAD,
  mode and options. Use --no-cache to force execution.

Reports:
  .verify/last-<mode>.json and .verify/reports/<mode>-<timestamp>.json
  .verify/ is disposable and ignored by git.

Examples:
  pnpm verify:fast -- --tests apps/web/src/components/ratingColors.test.ts
  pnpm verify:milestone
  pnpm verify:release -- --capture .review-tools/round13/capture.mjs
`;

function readJson(file) {
  return JSON.parse(readFileSync(file, 'utf8'));
}

function writeJson(file, value) {
  mkdirSync(path.dirname(file), { recursive: true });
  writeFileSync(file, `${JSON.stringify(value, null, 2)}\n`, 'utf8');
}

function git(args) {
  return spawnSync('git', args, { cwd: ROOT, encoding: 'utf8' });
}

function gitText(args) {
  const result = git(args);
  return result.status === 0 ? result.stdout.trim() : '';
}

function normalizeFile(file) {
  return file.replaceAll('\\', '/').replace(/^\.\//, '');
}

/** All tracked changes plus untracked non-ignored files, relative to the repo root. */
export function changedFiles() {
  const tracked = gitText(['diff', '--name-only', 'HEAD']).split(/\r?\n/).filter(Boolean);
  const untracked = gitText(['ls-files', '--others', '--exclude-standard']).split(/\r?\n/).filter(Boolean);
  return [...new Set([...tracked, ...untracked].map(normalizeFile))].sort();
}

/** Discover the pnpm workspace packages without hard-coding their names. */
export function discoverPackages(root = ROOT) {
  const packages = [];
  for (const group of ['apps', 'packages']) {
    const groupDir = path.join(root, group);
    if (!existsSync(groupDir)) continue;
    for (const entry of readdirSync(groupDir, { withFileTypes: true })) {
      if (!entry.isDirectory()) continue;
      const manifest = path.join(groupDir, entry.name, 'package.json');
      if (!existsSync(manifest)) continue;
      const pkg = readJson(manifest);
      if (!pkg.name) continue;
      packages.push({ dir: `${group}/${entry.name}`, name: pkg.name });
    }
  }
  return packages.sort((a, b) => b.dir.length - a.dir.length);
}

function packageFor(file, packages) {
  return packages.find((pkg) => file === pkg.dir || file.startsWith(`${pkg.dir}/`));
}

function directTestsFor(file, pkg, packages, root) {
  if (TEST_FILE_RE.test(file)) return [file.slice(pkg.dir.length + 1)];
  const rel = file.slice(pkg.dir.length + 1);
  if (!rel.startsWith('src/')) return [];
  const ext = path.extname(rel);
  const base = rel.slice(0, rel.length - ext.length);
  return TEST_SUFFIXES
    .map((suffix) => `${base}${suffix}`)
    .filter((candidate) => existsSync(path.join(root, pkg.dir, candidate)));
}

/**
 * Select tests affected by the changed files.
 *
 * - A changed test file selects itself.
 * - A changed source file selects sibling `*.test.*` files when they exist.
 * - Otherwise the whole owning package is selected as a safe fallback.
 * - Root workspace/config changes fall back to every package.
 * - Docs and scripts have no fast-gate tests.
 *
 * @returns {{tests: Map<string, string[]>, fallback: string[]}}
 */
export function selectAffectedTests(changed, packages = discoverPackages(), root = ROOT) {
  const tests = new Map();
  const fallback = new Set();
  const addTest = (pkgName, testRel) => {
    if (!tests.has(pkgName)) tests.set(pkgName, new Set());
    tests.get(pkgName).add(testRel);
  };

  for (const raw of changed) {
    const file = normalizeFile(raw);
    if (ROOT_CONFIG_RE.test(file)) {
      for (const pkg of packages) fallback.add(pkg.name);
      continue;
    }
    const pkg = packageFor(file, packages);
    if (!pkg) continue;
    const direct = directTestsFor(file, pkg, packages, root);
    if (direct.length > 0) {
      for (const testRel of direct) addTest(pkg.name, testRel);
    } else {
      fallback.add(pkg.name);
    }
  }

  const sortedTests = new Map(
    [...tests.entries()]
      .sort(([a], [b]) => a.localeCompare(b))
      .map(([pkg, files]) => [pkg, [...files].sort()]),
  );
  return { tests: sortedTests, fallback: [...fallback].sort() };
}

/** Group explicit repo-relative test paths by owning package. */
export function groupTestsByPackage(testFiles, packages = discoverPackages()) {
  const tests = new Map();
  for (const raw of testFiles) {
    const file = normalizeFile(raw);
    const pkg = packageFor(file, packages);
    if (!pkg) throw new Error(`Test path is not inside a workspace package: ${raw}`);
    if (!TEST_FILE_RE.test(file)) throw new Error(`Not a test file: ${raw}`);
    const rel = file.slice(pkg.dir.length + 1);
    if (!tests.has(pkg.name)) tests.set(pkg.name, new Set());
    tests.get(pkg.name).add(rel);
  }
  return new Map(
    [...tests.entries()]
      .sort(([a], [b]) => a.localeCompare(b))
      .map(([pkg, files]) => [pkg, [...files].sort()]),
  );
}

export function parseOptions(argv) {
  const [rawMode, ...rest] = argv;
  const wantsHelp = rawMode === '--help' || rawMode === '-h';
  const options = {
    mode: wantsHelp ? undefined : rawMode,
    tests: [],
    all: false,
    noCache: false,
    dryRun: false,
    capture: null,
    help: wantsHelp,
  };
  for (let index = 0; index < rest.length; index += 1) {
    const arg = rest[index];
    if (arg === '--help' || arg === '-h') options.help = true;
    else if (arg === '--all') options.all = true;
    else if (arg === '--no-cache' || arg === '--force') options.noCache = true;
    else if (arg === '--dry-run' || arg === '--list') options.dryRun = true;
    else if (arg === '--tests' || arg.startsWith('--tests=')) {
      const value = arg === '--tests' ? rest[++index] : arg.slice('--tests='.length);
      if (!value) throw new Error('--tests needs a comma- or space-separated list of test paths');
      // pnpm on Windows turns a comma list into one space-joined argv token;
      // accept both forms so the documented `--tests a,b` keeps working.
      options.tests.push(...value.split(/[\s,]+/).map((item) => item.trim()).filter(Boolean));
    } else if (arg === '--capture' || arg.startsWith('--capture=')) {
      const value = arg === '--capture' ? rest[++index] : arg.slice('--capture='.length);
      if (!value) throw new Error('--capture needs a script path');
      options.capture = value;
    } else {
      throw new Error(`Unknown option: ${arg}`);
    }
  }
  return options;
}

function pnpmStep(name, args) {
  return {
    name,
    command: process.platform === 'win32' ? 'pnpm.cmd' : 'pnpm',
    args,
    shell: process.platform === 'win32',
  };
}

function nodeStep(name, args, env = {}) {
  return { name, command: process.execPath, args, env };
}

function typecheckStep() {
  return pnpmStep('typecheck', ['-r', 'typecheck']);
}

function fullTestStep() {
  return pnpmStep('full test', ['test']);
}

function buildStep() {
  return {
    ...pnpmStep('build', ['build']),
    // Some Windows environments need a workspace-local temp dir for the
    // bundler. Tests keep the OS temp dir: forcing TEMP under .verify/tmp
    // makes their SQLite temp cleanup flaky with EPERM.
    env: { TEMP: TMP_DIR, TMP: TMP_DIR },
  };
}

function e2eStep() {
  return nodeStep('e2e', ['tests/e2e.mjs'], {
    E2E_OUTPUT_DIR: path.join(ROOT, 'test-results', 'verify-e2e'),
  });
}

function perfStep() {
  return nodeStep('perf-128', ['tests/perf-128.mjs']);
}

function captureStep(script) {
  const resolved = path.resolve(ROOT, script);
  if (!existsSync(resolved)) throw new Error(`Capture script not found: ${script}`);
  return nodeStep('visual capture', [resolved]);
}

function stepsForTests(selection, pnpm) {
  const steps = [];
  for (const pkg of selection.fallback) {
    steps.push(pnpm(`tests ${pkg}`, ['--filter', pkg, 'test']));
  }
  for (const [pkg, tests] of selection.tests) {
    if (selection.fallback.includes(pkg)) continue;
    steps.push(pnpm(`tests ${pkg}`, ['--filter', pkg, 'exec', 'vitest', 'run', ...tests]));
  }
  return steps;
}

function commandText(step) {
  const quote = (value) => (/[\s"]/u.test(value) ? JSON.stringify(value) : value);
  return [step.command, ...step.args].map(quote).join(' ');
}

function runStep(step) {
  const started = Date.now();
  const commandLine = commandText(step);
  console.log(`\n[verify] ${step.name}: ${commandLine}`);
  const options = {
    cwd: ROOT,
    env: { ...process.env, ...(step.env ?? {}) },
    stdio: 'inherit',
  };
  // Passing a pre-quoted command line avoids Node's DEP0190 warning while
  // keeping .cmd shims (pnpm.cmd) usable on Windows.
  const result = step.shell
    ? spawnSync(commandLine, { ...options, shell: true })
    : spawnSync(step.command, step.args, options);
  const durationMs = Date.now() - started;
  const ok = result.status === 0 && !result.error;
  if (result.error) console.error(`[verify] ${step.name} failed to start: ${result.error.message}`);
  return {
    name: step.name,
    command: commandText(step),
    ok,
    exitCode: result.status ?? 1,
    durationMs,
  };
}

function cacheKey(mode, options) {
  return createHash('sha256')
    .update(JSON.stringify({
      version: CACHE_VERSION,
      mode,
      head: gitText(['rev-parse', 'HEAD']),
      all: options.all,
      tests: options.tests,
      capture: options.capture ? path.resolve(ROOT, options.capture) : null,
    }))
    .digest('hex');
}

function printSummary(report) {
  console.log(`\n[verify] ${report.mode}: ${report.ok ? 'PASS' : 'FAIL'}${report.cacheHit ? ' (cache hit)' : ''} in ${(report.durationMs / 1000).toFixed(1)}s`);
  for (const step of report.steps) {
    console.log(`  ${step.ok ? '✓' : '✗'} ${step.name.padEnd(24)} ${(step.durationMs / 1000).toFixed(1).padStart(6)}s`);
  }
  console.log(`[verify] report: ${path.relative(ROOT, report.reportFile)}`);
}

function buildReport(mode, started, steps, extra) {
  const finished = Date.now();
  return {
    version: CACHE_VERSION,
    mode,
    ok: steps.every((step) => step.ok),
    startedAt: new Date(started).toISOString(),
    finishedAt: new Date(finished).toISOString(),
    durationMs: finished - started,
    head: gitText(['rev-parse', 'HEAD']),
    dirty: changedFiles().length > 0,
    cacheHit: false,
    steps,
    ...extra,
  };
}

async function main() {
  const argv = process.argv.slice(2);
  let options;
  try {
    options = parseOptions(argv);
  } catch (error) {
    console.error(`[verify] ${error.message}`);
    console.error(HELP);
    process.exitCode = 1;
    return;
  }
  if (options.help || !options.mode) {
    console.log(HELP);
    return;
  }
  if (!MODES.has(options.mode)) {
    console.error(`[verify] Unknown mode: ${options.mode}`);
    console.error(HELP);
    process.exitCode = 1;
    return;
  }
  if (options.capture && options.mode !== 'release') {
    console.error('[verify] --capture is only valid with release');
    process.exitCode = 1;
    return;
  }
  if (options.tests.length > 0 && options.mode !== 'fast') {
    console.error('[verify] --tests is only valid with fast');
    process.exitCode = 1;
    return;
  }
  if (options.all && options.mode !== 'fast') {
    console.error('[verify] --all is only valid with fast');
    process.exitCode = 1;
    return;
  }

  mkdirSync(CACHE_DIR, { recursive: true });
  mkdirSync(REPORT_DIR, { recursive: true });
  mkdirSync(TMP_DIR, { recursive: true });

  const started = Date.now();
  const dirty = changedFiles().length > 0;
  const key = cacheKey(options.mode, options);
  const cacheFile = path.join(CACHE_DIR, `${key}.json`);

  if (!options.noCache && !options.dryRun && !dirty && existsSync(cacheFile)) {
    const cached = readJson(cacheFile);
    if (cached.ok) {
      const report = {
        ...cached,
        cacheHit: true,
        durationMs: 0,
        reportFile: path.join(VERIFY_DIR, `last-${options.mode}.json`),
      };
      writeJson(report.reportFile, report);
      writeJson(path.join(REPORT_DIR, `${options.mode}-${Date.now()}.json`), report);
      printSummary(report);
      return;
    }
  }

  const packages = discoverPackages();
  let steps = [];
  let notes = [];
  if (options.mode === 'fast') {
    steps.push(typecheckStep());
    if (options.all) {
      steps.push(fullTestStep());
      notes.push('fast --all: full root test suite');
    } else if (options.tests.length > 0) {
      const selection = { tests: groupTestsByPackage(options.tests, packages), fallback: [] };
      steps.push(...stepsForTests(selection, pnpmStep));
      notes.push(`forced tests: ${options.tests.join(', ')}`);
    } else {
      const selection = selectAffectedTests(changedFiles(), packages);
      steps.push(...stepsForTests(selection, pnpmStep));
      notes.push(`affected packages: ${[...selection.tests.keys(), ...selection.fallback].sort().join(', ') || '(none)'}`);
      if (steps.length === 1) notes.push('no affected tests; typecheck only');
    }
  } else if (options.mode === 'milestone') {
    steps.push(typecheckStep(), fullTestStep(), buildStep());
  } else {
    steps.push(typecheckStep(), fullTestStep(), buildStep(), e2eStep(), perfStep());
    if (options.capture) steps.push(captureStep(options.capture));
  }

  if (options.dryRun) {
    console.log(`[verify] ${options.mode} dry run${dirty ? ' (dirty tree)' : ''}`);
    for (const note of notes) console.log(`  note: ${note}`);
    for (const step of steps) console.log(`  ${step.name}: ${commandText(step)}`);
    return;
  }

  const results = [];
  for (const step of steps) {
    const result = runStep(step);
    results.push(result);
    if (!result.ok) break;
  }

  const report = buildReport(options.mode, started, results, {
    capture: options.capture ?? null,
    notes,
  });
  report.reportFile = path.join(VERIFY_DIR, `last-${options.mode}.json`);
  writeJson(report.reportFile, report);
  writeJson(path.join(REPORT_DIR, `${options.mode}-${Date.now()}.json`), report);
  if (report.ok && !dirty && !options.noCache) writeJson(cacheFile, report);
  printSummary(report);
  if (!report.ok) process.exitCode = 1;
}

const isMain = process.argv[1] && path.resolve(process.argv[1]) === __filename;
if (isMain) {
  main().catch((error) => {
    console.error(`[verify] ${error?.stack ?? error}`);
    process.exitCode = 1;
  });
}
