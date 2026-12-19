import { writeFileSync } from 'node:fs';
import path from 'node:path';

import { JsxEmit, ModuleKind, ModuleResolutionKind } from 'typescript/sync';
import { afterAll, describe, expect, it } from 'vitest';

import { openTypeScript } from '../src/compiler/index.ts';
import type { RouteRegistration } from '../src/routing.ts';
import { application, node, output } from './fixtures/application.ts';
import { compilerApplications } from './support/compiler-applications.ts';

/** Bound native reader and writer constructions retain their actual stream lock. */
interface Case {
  readonly name: string;
  readonly called: string;
  readonly stream: 'source' | 'bytes' | 'sink';
  readonly nativeLocked: boolean;
  readonly shared: boolean;
}

const CASES: readonly Case[] = [
  {
    name: 'a captured bound default reader locks its retained stream',
    stream: 'source',
    called:
      'const Reader = ReadableStreamDefaultReader.bind(undefined, box.source); new Reader(); return box.source.locked;',
    nativeLocked: true,
    shared: false,
  },
  {
    name: 'a captured bound BYOB reader locks its retained byte stream',
    stream: 'bytes',
    called:
      'const Reader = ReadableStreamBYOBReader.bind(undefined, box.bytes); new Reader(); return box.bytes.locked;',
    nativeLocked: true,
    shared: false,
  },
  {
    name: 'a captured bound default writer locks its retained sink',
    stream: 'sink',
    called:
      'const Writer = WritableStreamDefaultWriter.bind(undefined, box.sink); new Writer(); return box.sink.locked;',
    nativeLocked: true,
    shared: false,
  },
  {
    name: 'an immediately constructed bound reader locks its retained stream',
    stream: 'source',
    called:
      'new (ReadableStreamDefaultReader.bind(undefined, box.source))(); return box.source.locked;',
    nativeLocked: true,
    shared: false,
  },
  {
    name: 'immutable aliases of a bound reader retain its captured stream',
    stream: 'source',
    called:
      'const Original = ReadableStreamDefaultReader; const Bound = Original.bind(undefined, box.source); const Reader = Bound; new Reader(); return box.source.locked;',
    nativeLocked: true,
    shared: false,
  },
  {
    name: 'a receiver-only reader binding locks its construction-time stream',
    stream: 'source',
    called:
      'const Reader = ReadableStreamDefaultReader.bind(undefined); new Reader(box.source); return box.source.locked;',
    nativeLocked: true,
    shared: false,
  },
  {
    name: 'Reflect construction of a bound BYOB reader locks its captured stream',
    stream: 'bytes',
    called:
      'const Reader = ReadableStreamBYOBReader.bind(undefined, box.bytes); Reflect.construct(Reader, []); return box.bytes.locked;',
    nativeLocked: true,
    shared: false,
  },
  {
    name: 'a later bound layer supplies the retained stream after a receiver-only binding',
    stream: 'source',
    called:
      'const First = ReadableStreamDefaultReader.bind(undefined); const Second = First.bind(undefined, box.source); new Second(); return box.source.locked;',
    nativeLocked: true,
    shared: false,
  },
  {
    // Known precision gap: a lexical class shadows the platform name `WritableStreamDefaultWriter`
    // and its bound constructor is called with a retained sink; the compile does not resolve the
    // lexical class through `bind` and refuses the route (`writes between calls`).
    name: 'a bound lexical writer shadow leaves its retained sink quiet',
    stream: 'sink',
    called:
      'class WritableStreamDefaultWriter { constructor(_sink: WritableStream<unknown>) {} } const Writer = WritableStreamDefaultWriter.bind(undefined, box.sink); new Writer(); return box.sink.locked;',
    nativeLocked: false,
    shared: false,
  },
  {
    // Known precision gap: a bound native reader constructor is bound again with a retained stream
    // (an alias chain `First.bind(…)`); the compile does not follow the chain and refuses the route
    // (`writes between calls`).
    name: 'an earlier fresh bound stream wins over a later retained argument',
    stream: 'source',
    called:
      'const First: new (ignored?: ReadableStream<unknown>) => ReadableStreamDefaultReader<unknown> = ReadableStreamDefaultReader.bind(undefined, new ReadableStream<unknown>()); const Second = First.bind(undefined, box.source); new Second(); return box.source.locked;',
    nativeLocked: false,
    shared: false,
  },
];

describe('bound native stream constructors retain argument writes', () => {
  const { apps, compile } = compilerApplications();
  const observations: unknown[] = [];

  afterAll(() => {
    const record = process.env['NATIVE_BOUND_STREAM_CONSTRUCTOR_OBSERVATIONS'];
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
