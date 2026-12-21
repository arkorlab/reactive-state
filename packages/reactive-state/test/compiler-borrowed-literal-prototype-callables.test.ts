import { writeFileSync } from 'node:fs';
import path from 'node:path';

import { ModuleKind, ModuleResolutionKind } from 'typescript/sync';
import { afterAll, describe, expect, it } from 'vitest';

import { openTypeScript } from '../src/compiler/index.ts';
import type { RouteRegistration } from '../src/routing.ts';
import { application, node, output } from './fixtures/application.ts';
import { compilerApplications } from './support/compiler-applications.ts';

const WRITER = 'save(this: { viewer: string }, id: string) { this.viewer = id; }';
const QUIET = 'save(_id: string) {}';
const HELPERS = 'type Helpers = { save(this: { viewer: string }, id: string): void };';
const INHERITED = `const helpers = { __proto__: { ${WRITER} } } as unknown as Helpers;`;

const CASES = [
  {
    name: 'an own quiet method shadows the inherited writer',
    setup: `const helpers = { __proto__: { ${WRITER} }, ${QUIET} } as unknown as Helpers;`,
    shared: true,
  },
  {
    name: 'an inherited quiet method writes no imported value',
    setup: `const helpers = { __proto__: { ${QUIET} } } as unknown as Helpers;`,
    shared: true,
  },
  {
    name: 'an own quiet getter shadows the inherited writer',
    setup: `const helpers = { __proto__: { ${WRITER} }, get save() { return function(this: { viewer: string }, _id: string) {}; } } as unknown as Helpers;`,
    shared: true,
  },
  {
    name: 'an inherited arrow keeps its lexical fresh receiver',
    setup:
      "const fresh = { viewer: '' }; const helpers = { __proto__: { save: (id: string) => { fresh.viewer = id; } } } as unknown as Helpers;",
    shared: true,
  },
  {
    name: 'a null prototype keeps an own quiet method',
    setup: `const helpers = { __proto__: null, ${QUIET} } as unknown as Helpers;`,
    shared: true,
  },
  {
    name: 'a computed prototype-named data field lends no method',
    setup: `const helpers = { ['__proto__']: { ${WRITER} }, ${QUIET} } as unknown as Helpers;`,
    shared: true,
  },
  {
    name: 'an uninvoked bound inherited method writes nothing',
    setup: INHERITED,
    called: 'void helpers.save.bind(box)',
    shared: true,
  },
  {
    name: 'a spread copies none of its source inherited writer',
    setup: `const source = { __proto__: { ${WRITER} } }; const helpers = { ...source, __proto__: { ${QUIET} } } as unknown as Helpers;`,
    shared: true,
  },
  {
    name: 'a literal own spread quiet method shadows the inherited writer',
    setup: `const helpers = { __proto__: { ${WRITER} }, ...{ ${QUIET} } } as unknown as Helpers;`,
    shared: true,
  },
  {
    name: 'an inherited writer borrowed onto a fresh value writes nothing held',
    setup: INHERITED,
    called: "const fresh = { viewer: '' }; helpers.save.call(fresh, id)",
    shared: true,
  },
] as const;

describe('borrowed literal prototype callable origins', () => {
  const { apps, compile } = compilerApplications();
  const observations: unknown[] = [];

  afterAll(() => {
    const file = process.env['BORROWED_LITERAL_PROTOTYPE_OBSERVATIONS'];
    if (file !== undefined) writeFileSync(file, JSON.stringify(observations, null, 2));
  });

  it.each(CASES)('$name', async (row) => {
    const called = 'called' in row ? row.called : 'helpers.save.call(box, id)';
    const app = await application({
      'viewer-box.ts': "export function box() {} box.viewer = '';",
      'viewer-store.ts': [
        "import { box } from '@/viewer-box';",
        HELPERS,
        row.setup,
        `export function rememberViewer(id: string) { ${called}; }`,
      ].join('\n'),
      'app/api/remember/route.ts': [
        "import { rememberViewer } from '@/viewer-store';",
        "export function GET() { rememberViewer('private'); return new Response(); }",
      ].join('\n'),
      'app/boards/layout.tsx': [
        "import type { ReactNode } from 'react';",
        "import { box } from '@/viewer-box';",
        'export default function Layout({ children }: { children: ReactNode }) {',
        '  return <section data-viewer={box.viewer}>{children}</section>;',
        '}',
      ].join('\n'),
    });
    apps.push(app);
    const files = ['viewer-box.ts', 'viewer-store.ts', 'app/api/remember/route.ts'].map((file) =>
      path.join(app.src, file),
    );
    const layout = path.join(app.src, 'app/boards/layout.tsx');
    using checker = openTypeScript(app.root);
    using program = checker.createProgram([...files, layout], {
      lib: ['lib.es2024.d.ts', 'lib.dom.d.ts'],
      module: ModuleKind.ESNext,
      moduleResolution: ModuleResolutionKind.Bundler,
      noEmit: true,
      paths: { '@/*': [path.join(app.src, '*')] },
      skipLibCheck: true,
      strict: true,
      types: [],
    });
    const diagnostics = files.flatMap((file) => {
      const syntactic = program.getSyntacticDiagnostics(file);
      return [...syntactic, ...program.getSemanticDiagnostics(file)];
    });
    diagnostics.push(...program.getSyntacticDiagnostics(layout));

    expect(diagnostics.map(({ code, text }) => ({ code, text }))).toStrictEqual([]);

    const nativeSource = `function box() {} box.viewer = ''; ${HELPERS} ${row.setup} (function rememberViewer(id: string) { ${called}; })('private'); console.log(JSON.stringify({ changed: box.viewer !== '' }));`;
    const native = node(
      [
        "import { stripTypeScriptTypes } from 'node:module';",
        `const code = stripTypeScriptTypes(${JSON.stringify(nativeSource)}, { mode: 'strip' });`,
        "await import('data:text/javascript;base64,' + Buffer.from(code).toString('base64'));",
      ].join('\n'),
      app.root,
    );

    expect(native.status).toBe(0);

    const witnessed = JSON.parse(native.stdout.trim()) as { readonly changed: boolean };

    expect(witnessed).toStrictEqual({ changed: !row.shared });

    const compiled = compile(app);

    expect(compiled.refusals).toStrictEqual([]);

    const manifest = JSON.parse(output(compiled, app, 'manifest.json')) as {
      readonly routes: readonly RouteRegistration[];
    };
    const board = manifest.routes.find((route) => route.route === '/boards/[projectId]');
    observations.push({
      name: row.name,
      diagnostics: diagnostics.length,
      native: witnessed,
      shared: board?.shared,
      private: board?.private,
      expectedShared: row.shared,
    });

    expect(board).toMatchObject({ shared: row.shared });
    expect(board?.private?.includes('writes between calls') ?? false).toBe(!row.shared);
  });
});
