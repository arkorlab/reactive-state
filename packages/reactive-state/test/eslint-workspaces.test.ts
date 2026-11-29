import { fileURLToPath } from 'node:url';

import { ESLint } from 'eslint';
import { describe, expect, it } from 'vitest';

const eslint = new ESLint({ cwd: fileURLToPath(new URL('../../../', import.meta.url)) });

describe('compiler workspace linting', () => {
  it.each([
    'packages/reactive-state/.reactive-state-compiler-example/src/page.tsx',
    'packages/reactive-state/.operation-stub-types-example/src/page.tsx',
  ])('ignores disposable workspace files: %s', async (file) => {
    await expect(eslint.isPathIgnored(file)).resolves.toBe(true);
  });

  it('still lints the tests that create workspaces', async () => {
    await expect(
      eslint.isPathIgnored('packages/reactive-state/test/compiler-refusals.test.ts'),
    ).resolves.toBe(false);
  });
});
