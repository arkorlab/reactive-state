import type { API } from 'typescript/sync';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { schemaOf } from '../src/compiler/database-schema.ts';
import { openTypeScript } from '../src/compiler/index.ts';
import { stateIn } from '../src/compiler/module-state.ts';
import { parseModule } from '../src/compiler/typescript.ts';

/**
 * What the database's own module declares for the database alone (`schemaOf`): only what the
 * framework's `database(…)` declares the export with, and the export itself, however the module
 * exports it — never what a call of another function is handed, which that function may keep.
 */

const SERVER = "import { database, table, text } from '@arkorlab/reactive-state/server';";
const TABLES = '{ notes: table({ memo: text({ maxLength: 200 }) }) }';

/** The files a specifier of the module names: `./x` is `/app/x.ts`; a package's none. */
function targetOf(specifier: string): string | undefined {
  return specifier.startsWith('./') ? `/app/${specifier.slice('./'.length)}.ts` : undefined;
}

describe('the database’s own module, as the compile reads its state', () => {
  let api: API;

  beforeAll(() => {
    api = openTypeScript();
  });

  afterAll(() => {
    api[Symbol.dispose]();
  });

  it('takes the export the framework’s `database` declares for no state, the module’s default among them', () => {
    const code = [SERVER, '', `export default database(${TABLES}, { seed: {} });`].join('\n');
    using parsed = parseModule(api, 'db.ts', code);
    const schema = schemaOf(parsed.sourceFile, { exported: 'default', targetOf });

    expect(
      stateIn(parsed.sourceFile, { handles: new Set(), schema: schema.names }),
    ).toBeUndefined();
  });

  it('takes nothing a call of another function is handed for the schema: the function may keep it', () => {
    const code = [
      SERVER,
      "import { lastViewer } from './last-viewer';",
      "import { withViewer } from './with-viewer';",
      '',
      'const notes = table({ memo: text({ maxLength: 200 }) });',
      'export const db = withViewer(database({ notes }), lastViewer);',
    ].join('\n');
    using parsed = parseModule(api, 'db.ts', code);
    const schema = schemaOf(parsed.sourceFile, { exported: 'db', targetOf });

    expect({ files: [...schema.files], names: [...schema.names] }).toStrictEqual({
      files: [],
      names: [],
    });
  });

  it('exempts the declared handle when its export alias names unrelated local state', () => {
    using parsed = parseModule(
      api,
      'db.ts',
      [
        SERVER,
        `const handle = database(${TABLES});`,
        'const db = { display: "draft" };',
        'export { handle as db };',
      ].join('\n'),
    );
    const schema = schemaOf(parsed.sourceFile, { exported: 'db', targetOf });

    expect(schema.names.has('handle')).toBe(true);
    expect(schema.names.has('db')).toBe(false);
    expect(stateIn(parsed.sourceFile, { handles: new Set(), schema: schema.names })).toBe('db');
  });

  it.each([false, true])('keeps only schema imports with CommonJS reuse set to %s', (reuse) => {
    using parsed = parseModule(
      api,
      'db.ts',
      [
        SERVER,
        "import { seed } from './seed';",
        `export const db = database(${TABLES}, { seed });`,
        ...(reuse ? ["export function summarize() { return require(('./seed')).count; }"] : []),
      ].join('\n'),
    );
    const schema = schemaOf(parsed.sourceFile, { exported: 'db', targetOf });

    expect([...schema.files]).toStrictEqual(reuse ? [] : ['/app/seed.ts']);
  });

  it.each([
    ['export { handle as seed };', true],
    ['export { handle as seed, seed as publicSeed };', false],
    ["export { handle as seed }; export { seed as other } from './other';", true],
  ] as const)('distinguishes the local seed in %s', (exports, exclusive) => {
    using parsed = parseModule(
      api,
      'db.ts',
      [
        SERVER,
        'const seed = { notes: [] };',
        `const handle = database(${TABLES}, { seed });`,
        exports,
      ].join('\n'),
    );
    const schema = schemaOf(parsed.sourceFile, { exported: 'seed', targetOf });

    expect(schema.names.has('handle')).toBe(true);
    expect(schema.names.has('seed')).toBe(exclusive);
    expect(stateIn(parsed.sourceFile, { handles: new Set(), schema: schema.names })).toBe(
      exclusive ? undefined : 'seed',
    );
  });
});
