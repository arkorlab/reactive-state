import { createRequire } from 'node:module';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import type { API } from 'typescript/sync';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';

import { type Compiled, compileApp, openTypeScript } from '../src/compiler/index.ts';
import {
  NO_AUTHORITY_CLIENT,
  NO_AUTHORITY_RUNTIME,
  NO_AUTHORITY_SERVER,
} from '../src/compiler/no-authority-runtime.ts';
import { type Application, removed } from './fixtures/application.ts';
import { noAuthorityApp } from './support/no-authority-app.ts';

/**
 * The package's subpaths the compile writes imports of, and the entry points of the plugins of Vite
 * and Rspack, as an application that installed the package resolves them: through its `exports`,
 * which the workspace's own paths would not stand in for. A subpath the compile imports and the
 * package does not export is a build that cannot bundle what the compile wrote.
 */

// A compile of an application of its own, which a loaded machine runs past five seconds.
vi.setConfig({ hookTimeout: 120_000, testTimeout: 120_000 });

const PACKAGE = fileURLToPath(new URL('../', import.meta.url));
const NAME = '@arkorlab/reactive-state';

/** What a package of this name resolves as: by its own name, through its `exports`. */
const resolver = createRequire(import.meta.url);

/** The file of `specifier` the package's `exports` name, relative to the package; none if unexported. */
function resolved(specifier: string): string | undefined {
  try {
    return path.relative(PACKAGE, resolver.resolve(specifier));
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ERR_PACKAGE_PATH_NOT_EXPORTED') {
      return undefined;
    }
    throw error;
  }
}

/** Each specifier of the package that `compiled`'s outputs import, once. */
function importedFrom(compiled: Compiled): string[] {
  const named = new Set<string>();
  for (const text of compiled.outputs.values()) {
    for (const [, specifier] of text.matchAll(
      /from '(@arkorlab\/reactive-state(?:\/[\w./-]+)?)'/gu,
    )) {
      named.add(specifier!);
    }
  }
  return [...named].toSorted((left, right) => left.localeCompare(right));
}

describe('the package subpaths a build that runs no authority imports', () => {
  let api: API;
  let app: Application;
  let imported: string[];

  beforeAll(async () => {
    api = openTypeScript();
    app = await noAuthorityApp(PACKAGE);
    imported = importedFrom(
      compileApp({ api, appDir: app.appDir, authority: false, outDir: app.out, srcDir: app.src }),
    );
  });

  afterAll(async () => {
    api[Symbol.dispose]();
    await removed(app);
  });

  it('are the server and client entries of the roots it writes, and the package exports them', () => {
    expect(imported).toContain(NO_AUTHORITY_SERVER);
    expect(imported).toContain(NO_AUTHORITY_CLIENT);

    const unexported = imported.filter((specifier) => resolved(specifier) === undefined);

    expect(unexported).toStrictEqual([]);
  });

  it('resolve to the runtime of the roots, in the package’s sources', () => {
    expect(resolved(NO_AUTHORITY_SERVER)).toBe(path.join('src', 'next', 'no-authority.ts'));
    expect(resolved(NO_AUTHORITY_CLIENT)).toBe(path.join('src', 'react', 'no-authority.ts'));
  });

  it('are all of what a framework build names as the runtime of a root, but its React', () => {
    const own = NO_AUTHORITY_RUNTIME.filter((specifier) => specifier.startsWith(`${NAME}/`));

    expect(own).toStrictEqual([NO_AUTHORITY_SERVER, NO_AUTHORITY_CLIENT]);
    expect(own.filter((specifier) => resolved(specifier) === undefined)).toStrictEqual([]);
  });
});

describe('the package subpaths of the plugins of Vite and Rspack, and of the loader of Next.js', () => {
  it.each([
    [`${NAME}/vite`, path.join('src', 'vite', 'plugin.ts')],
    [`${NAME}/rspack`, path.join('src', 'rspack', 'rules.ts')],
    [`${NAME}/next/generated-elements`, path.join('src', 'next', 'generated-elements.ts')],
    [`${NAME}/next/no-authority`, path.join('src', 'next', 'no-authority.ts')],
  ])('resolve %s through the package’s exports', (specifier, file) => {
    expect(resolved(specifier)).toBe(file);
  });
});
