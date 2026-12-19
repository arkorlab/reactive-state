import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { describe, expect, it, onTestFinished } from 'vitest';

import { compileApp } from '../src/compiler/index.ts';

/**
 * The compile of an application of no database module (`@/db`): what it writes runs of no tables —
 * a registry that imports no database and exports none, and a manifest that names none. Only the
 * database the compile is told of by default, `@/db#db`, may be absent: one it is told of
 * (`--database`) is imported as it is named — the authority resolves it as the registry loads,
 * through the application's aliases or as Node does — of the application's or a package's.
 */

const PACKAGE = fileURLToPath(new URL('..', import.meta.url));

/** A component that reads nothing of a database. */
const GREETING = [
  "import { useState } from 'react';",
  'export default function Greeting({ name }: { readonly name: string }) {',
  "  const [shown, setShown] = useState('');",
  '  return <button onClick={() => setShown(name)}>Hello, {shown}</button>;',
  '}',
  '',
].join('\n');

/** An application of one component and no `@/db`, in a directory of the test's own. */
async function applicationOfNoDatabase(): Promise<{
  readonly appDir: string;
  readonly outDir: string;
  readonly srcDir: string;
}> {
  const root = await mkdtemp(path.join(PACKAGE, '.reactive-state-compiler-'));
  onTestFinished(async () => rm(root, { force: true, recursive: true }));
  const srcDir = path.join(root, 'src');
  await mkdir(path.join(srcDir, 'components'), { recursive: true });
  // A `tsconfig.json` of its own: of none, the compile would read the package's, whose `@/db` is
  // the test application's.
  await writeFile(
    path.join(root, 'tsconfig.json'),
    JSON.stringify({ compilerOptions: { paths: { '@/*': ['./src/*'] } } }),
  );
  await writeFile(path.join(srcDir, 'components/greeting.reactive.tsx'), GREETING);
  return { appDir: path.join(srcDir, 'app'), outDir: path.join(root, '.reactive'), srcDir };
}

describe('the compile of an application of no database', () => {
  it('writes a registry that imports no database, and a manifest of none', async () => {
    const app = await applicationOfNoDatabase();

    const compiled = compileApp(app);
    const registry = compiled.outputs.get(path.join(app.outDir, 'authority.mts'));

    expect(compiled.refusals).toStrictEqual([]);
    expect(registry?.replace(compiled.buildId, 'b_BUILD').split('\n').slice(1)).toStrictEqual([
      "import * as program$components$greeting from './components/greeting.authority.mts';",
      "import type { MiddlewareProgram, RouteRegistration } from '@arkorlab/reactive-state/routing';",
      '',
      'export const buildId = "b_BUILD";',
      'export const programs = [program$components$greeting];',
      'export const operations = {};',
      'export const routes: readonly RouteRegistration[] = [];',
      'export const middleware: Readonly<Record<string, MiddlewareProgram | null>> = {};',
      '',
    ]);
    expect(compiled.manifest).toBeDefined();
    expect(compiled.manifest).not.toHaveProperty('database');
  });

  it.each(['@acme/db#db', '@/db#db', '@/nothing#db'])(
    'imports `%s`, which it was told of, as it is named',
    async (database) => {
      const app = await applicationOfNoDatabase();

      const compiled = compileApp({ ...app, database });
      const registry = compiled.outputs.get(path.join(app.outDir, 'authority.mts'))?.split('\n');
      const [specifier = ''] = database.split('#', 1);

      expect(compiled.refusals).toStrictEqual([]);
      expect(registry).toStrictEqual(
        expect.arrayContaining([
          `import { db as database$ } from '${specifier}';`,
          'export const database = database$;',
        ]),
      );
      expect(compiled.manifest?.database).toBe(database);
    },
  );
});
