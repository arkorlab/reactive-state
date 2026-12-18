import path from 'node:path';

import type { API } from 'typescript/sync';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { compileApp, openTypeScript, writeOutputs } from '../src/compiler/index.ts';
import { application, type Application, node, removed } from './fixtures/application.ts';

const NAMES = [
  'routes',
  'middleware',
  'buildId',
  'programs',
  'operations',
  'database',
  'db',
  'default',
];

describe('database exports in the authority registry', () => {
  let api: API;
  const apps: Application[] = [];

  beforeAll(() => {
    api = openTypeScript();
  });

  afterAll(async () => {
    api[Symbol.dispose]();
    await Promise.all(apps.map(async (app) => removed(app)));
  });

  it.each(NAMES)('loads the database exported as %s', async (name) => {
    const app = await application({ 'store.ts': `export { db as ${name} } from '@/db';` });
    apps.push(app);
    const compiled = compileApp({
      api,
      appDir: app.appDir,
      database: `@/store#${name}`,
      outDir: app.out,
      srcDir: app.src,
    });

    expect(compiled.refusals).toStrictEqual([]);

    writeOutputs(compiled.outputs, app.out);
    const paths = path.join(import.meta.dirname, '../src/authority/paths.ts');
    const ran = node(
      [
        `import { registerPaths } from ${JSON.stringify(paths)};`,
        `registerPaths(${JSON.stringify(app.tsconfig)});`,
        `const registry = await import(${JSON.stringify(path.join(app.out, 'authority.mts'))});`,
        `const original = await import(${JSON.stringify(path.join(app.src, 'db.ts'))});`,
        'process.stdout.write(String(registry.database === original.db));',
      ].join('\n'),
      app.root,
    );

    expect(ran.stderr).toBe('');
    expect(ran.status).toBe(0);
    expect(ran.stdout).toBe('true');
  });
});
