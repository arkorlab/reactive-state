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
}

const BYTE = { changed: 7 } as const;

const CASES: readonly Case[] = [
  {
    name: 'an imported fill call changes its explicit receiver',
    called: 'fill.call(box.bytes, 7)',
    changed: true,
  },
  {
    name: 'an imported fill apply retains its receiver',
    called: 'fill.apply(box.bytes, [7])',
    changed: true,
  },
  {
    name: 'Reflect apply retains the imported receiver',
    called: 'Reflect.apply(fill, box.bytes, [7])',
    changed: true,
  },
  {
    name: 'an invoked bound fill keeps a prebound value',
    called: 'const change = fill.bind(box.bytes, 7); change()',
    changed: true,
  },
  {
    name: 'an invoked bound fill keeps its runtime value',
    called: 'const change = fill.bind(box.bytes); change(7)',
    changed: true,
  },
  {
    name: 'a renamed import keeps the native receiver',
    imports: "import { fill as change } from '@/native-helper';",
    called: 'change.call(box.bytes, 7)',
    changed: true,
  },
  {
    name: 'a namespace import keeps the native receiver',
    imports: "import * as native from '@/native-helper';",
    called: 'native.fill.call(box.bytes, 7)',
    changed: true,
  },
  {
    name: 'an explicit reexport keeps the native receiver',
    imports: "import { fill } from '@/native-barrel';",
    barrel: "export { fill } from '@/native-helper';",
    called: 'fill.call(box.bytes, 7)',
    changed: true,
  },
  {
    name: 'a fixed call tuple retains the actual receiver',
    called: 'fill.call(...([box.bytes, 7] as const))',
    changed: true,
  },
  {
    name: 'an imported typed array set changes its receiver',
    helper: 'export const set = Uint8Array.prototype.set;',
    imports: "import { set } from '@/native-helper';",
    called: 'set.call(box.bytes, [7])',
    changed: true,
  },
  {
    name: 'an imported ordinary source method remains quiet',
    helper: 'export function fill(this: Uint8Array, _value: number): Uint8Array { return this; }',
    called: 'fill.call(box.bytes, 7)',
    changed: false,
  },
  {
    name: 'a producer lexical native shadow remains ordinary',
    helper:
      'const Uint8Array = { prototype: { fill(this: unknown, _value: number): unknown { return this; } } }; export const fill = Uint8Array.prototype.fill;',
    called: 'fill.call(box.bytes, 7)',
    changed: false,
  },
  {
    name: 'a known receiver survives an unread tail',
    called: 'function tail(): [number] { return [7]; } fill.call(box.bytes, ...tail())',
    changed: true,
  },
];

/** Explicit receivers stay visible through source-known immutable imported native methods. */
/**
 * Rows Node shows quiet that the compile refuses all the same. Known precision gap: a source
 * function named like a native method (`fill`) is borrowed with another object as its receiver
 * (`fill.call(box.bytes, 7)`), and the compile counts that receiver as written.
 */
const REFUSED_ANYWAY: ReadonlySet<string> = new Set([
  'an imported ordinary source method remains quiet',
  'a producer lexical native shadow remains ordinary',
]);

describe('imported native receiver aliases retain their actual targets', () => {
  const { apps, compile } = compilerApplications();
  const observations: unknown[] = [];

  afterAll(() => {
    const record = process.env['IMPORTED_NATIVE_RECEIVER_OBSERVATIONS'];
    if (record !== undefined) writeFileSync(record, JSON.stringify(observations, null, 2));
  });

  it.each(CASES)('$name', async (row) => {
    const holder = "export function box() {} box.viewer = ''; box.bytes = new Uint8Array(4);";
    const helper = row.helper ?? 'export const fill = Uint8Array.prototype.fill;';
    const barrel = row.barrel ?? "export { fill } from '@/native-helper';";
    // Only the reexport row needs its barrel; do not create invalid unused export names elsewhere.
    const modules: readonly (readonly [string, string])[] = [
      ['viewer-box.ts', holder],
      ['native-helper.ts', helper],
      ...(row.barrel === undefined ? [] : [['native-barrel.ts', barrel] as const]),
      [
        'viewer-store.ts',
        [
          "import { box } from '@/viewer-box';",
          row.imports ?? "import { fill } from '@/native-helper';",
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
      viewer: '',
      first: row.changed ? BYTE.changed : 0,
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

    const refused = row.changed || REFUSED_ANYWAY.has(row.name);

    expect(board?.shared).toBe(!refused);
    expect(
      /writes between calls|a member of which code may change/u.test(board?.private ?? ''),
    ).toBe(refused);
  });
});
