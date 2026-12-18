import { writeFileSync } from 'node:fs';
import path from 'node:path';

import { JsxEmit, ModuleKind, ModuleResolutionKind } from 'typescript/sync';
import { afterAll, describe, expect, it } from 'vitest';

import { openTypeScript } from '../src/compiler/index.ts';
import type { RouteRegistration } from '../src/routing.ts';
import { application, node, output } from './fixtures/application.ts';
import { compilerApplications } from './support/compiler-applications.ts';

/** Imported reflection-operation aliases retain native reader and writer construction locks. */
interface Case {
  readonly name: string;
  readonly helper?: string;
  readonly imports?: string;
  readonly barrel?: string;
  readonly called: string;
  readonly stream: 'source' | 'bytes' | 'sink';
  readonly nativeLocked: boolean;
  readonly shared: boolean;
}

const CASES: readonly Case[] = [
  {
    name: 'imported-construct-reader',
    called: 'construct(ReadableStreamDefaultReader, [box.source]); return box.source.locked;',
    stream: 'source',
    nativeLocked: true,
    shared: false,
  },
  {
    name: 'imported-construct-call-reader',
    called:
      'construct.call(Reflect, ReadableStreamDefaultReader, [box.source]); return box.source.locked;',
    stream: 'source',
    nativeLocked: true,
    shared: false,
  },
  {
    name: 'namespace-construct-apply-byob',
    imports: "import * as native from '@/native-helper';",
    called:
      'native.construct.apply(Reflect, [ReadableStreamBYOBReader, [box.bytes]]); return box.bytes.locked;',
    stream: 'bytes',
    nativeLocked: true,
    shared: false,
  },
  {
    name: 'reexport-reflect-apply-writer',
    barrel: "export { construct as make } from '@/native-helper';",
    imports: "import { make } from '@/native-barrel';",
    called:
      'Reflect.apply(make, Reflect, [WritableStreamDefaultWriter, [box.sink]]); return box.sink.locked;',
    stream: 'sink',
    nativeLocked: true,
    shared: false,
  },
  {
    name: 'bound-imported-construct-reader',
    called:
      'const make = construct.bind(Reflect, ReadableStreamDefaultReader, [box.source]); make(); return box.source.locked;',
    stream: 'source',
    nativeLocked: true,
    shared: false,
  },
];

describe('imported reflection operations retain stream locks', () => {
  const { apps, compile } = compilerApplications();
  const observations: unknown[] = [];

  afterAll(() => {
    const record = process.env['IMPORTED_REFLECT_CONSTRUCT_OBSERVATIONS'];
    if (record !== undefined) writeFileSync(record, JSON.stringify(observations, null, 2));
  });

  it.each(CASES)('$name', async (row) => {
    const holder =
      "export function box() {} box.source = new ReadableStream<unknown>(); box.bytes = new ReadableStream({ type: 'bytes' }); box.sink = new WritableStream<unknown>();";
    const helper = row.helper ?? 'export const construct = Reflect.construct;';
    const modules: readonly (readonly [string, string])[] = [
      ['viewer-box.ts', holder],
      ['native-helper.ts', helper],
      ...(row.barrel === undefined ? [] : [['native-barrel.ts', row.barrel] as const]),
      [
        'viewer-store.ts',
        [
          "'use server';",
          "import { box } from '@/viewer-box';",
          row.imports ?? "import { construct } from '@/native-helper';",
          `export async function rememberViewer(): Promise<boolean> { ${row.called}; }`,
        ].join('\n'),
      ],
    ];
    const app = await application({
      ...Object.fromEntries(modules),
      'app/api/remember/route.ts': [
        "import { rememberViewer } from '@/viewer-store';",
        'export async function GET() { await rememberViewer(); return new Response(); }',
      ].join('\n'),
      'app/boards/layout.tsx': [
        "import type { ReactNode } from 'react';",
        "import { box } from '@/viewer-box';",
        'export default function Layout({ children }: { children: ReactNode }) {',
        '  return <section data-locked={String(box.STREAM.locked)}>{children}</section>;'.replaceAll(
          'STREAM',
          () => row.stream,
        ),
        '}',
      ].join('\n'),
    });
    apps.push(app);
    const files = [
      ...modules.map(([name]) => name),
      'app/api/remember/route.ts',
      'app/boards/layout.tsx',
    ].map((file) => path.join(app.src, file));
    using api = openTypeScript(app.root);
    using program = api.createProgram(files, {
      jsx: JsxEmit.ReactJSX,
      lib: ['lib.es2024.d.ts', 'lib.dom.d.ts', 'lib.dom.asynciterable.d.ts'],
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

    expect(diagnostics.map(({ code, text }) => ({ code, text }))).toStrictEqual([]);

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
        `const before = box.${row.stream}.locked;`,
        'const during = await rememberViewer();',
        'await new Promise((resolve) => setTimeout(resolve, 0));',
        `console.log(JSON.stringify({ before, during, after: box.${row.stream}.locked }));`,
      ].join('\n'),
      app.root,
    );

    expect(native.error).toBeUndefined();
    expect(native.status).toBe(0);

    const witnessed = JSON.parse(native.stdout.trim()) as {
      readonly before: boolean;
      readonly during: boolean;
      readonly after: boolean;
    };

    expect(witnessed).toStrictEqual({
      before: false,
      during: row.nativeLocked,
      after: row.nativeLocked,
    });

    const compiled = compile(app);
    const manifest = JSON.parse(output(compiled, app, 'manifest.json')) as {
      readonly routes: readonly RouteRegistration[];
    };
    const board = manifest.routes.find((route) => route.route === '/boards/[projectId]');
    observations.push({
      name: row.name,
      diagnostics: diagnostics.length,
      native: witnessed,
      refusals: compiled.refusals,
      board,
      expectedNativeLockedByConstructor: row.nativeLocked,
      expectedShared: row.shared,
    });

    expect(compiled.refusals).toStrictEqual([]);
    expect(board).toBeDefined();
    expect(board?.shared).toBe(row.shared);
    expect(
      /writes between calls|a member of which code may change/u.test(board?.private ?? ''),
    ).toBe(!row.shared);
  });
});
