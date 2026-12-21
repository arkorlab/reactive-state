import { mkdirSync, mkdtempSync, readdirSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { bundleDurableObjects } from '@stayingupwind/adapter';
import { describe, expect, it, onTestFinished } from 'vitest';

/**
 * The authority as the platform bundles a customer's Durable Object: the adapter's own bundler, on
 * a module that exports `authorityObject({ database, operations, programs })` as an application's
 * does, its database imported through `@/db`, which the bundler resolves by the `paths` of the
 * module's `tsconfig.json` as Next.js does. The engine is shared with the Node authority, whose files
 * import `node:sqlite`, `node:http` and `node:fs`; the adapter's audit lets those through, and the
 * object would fail when it loads, so the imports the bundle leaves to the runtime are pinned here:
 * the Durable Object base class, and the three built-ins the object's `nodejs_compat` provides —
 * `node:crypto`, `node:async_hooks` for authority scope, and `node:util` for Proxy identity.
 */

const PACKAGE_DIR = fileURLToPath(new URL('..', import.meta.url));
const FIXTURES_DIR = fileURLToPath(new URL('../../../fixtures/', import.meta.url));
const EXTERNALS = new Set(['cloudflare:workers', 'node:async_hooks', 'node:crypto', 'node:util']);
/** Where a compile writes what it makes of an application's components. */
const OUT = '.reactive';

/** Whether a module the bundle holds is the browser's: a component of JSX, or React. */
function isBrowsers(file: string): boolean {
  return /\.tsx$|[/\\]react(?:-dom)?[/\\]/u.test(file);
}

/** `./db` of a Worker's, as a bundle of an application of `reactiveDb` holds it. */
const WORKERS_DB = '../../packages/reactive-state/src/cloudflare/db.ts';

/** Whether a module the bundle holds is `./db` of Node's, or what it opens of a file. */
function isNodesDatabase(file: string): boolean {
  return /reactive-state[/\\]src[/\\]sql[/\\](?:db|sqlite[/\\](?:host|local-d1))\.ts$/u.test(file);
}

/** What a compile wrote for an application's authority: each program, and the registry of them. */
function authorityModules(application: string): readonly string[] {
  return readdirSync(path.join(application, OUT), { encoding: 'utf8', recursive: true })
    .filter((file) => /(?:^|[/\\.])authority\.mts$/u.test(file))
    .map((file) => path.join(OUT, file));
}

describe('the authority as a Durable Object bundle', () => {
  it('leaves only the Durable Object runtime and its three supported Node utilities to be imported', async () => {
    const [bundled] = await bundleDurableObjects(PACKAGE_DIR, [
      // eslint-disable-next-line unicorn/no-keyword-prefix -- the declaration's field, as the platform names it
      { className: 'TestAuthority', module: 'test/cloudflare/worker.ts', name: 'AUTHORITY' },
    ]);
    const files = (bundled?.trace.inputs ?? []).map(({ file }) => path.relative(PACKAGE_DIR, file));

    expect(bundled).toBeDefined();
    expect(new Set(bundled?.trace.externals)).toStrictEqual(EXTERNALS);
    expect(bundled?.source).not.toMatch(/node:(?:sqlite|http|fs)/u);
    // The test application's own modules the authority runs: its programs, its database, reached
    // through `@/db`, and its schema, what its components check and its server operations. Nothing
    // of the browser's: no `@/ui`, no React.
    expect(files).toStrictEqual(
      expect.arrayContaining([
        'test/support/todo-app/actions/todos.ts',
        'test/support/todo-app/db.ts',
        'test/support/todo-app/input.ts',
        'test/support/todo-app/permissions.ts',
        'test/support/todo-app/programs.ts',
        'test/support/todo-app/schema.ts',
      ]),
    );
    expect(files.filter((file) => isBrowsers(file))).toStrictEqual([]);
  });

  it('bundles the object the compile writes of an application of one call, of nothing of Node’s', async () => {
    const application = path.join(FIXTURES_DIR, 'next-reactive-d1');
    const [bundled] = await bundleDurableObjects(application, [
      {
        // eslint-disable-next-line unicorn/no-keyword-prefix -- the declaration's field, as the platform names it
        className: 'ReactiveAuthority',
        module: '.reactive/durable-object.mjs',
        name: 'REACTIVE_AUTHORITY',
      },
    ]);
    const files = (bundled?.trace.inputs ?? []).map(({ file }) => path.relative(application, file));

    // No import of its own file either, which an inlined `import()` leaves, and the platform's
    // audit refuses as one the runtime provides not.
    expect(new Set(bundled?.trace.externals)).toStrictEqual(EXTERNALS);
    expect(bundled?.source).not.toMatch(/node:(?:sqlite|http|fs)/u);
    // `./db` of the Worker's, and nothing of Node's own.
    expect(files).toStrictEqual(
      expect.arrayContaining([
        path.join(OUT, 'durable-object.mjs'),
        path.join(OUT, 'authority.mts'),
        'src/db.ts',
        WORKERS_DB,
      ]),
    );
    expect(files.filter((file) => isNodesDatabase(file))).toStrictEqual([]);
    expect(files.filter((file) => isBrowsers(file))).toStrictEqual([]);
  });

  it.each([
    [
      'next-project-todo',
      [
        'src/actions/todos.ts',
        'src/auth.ts',
        'src/db.ts',
        'src/permissions.ts',
        // Its tables are a Drizzle schema in D1: the schema, and `./db` of the Worker's.
        'src/schema.ts',
        '../../packages/reactive-state/src/cloudflare/db.ts',
      ],
    ],
    // Its tables are a Drizzle schema in D1: `./db` of the Worker's, of the object's own binding.
    ['next-reactive-state', ['auth.ts', 'db.ts', 'permissions.ts', 'schema.ts', WORKERS_DB]],
  ])(
    'bundles %s’s authority with the programs its compile wrote and the modules they import, and nothing of the browser’s',
    async (fixture, server) => {
      const application = path.join(FIXTURES_DIR, fixture);
      // The object the compile writes, which the fixture's deploy binds, as the platform binds it.
      const [bundled] = await bundleDurableObjects(application, [
        {
          // eslint-disable-next-line unicorn/no-keyword-prefix -- the declaration's field, as the platform names it
          className: 'ReactiveAuthority',
          module: '.reactive/durable-object.mjs',
          name: 'REACTIVE_AUTHORITY',
        },
      ]);
      const files = (bundled?.trace.inputs ?? []).map(({ file }) =>
        path.relative(application, file),
      );
      const generated = authorityModules(application);

      expect(bundled).toBeDefined();
      expect(new Set(bundled?.trace.externals)).toStrictEqual(EXTERNALS);
      expect(bundled?.source).not.toMatch(/node:(?:sqlite|http|fs)/u);
      // The object, the registry the compile wrote and every program in it, and the application's
      // modules they import by `@/` — resolved by the paths of the fixture's `tsconfig.json`, as the
      // deployed object's bundle resolves them — but none only the browser's components import.
      expect(generated).toContain(path.join(OUT, 'authority.mts'));
      expect(files).toStrictEqual(
        expect.arrayContaining([path.join(OUT, 'durable-object.mjs'), ...generated, ...server]),
      );
      // Nothing of Node's `./db` either: no file, no server, no PGlite.
      expect(files.filter((file) => isNodesDatabase(file))).toStrictEqual([]);
      expect(files.filter((file) => isBrowsers(file))).toStrictEqual([]);
    },
  );

  it('bundles a server module that imports server-only as an empty module, though the package throws', async () => {
    // As Next.js ships its own copy: empty for a server layer, a throw for any other.
    const files: Readonly<Record<string, string>> = {
      'node_modules/server-only/empty.js': '',
      'node_modules/server-only/index.js':
        'throw new Error("This module cannot be imported from a Client Component module. It should only be used from a Server Component.");\n',
      'node_modules/server-only/package.json': JSON.stringify({
        exports: { '.': { default: './index.js', 'react-server': './empty.js' } },
        name: 'server-only',
      }),
      'object.ts':
        "import { rows } from './server.ts';\nexport class Authority { rows() { return rows; } }\n",
      'server.ts': "import 'server-only';\nexport const rows = [1];\n",
    };
    const made = mkdtempSync(path.join(tmpdir(), 'reactive-server-only-'));
    const application = realpathSync(made);
    onTestFinished(() => {
      rmSync(application, { force: true, recursive: true });
    });
    for (const [name, source] of Object.entries(files)) {
      mkdirSync(path.dirname(path.join(application, name)), { recursive: true });
      writeFileSync(path.join(application, name), source);
    }

    const [bundled] = await bundleDurableObjects(application, [
      // eslint-disable-next-line unicorn/no-keyword-prefix -- the declaration's field, as the platform names it
      { className: 'Authority', module: 'object.ts', name: 'AUTHORITY' },
    ]);

    expect(bundled?.source).toContain('rows');
    expect(bundled?.source).not.toContain('should only be used from a Server Component');
  });
});
