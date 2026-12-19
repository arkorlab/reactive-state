import { writeFileSync } from 'node:fs';
import path from 'node:path';

import { JsxEmit, ModuleKind, ModuleResolutionKind } from 'typescript/sync';
import { afterAll, describe, expect, it } from 'vitest';

import { openTypeScript } from '../src/compiler/index.ts';
import type { RouteRegistration } from '../src/routing.ts';
import { application, node, output } from './fixtures/application.ts';
import { compilerApplications } from './support/compiler-applications.ts';

interface Case {
  readonly name: string;
  readonly helper?: string;
  readonly imports?: string;
  readonly barrel?: string;
  readonly called: string;
  readonly changed: boolean;
  readonly first?: number;
  readonly viewer?: string;
}

const CASES: readonly Case[] = [
  {
    name: 'a named imported native assign writes its destination',
    called: 'assign(box, { viewer: id })',
    changed: true,
  },
  {
    name: 'a renamed imported native assign keeps its export identity',
    imports: "import { assign as change } from '@/native-helper';",
    called: 'change(box, { viewer: id })',
    changed: true,
  },
  {
    name: 'a source reexport retains the imported native assign',
    imports: "import { assign } from '@/native-barrel';",
    barrel: "export { assign } from '@/native-helper';",
    called: 'assign(box, { viewer: id })',
    changed: true,
  },
  {
    name: 'an imported namespace selects only its native assign',
    imports: "import * as native from '@/native-helper';",
    called: 'native.assign(box, { viewer: id })',
    changed: true,
  },
  {
    name: 'a default imported constant retains native assign',
    helper: 'const assign = Object.assign; export default assign;',
    imports: "import assign from '@/native-helper';",
    called: 'assign(box, { viewer: id })',
    changed: true,
  },
  {
    name: 'a whole local alias keeps the imported native target',
    called: 'const change = assign; change(box, { viewer: id })',
    changed: true,
  },
  {
    name: 'an imported native assign keeps its explicit call target',
    called: 'assign.call(undefined, box, { viewer: id })',
    changed: true,
  },
  {
    name: 'Reflect apply retains an imported native assign target',
    called: 'Reflect.apply(assign, undefined, [box, { viewer: id }])',
    changed: true,
  },
  {
    name: 'an imported native encoder keeps destination slot one',
    helper: 'export const encode = TextEncoder.prototype.encodeInto;',
    imports: "import { encode } from '@/native-helper';",
    called: 'encode.call(new TextEncoder(), id, box.bytes)',
    changed: true,
    first: 112,
    viewer: '',
  },
  {
    name: 'an imported Reflect set retains its explicit fourth receiver',
    helper: 'export const set = Reflect.set;',
    imports: "import { set } from '@/native-helper';",
    called: "set({}, 'viewer', id, box)",
    changed: true,
  },
];

