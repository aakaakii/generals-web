import assert from 'node:assert/strict';
import test from 'node:test';
import { discoverPackages, groupTestsByPackage, parseOptions, selectAffectedTests } from './verify.mjs';

const packages = discoverPackages();

test('a changed source file selects its sibling test', () => {
  const selection = selectAffectedTests(['apps/web/src/components/ratingColors.ts'], packages);
  assert.deepEqual(selection.tests.get('@generals/web'), ['src/components/ratingColors.test.ts']);
  assert.deepEqual(selection.fallback, []);
});

test('a changed test file selects itself', () => {
  const selection = selectAffectedTests(['apps/server/src/room.test.ts'], packages);
  assert.deepEqual(selection.tests.get('@generals/server'), ['src/room.test.ts']);
});

test('a source file without a sibling test falls back to the whole package', () => {
  const selection = selectAffectedTests(['apps/web/src/components/NoSuchComponent.tsx'], packages);
  assert.equal(selection.tests.size, 0);
  assert.deepEqual(selection.fallback, ['@generals/web']);
});

test('a changed package entry point falls back to that package', () => {
  const selection = selectAffectedTests(['packages/game-core/src/colors.ts'], packages);
  assert.deepEqual(selection.fallback, ['@generals/game-core']);
});

test('root workspace changes fall back to every package', () => {
  const selection = selectAffectedTests(['package.json'], packages);
  assert.deepEqual(selection.fallback, packages.map((pkg) => pkg.name).sort());
});

test('docs and scripts do not select fast-gate tests', () => {
  const selection = selectAffectedTests(['docs/workflow/README.md', 'scripts/verify.mjs'], packages);
  assert.equal(selection.tests.size, 0);
  assert.deepEqual(selection.fallback, []);
});

test('explicit test paths are grouped by package', () => {
  const grouped = groupTestsByPackage(
    ['apps/web/src/components/ratingColors.test.ts', 'apps/server/src/room.test.ts'],
    packages,
  );
  assert.deepEqual(grouped.get('@generals/web'), ['src/components/ratingColors.test.ts']);
  assert.deepEqual(grouped.get('@generals/server'), ['src/room.test.ts']);
});

test('explicit test paths must be real test files inside a package', () => {
  assert.throws(() => groupTestsByPackage(['apps/web/src/components/ratingColors.ts'], packages), /Not a test file/);
  assert.throws(() => groupTestsByPackage(['docs/workflow/README.md'], packages), /not inside a workspace package/);
});

test('--tests accepts a comma list that pnpm has joined with spaces', () => {
  const options = parseOptions([
    'fast',
    '--tests',
    'apps/web/src/components/cfSpectrum.test.ts apps/web/src/components/ratingColors.test.ts',
  ]);
  assert.deepEqual(options.tests, [
    'apps/web/src/components/cfSpectrum.test.ts',
    'apps/web/src/components/ratingColors.test.ts',
  ]);
  assert.deepEqual(parseOptions(['fast', '--tests=a,b']).tests, ['a', 'b']);
});
