import { writeFileSync } from 'node:fs';
import path from 'node:path';

import { JsxEmit, ModuleKind, ModuleResolutionKind } from 'typescript/sync';
import { afterAll, describe, expect, it } from 'vitest';

import { openTypeScript } from '../src/compiler/index.ts';
import type { RouteRegistration } from '../src/routing.ts';
import { application, node, output } from './fixtures/application.ts';
import { compilerApplications } from './support/compiler-applications.ts';

/** Native pipe operations retain their writable destination's synchronous lock. */
interface Case {
  readonly name: string;
  readonly called: string;
  readonly nativeLocked: boolean;
  readonly shared: boolean;
}

const CASES: readonly Case[] = [
  {
    name: 'a native pipeTo locks its retained writable destination',
    called:
      'const source = new ReadableStream<string>({ start(controller) { controller.close(); } }); const done = source.pipeTo(box.sink); const during = box.sink.locked; await done; return during;',
    nativeLocked: true,
    shared: false,
  },
  {
    name: 'a whole destination alias retains its native lock',
    called:
      'const source = new ReadableStream<string>({ start(controller) { controller.close(); } }); const destination = box.sink; const done = source.pipeTo(destination); const during = box.sink.locked; await done; return during;',
    nativeLocked: true,
    shared: false,
  },
  {
    name: 'a fixed pipe argument tuple retains the writable destination',
    called:
      'const source = new ReadableStream<string>({ start(controller) { controller.close(); } }); const args = [box.sink] as const; const done = source.pipeTo(...args); const during = box.sink.locked; await done; return during;',
    nativeLocked: true,
    shared: false,
  },
  {
    name: 'a pipeThrough own writable field retains its destination',
    called:
      'const source = new ReadableStream<string>({ start(controller) { controller.close(); } }); const pair = { writable: box.sink, readable: new ReadableStream<string>({ start(controller) { controller.close(); } }) }; const output = source.pipeThrough(pair); const during = box.sink.locked; await output.cancel(); return during;',
    nativeLocked: true,
    shared: false,
  },
  {
    name: 'a whole pipeThrough pair alias retains its writable field',
    called:
      'const source = new ReadableStream<string>({ start(controller) { controller.close(); } }); const pair = { writable: box.sink, readable: new ReadableStream<string>({ start(controller) { controller.close(); } }) }; const selected = pair; const output = source.pipeThrough(selected); const during = box.sink.locked; await output.cancel(); return during;',
    nativeLocked: true,
    shared: false,
  },
  {
    name: 'a borrowed native pipeTo call locks its destination',
    called:
      'const source = new ReadableStream<string>({ start(controller) { controller.close(); } }); const done = ReadableStream.prototype.pipeTo.call(source, box.sink); const during = box.sink.locked; await done; return during;',
    nativeLocked: true,
    shared: false,
  },
  {
    name: 'a native Reflect apply pipeTo retains its destination slot',
    called:
      'const source = new ReadableStream<string>({ start(controller) { controller.close(); } }); const done = Reflect.apply(ReadableStream.prototype.pipeTo, source, [box.sink]); const during = box.sink.locked; await done; return during;',
    nativeLocked: true,
    shared: false,
  },
  {
    name: 'a borrowed native pipeThrough retains its selected writable',
    called:
      'const source = new ReadableStream<string>({ start(controller) { controller.close(); } }); const pair = { writable: box.sink, readable: new ReadableStream<string>({ start(controller) { controller.close(); } }) }; const output = ReadableStream.prototype.pipeThrough.call(source, pair) as ReadableStream<string>; const during = box.sink.locked; await output.cancel(); return during;',
    nativeLocked: true,
    shared: false,
  },
];

describe('native pipe destination writes', () => {
  const { apps, compile } = compilerApplications();
  const observations: unknown[] = [];

  afterAll(() => {
    const record = process.env['NATIVE_PIPE_DESTINATION_OBSERVATIONS'];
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
