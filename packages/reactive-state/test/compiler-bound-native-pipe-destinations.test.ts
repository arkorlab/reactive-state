import { writeFileSync } from 'node:fs';
import path from 'node:path';

import { JsxEmit, ModuleKind, ModuleResolutionKind } from 'typescript/sync';
import { afterAll, describe, expect, it } from 'vitest';

import { openTypeScript } from '../src/compiler/index.ts';
import type { RouteRegistration } from '../src/routing.ts';
import { application, node, output } from './fixtures/application.ts';
import { compilerApplications } from './support/compiler-applications.ts';

/** Invoked native pipe bindings retain their writable destination's synchronous lock. */
interface Case {
  readonly name: string;
  readonly called: string;
  readonly nativeLocked: boolean;
  readonly shared: boolean;
}

const CASES: readonly Case[] = [
  {
    name: 'a captured prototype pipeTo binding locks its retained destination',
    called:
      'const source = new ReadableStream<string>({ start(controller) { controller.close(); } }); const pipe = ReadableStream.prototype.pipeTo.bind(source, box.sink); const done = pipe(); const during = box.sink.locked; await done; return during;',
    nativeLocked: true,
    shared: false,
  },
  {
    name: 'an invocation argument supplies the bound pipe destination',
    called:
      'const source = new ReadableStream<string>({ start(controller) { controller.close(); } }); const pipe = ReadableStream.prototype.pipeTo.bind(source); const done = pipe(box.sink); const during = box.sink.locked; await done; return during;',
    nativeLocked: true,
    shared: false,
  },
  {
    name: 'an immediately invoked native binding retains its destination',
    called:
      'const source = new ReadableStream<string>({ start(controller) { controller.close(); } }); const done = ReadableStream.prototype.pipeTo.bind(source, box.sink)(); const during = box.sink.locked; await done; return during;',
    nativeLocked: true,
    shared: false,
  },
  {
    name: 'a whole native callable alias retains its bound destination',
    called:
      'const source = new ReadableStream<string>({ start(controller) { controller.close(); } }); const native = ReadableStream.prototype.pipeTo; const pipe = native.bind(source, box.sink); const done = pipe(); const during = box.sink.locked; await done; return during;',
    nativeLocked: true,
    shared: false,
  },
  {
    name: 'a source known native instance pipe binding retains its destination',
    called:
      'const source = new ReadableStream<string>({ start(controller) { controller.close(); } }); const pipe = source.pipeTo.bind(source, box.sink); const done = pipe(); const during = box.sink.locked; await done; return during;',
    nativeLocked: true,
    shared: false,
  },
  {
    name: 'a whole native instance method alias retains its bound destination',
    called:
      'const source = new ReadableStream<string>({ start(controller) { controller.close(); } }); const native = source.pipeTo; const pipe = native.bind(source, box.sink); const done = pipe(); const during = box.sink.locked; await done; return during;',
    nativeLocked: true,
    shared: false,
  },
  {
    name: 'a captured pipeThrough pair retains its writable destination',
    called:
      'const source = new ReadableStream<string>({ start(controller) { controller.close(); } }); const pair = { writable: box.sink, readable: new ReadableStream<string>({ start(controller) { controller.close(); } }) }; const pipe = ReadableStream.prototype.pipeThrough.bind(source, pair); const output = pipe(); const during = box.sink.locked; await output.cancel(); return during;',
    nativeLocked: true,
    shared: false,
  },
  {
    name: 'an invocation pair supplies the bound pipeThrough writable',
    called:
      'const source = new ReadableStream<string>({ start(controller) { controller.close(); } }); const pair = { writable: box.sink, readable: new ReadableStream<string>({ start(controller) { controller.close(); } }) }; const pipe = ReadableStream.prototype.pipeThrough.bind(source); const output = pipe(pair); const during = box.sink.locked; await output.cancel(); return during;',
    nativeLocked: true,
    shared: false,
  },
  {
    name: 'a fixed binding argument tuple retains its native destination',
    called:
      'const source = new ReadableStream<string>({ start(controller) { controller.close(); } }); const pipe = ReadableStream.prototype.pipeTo.bind(...([source, box.sink] as const)); const done = pipe(); const during = box.sink.locked; await done; return during;',
    nativeLocked: true,
    shared: false,
  },
  {
    name: 'a captured pipe destination survives an unread later bound tail',
    called:
      'const source = new ReadableStream<string>({ start(controller) { controller.close(); } }); function tail(): [] { return []; } const pipe = ReadableStream.prototype.pipeTo.bind(...([source, box.sink] as const), ...tail()); const done = pipe(); const during = box.sink.locked; await done; return during;',
    nativeLocked: true,
    shared: false,
  },
];

describe('invoked bound native pipe destination writes', () => {
  const { apps, compile } = compilerApplications();
  const observations: unknown[] = [];

  afterAll(() => {
    const record = process.env['NATIVE_BOUND_PIPE_DESTINATION_OBSERVATIONS'];
    if (record !== undefined) writeFileSync(record, JSON.stringify(observations, null, 2));
  });

  it.each(CASES)('$name', async (row) => {
    const holder = 'export function box() {} box.sink = new WritableStream<string>();';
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
        '  return <section data-locked={String(box.sink.locked)}>{children}</section>;',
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

    const nativeSource = `${holder.replaceAll('export ', '')} const before = box.sink.locked; async function run() { ${row.called}; } const during = await run(); await new Promise<void>((resolve) => setTimeout(resolve, 0)); console.log(JSON.stringify({ before, during, after: box.sink.locked }));`;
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

    expect(witnessed).toStrictEqual({ before: false, during: row.nativeLocked, after: false });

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
      expectedNativeLockedDuringPipe: row.nativeLocked,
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
