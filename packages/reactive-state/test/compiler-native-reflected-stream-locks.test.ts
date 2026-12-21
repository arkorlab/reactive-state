import { writeFileSync } from 'node:fs';
import path from 'node:path';

import { JsxEmit, ModuleKind, ModuleResolutionKind } from 'typescript/sync';
import { afterAll, describe, expect, it } from 'vitest';

import { openTypeScript } from '../src/compiler/index.ts';
import type { RouteRegistration } from '../src/routing.ts';
import { application, node, output } from './fixtures/application.ts';
import { compilerApplications } from './support/compiler-applications.ts';

/** Native reader and writer construction alone retains its stream argument's lock. */
interface Case {
  readonly name: string;
  readonly called: string;
  readonly stream: 'source' | 'bytes' | 'sink';
  readonly nativeLocked: boolean;
  readonly shared: boolean;
}

const CASES: readonly Case[] = [
  {
    name: 'native Reflect construction locks the retained default reader source',
    stream: 'source',
    called:
      'Reflect.construct(ReadableStreamDefaultReader, [box.source]); return box.source.locked;',
    nativeLocked: true,
    shared: false,
  },
  {
    name: 'native Reflect construction locks the retained BYOB byte source',
    stream: 'bytes',
    called: 'Reflect.construct(ReadableStreamBYOBReader, [box.bytes]); return box.bytes.locked;',
    nativeLocked: true,
    shared: false,
  },
  {
    name: 'native Reflect construction locks the retained writer sink',
    stream: 'sink',
    called: 'Reflect.construct(WritableStreamDefaultWriter, [box.sink]); return box.sink.locked;',
    nativeLocked: true,
    shared: false,
  },
  {
    name: 'whole native Reflect and reader constructor aliases retain the stream lock',
    stream: 'source',
    called:
      'const construct = Reflect.construct; const Reader = ReadableStreamDefaultReader; construct(Reader, [box.source]); return box.source.locked;',
    nativeLocked: true,
    shared: false,
  },
  {
    name: 'a selected native Reflect alias retains a fixed BYOB argument tuple',
    stream: 'bytes',
    called:
      'const namespace = Reflect; const { construct: make } = namespace; const args = [box.bytes] as const; make(globalThis.ReadableStreamBYOBReader, args); return box.bytes.locked;',
    nativeLocked: true,
    shared: false,
  },
  {
    name: 'a reflected fixed tuple with an explicit new target retains the stream lock',
    stream: 'source',
    called:
      'const args = [box.source] as const; Reflect.construct(ReadableStreamDefaultReader, args, ReadableStreamDefaultReader); return box.source.locked;',
    nativeLocked: true,
    shared: false,
  },
];

describe('reflected native stream constructors retain their stream locks', () => {
  const { apps, compile } = compilerApplications();
  const observations: unknown[] = [];

  afterAll(() => {
    const record = process.env['NATIVE_REFLECTED_STREAM_LOCK_OBSERVATIONS'];
    if (record !== undefined) writeFileSync(record, JSON.stringify(observations, null, 2));
  });

  it.each(CASES)('$name', async (row) => {
    const holder =
      "export function box() {} box.source = new ReadableStream<unknown>(); box.bytes = new ReadableStream({ type: 'bytes' }); box.sink = new WritableStream<unknown>();";
    const app = await application({
      'viewer-box.ts': holder,
      'viewer-store.ts': [
        "'use server';",
        "import { box } from '@/viewer-box';",
        `export async function rememberViewer(): Promise<boolean> { ${row.called}; }`,
      ].join('\n'),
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
      'viewer-box.ts',
      'viewer-store.ts',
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

    const nativeSource = `${holder.replaceAll('export ', '')} const before = box.${row.stream}.locked; async function run() { ${row.called}; } const during = await run(); await new Promise<void>((resolve) => setTimeout(resolve, 0)); console.log(JSON.stringify({ before, during, after: box.${row.stream}.locked }));`;
    const native = node(
      [
        "import { stripTypeScriptTypes } from 'node:module';",
        `const code = stripTypeScriptTypes(${JSON.stringify(nativeSource)}, { mode: 'strip' });`,
        "await import('data:text/javascript;base64,' + Buffer.from(code).toString('base64'));",
      ].join('\n'),
      app.root,
    );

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
