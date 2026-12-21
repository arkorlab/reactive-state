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
    name: 'an actual helper argument keeps the opaque applied destination fallback',
    called:
      'const source = new ReadableStream<string>({ start(controller) { controller.close(); } }); function args(): [WritableStream<unknown>, StreamPipeOptions] { return [arguments[0] as WritableStream<unknown>, box.sink as unknown as StreamPipeOptions]; } const done = source.pipeTo.apply(source, (args as (...items: unknown[]) => [WritableStream<unknown>, StreamPipeOptions])(box.sink)); const during = box.sink.locked; await done; return during;',
    nativeLocked: true,
    shared: false,
  },
  {
    name: 'a native instance call wrapper retains its pipe destination',
    called:
      'const source = new ReadableStream<string>({ start(controller) { controller.close(); } }); const done = source.pipeTo.call(source, box.sink); const during = box.sink.locked; await done; return during;',
    nativeLocked: true,
    shared: false,
  },
  {
    name: 'a native instance apply wrapper retains its pipe destination',
    called:
      'const source = new ReadableStream<string>({ start(controller) { controller.close(); } }); const done = source.pipeTo.apply(source, [box.sink]); const during = box.sink.locked; await done; return during;',
    nativeLocked: true,
    shared: false,
  },
  {
    name: 'a native instance Reflect apply retains its pipe destination',
    called:
      'const source = new ReadableStream<string>({ start(controller) { controller.close(); } }); const done = Reflect.apply(source.pipeTo, source, [box.sink]); const during = box.sink.locked; await done; return during;',
    nativeLocked: true,
    shared: false,
  },
  {
    name: 'a whole instance method alias retains its wrapped pipe destination',
    called:
      'const source = new ReadableStream<string>({ start(controller) { controller.close(); } }); const pipe = source.pipeTo; const done = pipe.call(source, box.sink); const during = box.sink.locked; await done; return during;',
    nativeLocked: true,
    shared: false,
  },
  {
    name: 'a native body instance wrapper retains its pipe destination',
    called:
      "const source = new Response('x').body!; const done = source.pipeTo.apply(source, [box.sink]); const during = box.sink.locked; await done; return during;",
    nativeLocked: true,
    shared: false,
  },
  {
    name: 'an instance pipeThrough wrapper retains its writable pair field',
    called:
      'const source = new ReadableStream<string>({ start(controller) { controller.close(); } }); const pair = { writable: box.sink, readable: new ReadableStream<string>({ start(controller) { controller.close(); } }) }; const output = Reflect.apply(source.pipeThrough, source, [pair]); const during = box.sink.locked; await output.cancel(); return during;',
    nativeLocked: true,
    shared: false,
  },
  {
    name: 'a fixed computed native instance method retains its wrapped destination',
    called:
      'const source = new ReadableStream<string>({ start(controller) { controller.close(); } }); const key = `pipeTo`; const done = source[key].call(source, box.sink); const during = box.sink.locked; await done; return during;',
    nativeLocked: true,
    shared: false,
  },
  {
    name: 'a fixed wrapper tuple retains its native instance destination',
    called:
      'const source = new ReadableStream<string>({ start(controller) { controller.close(); } }); const done = source.pipeTo.call(...([source, box.sink] as const)); const during = box.sink.locked; await done; return during;',
    nativeLocked: true,
    shared: false,
  },
  {
    name: 'an opaque applied list retains its possible native destination holder',
    called:
      'const source = new ReadableStream<string>({ start(controller) { controller.close(); } }); function args(): [WritableStream<unknown>] { return [box.sink]; } const done = source.pipeTo.apply(source, args()); const during = box.sink.locked; await done; return during;',
    nativeLocked: true,
    shared: false,
  },
  {
    // Known precision gap: a lexical class shadows the platform name `ReadableStream`; its `pipeTo`
    // is borrowed with `apply` and the compile counts the destination as handed (`writes between
    // calls`).
    name: 'a local ReadableStream shadow leaves its ordinary instance wrapper quiet',
    called:
      'class ReadableStream<T> { pipeTo(_destination: WritableStream<unknown>) { return Promise.resolve(); } } const source = new ReadableStream<string>(); const done = source.pipeTo.apply(source, [box.sink]); const during = box.sink.locked; await done; return during;',
    nativeLocked: false,
    shared: false,
  },
  {
    name: 'a quiet own native instance wrapper remains conservatively private',
    called:
      'const source = new ReadableStream<string>({ start(controller) { controller.close(); } }); source.pipeTo = () => Promise.resolve(); const done = source.pipeTo.call(source, box.sink); const during = box.sink.locked; await done; return during;',
    nativeLocked: false,
    shared: false,
  },
];

describe('native instance pipe wrappers retain destination writes', () => {
  const { apps, compile } = compilerApplications();
  const observations: unknown[] = [];

  afterAll(() => {
    const record = process.env['NATIVE_INSTANCE_PIPE_OBSERVATIONS'];
    if (record !== undefined) writeFileSync(record, JSON.stringify(observations, null, 2));
  });

  it.each(CASES)('$name', async (row) => {
    const holder = 'export function box() {} box.sink = new WritableStream<unknown>();';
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
