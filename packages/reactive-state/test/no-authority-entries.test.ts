import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { rolldown } from 'rolldown';
import { describe, expect, it } from 'vitest';

/**
 * The framework's two entries the outputs of a build that runs no authority import: the server half
 * its roots render their client part with (`./no-authority`) and the browser half that reads
 * slots (`./no-authority/client`). Neither needs Next.js or the authority state runtime.
 */

const PACKAGE = fileURLToPath(new URL('../', import.meta.url));

/** The packages `entry` loads as it runs, by the specifiers its modules import them by. */
async function packagesOf(entry: string): Promise<{ modules: string[]; packages: string[] }> {
  const packages = new Set<string>();
  await using build = await rolldown({
    cwd: PACKAGE,
    external: (id) => {
      const bare = !id.startsWith('.') && !path.isAbsolute(id);
      if (bare) packages.add(id);
      return bare;
    },
    input: fileURLToPath(import.meta.resolve(entry)),
    logLevel: 'silent',
    platform: 'neutral',
  });
  const { output } = await build.generate({ format: 'esm' });
  const modules = output.flatMap((chunk) => (chunk.type === 'chunk' ? chunk.moduleIds : []));
  return {
    modules: modules
      .map((file) => path.relative(PACKAGE, file))
      .toSorted((left, right) => left.localeCompare(right)),
    packages: [...packages].toSorted((left, right) => left.localeCompare(right)),
  };
}

describe('the entries of a build that runs no authority', () => {
  it.for(['@arkorlab/reactive-state/no-authority', '@arkorlab/reactive-state/no-authority/client'])(
    '%s loads no package but React',
    async (entry) => {
      const { modules, packages } = await packagesOf(entry);

      expect(packages).toStrictEqual(entry.endsWith('/client') ? [] : ['react']);
      expect(modules.filter((file) => !file.startsWith('src/'))).toStrictEqual([]);
      expect(modules).not.toContain('src/react/live-root.tsx');
      expect(modules).not.toContain('src/react/state.ts');
    },
  );
});
