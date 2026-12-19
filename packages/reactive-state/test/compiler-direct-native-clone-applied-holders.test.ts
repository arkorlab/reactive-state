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
  readonly holder?: string;
  readonly helper?: string;
  readonly imports?: string;
  readonly barrel?: string;
  readonly options?: string;
  readonly called: string;
  readonly changed: boolean;
  readonly private?: boolean;
}

const BUFFER = { bytes: 4 } as const;
const CASES: readonly Case[] = [
  {
    name: 'a direct native Reflect.apply clone retains its imported argument holder',
    called: 'Reflect.apply(structuredClone, undefined, box.args);',
    changed: true,
  },
  {
    name: 'a direct native apply clone retains its imported argument holder',
    called: 'structuredClone.apply(undefined, box.args);',
    changed: true,
  },
  {
    name: 'a direct native clone argument spread retains its imported transfer holder',
    called: 'structuredClone(...box.args);',
    changed: true,
  },
  {
    name: 'an invoked native bound clone retains its opaque captured argument holder',
    called: 'const copy = structuredClone.bind(undefined, ...box.args); copy();',
    changed: true,
  },
  {
    name: 'a globalThis native clone apply retains its imported argument holder',
    called: 'globalThis.structuredClone.apply(undefined, box.args);',
    changed: true,
  },
  {
    name: 'an opaque native apply holder remains a conservative possible transfer origin',
    holder:
      'export function box() {} box.buffer = new ArrayBuffer(4); box.args = [box.buffer, { transfer: [] }] as [unknown, StructuredSerializeOptions];',
    called: 'Reflect.apply(structuredClone, undefined, box.args);',
    changed: false,
    private: true,
  },
];

/** Direct native clone wrappers retain actual transfer holders and explicit conservative policy. */
describe('direct native clone applied holders retain transfer-list writes', () => {
  const { apps, compile } = compilerApplications();
  const observations: unknown[] = [];

  afterAll(() => {
    const record = process.env['DIRECT_NATIVE_CLONE_OBSERVATIONS'];
    if (record !== undefined) writeFileSync(record, JSON.stringify(observations, null, 2));
  });

  it.each(CASES)('$name', async (row) => {
    const holder =
      row.holder ??
      'export function box() {} box.buffer = new ArrayBuffer(4); box.args = [{}, { transfer: [box.buffer] }] as [unknown, StructuredSerializeOptions];';
    const helper = row.helper ?? 'export const clone = structuredClone;';
    const barrel = row.barrel ?? "export { clone } from '@/native-helper';";
    // Only the reexport row needs its barrel; do not create invalid unused export names elsewhere.
    const modules: readonly (readonly [string, string])[] = [
      ['viewer-box.ts', holder],
      ...(row.options === undefined
        ? []
        : [['clone-options.ts', `import { box } from '@/viewer-box';\n${row.options}`] as const]),
      ['native-helper.ts', helper],
      ...(row.barrel === undefined ? [] : [['native-barrel.ts', barrel] as const]),
      [
        'viewer-store.ts',
        [
          "import { box } from '@/viewer-box';",
          row.imports ?? '',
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
        '  return <section data-bytes={String(box.buffer.byteLength)}>{children}</section>;',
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
        'const before = box.buffer.byteLength;',
        "rememberViewer('private');",
        'console.log(JSON.stringify({ before, after: box.buffer.byteLength }));',
      ].join('\n'),
      app.root,
    );

    expect(native.status).toBe(0);

    const witnessed = JSON.parse(native.stdout.trim()) as {
      readonly before: number;
      readonly after: number;
    };

    expect(witnessed).toStrictEqual({
      before: BUFFER.bytes,
      after: row.changed ? 0 : BUFFER.bytes,
    });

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

    const privateState = row.private ?? row.changed;

    expect(board?.shared).toBe(!privateState);
    expect(
      /writes between calls|a member of which code may change/u.test(board?.private ?? ''),
    ).toBe(privateState);
  });
});