/** Native destinations stay visible through source-known immutable imported callable aliases. */
describe('imported native aliases retain their writable arguments', () => {
  const { apps, compile } = compilerApplications();
  const observations: unknown[] = [];

  afterAll(() => {
    const record = process.env['IMPORTED_NATIVE_ALIAS_OBSERVATIONS'];
    if (record !== undefined) writeFileSync(record, JSON.stringify(observations, null, 2));
  });

  it.each(CASES)('$name', async (row) => {
    const holder = "export function box() {} box.viewer = ''; box.bytes = new Uint8Array(4);";
    const helper = row.helper ?? 'export const assign = Object.assign;';
    const barrel = row.barrel ?? "export { assign } from '@/native-helper';";
    // Only the reexport row needs its barrel; do not create invalid unused export names elsewhere.
    const modules: readonly (readonly [string, string])[] = [
      ['viewer-box.ts', holder],
      ['native-helper.ts', helper],
      ...(row.barrel === undefined ? [] : [['native-barrel.ts', barrel] as const]),
      [
        'viewer-store.ts',
        [
          "import { box } from '@/viewer-box';",
          row.imports ?? "import { assign } from '@/native-helper';",
          `export function rememberViewer(id: string) { ${row.called}; }`,
        ].join('\n'),
      ],
    ];
    const app = await application({
      ...Object.fromEntries(modules),
      'app/api/remember/route.ts': [
        "import { rememberViewer } from '@/viewer-store';",
        "export function GET() { rememberViewer('private'); return new Response(); }",
      ].join('\n'),
      'app/boards/layout.tsx': [
        "import type { ReactNode } from 'react';",
        "import { box } from '@/viewer-box';",
        'export default function Layout({ children }: { children: ReactNode }) {',
        '  return <section data-viewer={box.viewer} data-first={String(box.bytes[0])}>{children}</section>;',
        '}',
      ].join('\n'),
    });
    apps.push(app);
    const files = [
      ...modules.map(([name]) => name),
      'app/api/remember/route.ts',
      'app/boards/layout.tsx',
    ].map((file) => path.join(app.src, file));
    using checker = openTypeScript(app.root);
    using program = checker.createProgram(files, {
      jsx: JsxEmit.ReactJSX,
      lib: ['lib.es2024.d.ts', 'lib.dom.d.ts'],
      module: ModuleKind.ESNext,
      moduleResolution: ModuleResolutionKind.Bundler,
      noEmit: true,
      noUncheckedIndexedAccess: true,
      paths: { '@/*': [path.join(app.src, '*')] },
      skipLibCheck: true,
      strict: true,
      types: [],
    });
    const diagnostics = files.flatMap((file) => {
      const syntactic = program.getSyntacticDiagnostics(file);
      return [...syntactic, ...program.getSemanticDiagnostics(file)];
    });

    expect(diagnostics.map(({ code, text }) => ({ code, text }))).toStrictEqual([]);

    // Actual isolated ESM modules retain each producer's lexical scope and shared module identity.
    const native = node(
      [
        "import { stripTypeScriptTypes } from 'node:module';",
        `const sources = ${JSON.stringify(modules)};`,
        'const urls = new Map();',
        'for (const [name, original] of sources) {',
        '  let source = original;',
        '  for (const [specifier, url] of urls) {',
        '    source = source.replaceAll(JSON.stringify(specifier), JSON.stringify(url));',
        '    source = source.replaceAll(String.fromCharCode(39) + specifier + String.fromCharCode(39), JSON.stringify(url));',
        '  }',
        "  const text = stripTypeScriptTypes(source, { mode: 'strip' });",
        "  urls.set('@/' + name.slice(0, -3), 'data:text/javascript;base64,' + Buffer.from(text).toString('base64'));",
        '}',
        "const { box } = await import(urls.get('@/viewer-box'));",
        "const { rememberViewer } = await import(urls.get('@/viewer-store'));",
        'const before = { viewer: box.viewer, first: box.bytes[0] };',
        "rememberViewer('private');",
        'console.log(JSON.stringify({ before, after: { viewer: box.viewer, first: box.bytes[0] } }));',
      ].join('\n'),
      app.root,
    );

    expect(native.status).toBe(0);

    const witnessed = JSON.parse(native.stdout.trim()) as {
      readonly before: { readonly viewer: string; readonly first: number };
      readonly after: { readonly viewer: string; readonly first: number };
    };
    const expected = {
      viewer: row.viewer ?? (row.changed ? 'private' : ''),
      first: row.first ?? 0,
    };

    expect(witnessed).toStrictEqual({ before: { viewer: '', first: 0 }, after: expected });

    const done = compile(app);
    const manifest = JSON.parse(output(done, app, 'manifest.json')) as {
      readonly routes: readonly RouteRegistration[];
    };
    const board = manifest.routes.find((route) => route.route === '/boards/[projectId]');
    observations.push({
      name: row.name,
      diagnostics: diagnostics.length,
      native: witnessed,
      refusals: done.refusals,
      board,
    });

    expect(done.refusals).toStrictEqual([]);
    expect(board).toBeDefined();
    expect(board?.shared).toBe(!row.changed);
    expect(
      /writes between calls|a member of which code may change/u.test(board?.private ?? ''),
    ).toBe(row.changed);
  });
});
