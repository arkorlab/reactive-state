import { fileURLToPath } from 'node:url';

import { ESLint } from 'eslint';
import { describe, expect, it } from 'vitest';

/**
 * The workspaces the compiler's tests write into the package and remove when they end: ESLint
 * ignores them, or a lint that runs while the tests do opens files that are already gone.
 */

const eslint = new ESLint({ cwd: fileURLToPath(new URL('../../../', import.meta.url)) });

describe('compiler workspace linting', () => {
  it.each([
    'packages/reactive-state/.reactive-state-adapter-example/src/app/page.tsx',
    'packages/reactive-state/.reactive-state-checker-example/frames.ts',
    'packages/reactive-state/.reactive-state-compiler-example/src/app/page.tsx',
    'packages/reactive-state/.reactive-state-config-example/next.config.ts',
    'packages/reactive-state/.reactive-state-groups-example/app/account/page.tsx',
    'packages/reactive-state/.reactive-state-metadata-example/app/account/page.tsx',
    'packages/reactive-state/.operation-stub-types-example/source.ts',
  ])('ignores disposable workspace files: %s', async (file) => {
    await expect(eslint.isPathIgnored(file)).resolves.toBe(true);
  });

  it('still lints the tests that create workspaces', async () => {
    await expect(
      eslint.isPathIgnored('packages/reactive-state/test/compiler-refusals.test.ts'),
    ).resolves.toBe(false);
  });
});
