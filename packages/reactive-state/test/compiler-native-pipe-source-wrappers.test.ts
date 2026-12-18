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
  /**
   * The case writes `Object.prototype.body`, or a native prototype by a descriptor the compile
   * cannot read, so any read of an object may reach it: the compile refuses the route as `reads
   * \`Object.prototype\`` and names no write of the sink.
   */
  readonly prototype?: true;
}

const CASES: readonly Case[] = [
  {
    name: 'a native response body retains its pipe destination',
    called:
      "const source = new Response('x').body!; const done = source.pipeTo(box.sink); const during = box.sink.locked; await done; return during;",
    nativeLocked: true,
    shared: false,
  },
  {
    name: 'a native Request body pipeTo retains its writable destination',
    called:
      "const source = new Request('https://example.test/', { method: 'POST', body: 'x' }).body!; const done = source.pipeTo(box.sink); const during = box.sink.locked; await done; return during;",
    nativeLocked: true,
    shared: false,
  },
  {
    name: 'a native Response json body retains its writable destination',
    called:
      "const make = Response.json; const source = make({ value: 'x' }).body!; const done = source.pipeTo(box.sink); const during = box.sink.locked; await done; return during;",
    nativeLocked: true,
    shared: false,
  },
  {
    name: 'a destructured body from a constructor alias retains its pipe destination',
    called:
      "const Body = Response; const response = new Body('x'); const { body } = response; const source = body!; const done = source.pipeTo(box.sink); const during = box.sink.locked; await done; return during;",
    nativeLocked: true,
    shared: false,
  },
  {
    name: 'a Response body pipeThrough retains its writable pair field',
    called:
      "const source = new Response('x').body!; const pair = { writable: box.sink, readable: new ReadableStream<Uint8Array>({ start(controller) { controller.close(); } }) }; const output = source.pipeThrough(pair); const during = box.sink.locked; await output.cancel(); return during;",
    nativeLocked: true,
    shared: false,
  },
  {
    name: 'a computed body method binding retains its wrapped destination',
    called:
      "const key = `body`; const source = new Response('x')[key]!; const pipe = source['pipeTo'].bind(source, box.sink); const done = pipe.call(undefined); const during = box.sink.locked; await done; return during;",
    nativeLocked: true,
    shared: false,
  },
  {
    name: 'a call wrapper invokes its captured pipe destination',
    called:
      'const source = new ReadableStream<string>({ start(controller) { controller.close(); } }); const pipe = ReadableStream.prototype.pipeTo.bind(source, box.sink); const done = pipe.call(undefined); const during = box.sink.locked; await done; return during;',
    nativeLocked: true,
    shared: false,
  },
  {
    name: 'an apply wrapper invokes a captured native pipe destination',
    called:
      'const source = new ReadableStream<string>({ start(controller) { controller.close(); } }); const pipe = ReadableStream.prototype.pipeTo.bind(source, box.sink); const done = pipe.apply(undefined, []); const during = box.sink.locked; await done; return during;',
    nativeLocked: true,
    shared: false,
  },
  {
    name: 'a Reflect apply wrapper invokes a captured native pipe destination',
    called:
      'const source = new ReadableStream<string>({ start(controller) { controller.close(); } }); const pipe = ReadableStream.prototype.pipeTo.bind(source, box.sink); const done = Reflect.apply(pipe, undefined, []); const during = box.sink.locked; await done; return during;',
    nativeLocked: true,
    shared: false,
  },
  {
    name: 'a call wrapper supplies an invocation time native destination',
    called:
      'const source = new ReadableStream<string>({ start(controller) { controller.close(); } }); const pipe = ReadableStream.prototype.pipeTo.bind(source); const done = pipe.call(undefined, box.sink); const during = box.sink.locked; await done; return during;',
    nativeLocked: true,
    shared: false,
  },
  {
    name: 'an apply wrapper supplies an invocation time native destination',
    called:
      'const source = new ReadableStream<string>({ start(controller) { controller.close(); } }); const pipe = ReadableStream.prototype.pipeTo.bind(source); const done = pipe.apply(undefined, [box.sink]); const during = box.sink.locked; await done; return during;',
    nativeLocked: true,
    shared: false,
  },
  {
    name: 'a whole bound alias retains a Reflect applied invocation destination',
    called:
      'const source = new ReadableStream<string>({ start(controller) { controller.close(); } }); const pipe = ReadableStream.prototype.pipeTo.bind(source); const run = pipe; const done = Reflect.apply(run, undefined, [box.sink]); const during = box.sink.locked; await done; return during;',
    nativeLocked: true,
    shared: false,
  },
  {
    name: 'a whole bound-result alias retains its captured pipe destination',
    called:
      'const source = new ReadableStream<string>({ start(controller) { controller.close(); } }); const pipe = ReadableStream.prototype.pipeTo.bind(source, box.sink); const run = pipe; const done = run(); const during = box.sink.locked; await done; return during;',
    nativeLocked: true,
    shared: false,
  },
  {
    name: 'a wrapped invocation remains possible beyond an unread captured tail',
    called:
      'const source = new ReadableStream<string>({ start(controller) { controller.close(); } }); function tail(): [] { return []; } const pipe = ReadableStream.prototype.pipeTo.bind(source, ...tail()); const done = pipe.call(undefined, box.sink); const during = box.sink.locked; await done; return during;',
    nativeLocked: true,
    shared: false,
  },
  {
    name: 'an applied binding retains its destination after an unread captured spread',
    called:
      'const source = new ReadableStream<string>({ start(controller) { controller.close(); } }); function tail(): [] { return []; } const pipe = ReadableStream.prototype.pipeTo.bind(source, ...tail(), box.sink); const done = pipe.apply(undefined, []); const during = box.sink.locked; await done; return during;',
    nativeLocked: true,
    shared: false,
  },
  {
    // Known precision gap: a bound native `pipeTo` with a spread tail is run through
    // `Reflect.apply` with a retained options object; the compile cannot place the spread and
    // refuses the route (`writes between calls`).
    name: 'fixed fresh captured destinations do not turn Reflect invocation options into writes',
    called:
      'const source = new ReadableStream<string>({ start(controller) { controller.close(); } }); function tail(): [] { return []; } const pipe = ReadableStream.prototype.pipeTo.bind(source, new WritableStream<string>(), ...tail()); const done = Reflect.apply(pipe, undefined, [box.sink as unknown as StreamPipeOptions]); const during = box.sink.locked; await done; return during;',
    nativeLocked: false,
    shared: false,
  },
  {
    // Known precision gap: a lexical class shadows the platform name `Response` and holds an
    // ordinary object in a field; the compile does not resolve it and refuses the route (`writes
    // between calls`).
    name: 'a local Response body method keeps its ordinary quiet behavior',
    called:
      'class Response { body = { pipeTo(_destination: WritableStream<string>) { return Promise.resolve(); } }; } const source = new Response().body; const done = source.pipeTo(box.sink); const during = box.sink.locked; await done; return during;',
    nativeLocked: false,
    shared: false,
  },
  {
    name: 'a wrapped own quiet native pipe stays explicitly conservatively private',
    called:
      'const source = new ReadableStream<string>({ start(controller) { controller.close(); } }); source.pipeTo = () => Promise.resolve(); const pipe = source.pipeTo.bind(source, box.sink); const done = pipe.call(undefined); const during = box.sink.locked; await done; return during;',
    nativeLocked: false,
    shared: false,
  },
  {
    name: 'a bodyless Response optional pipe remains conservatively private',
    called:
      'const source = new Response().body; const done = source?.pipeTo(box.sink); const during = box.sink.locked; await done; return during;',
    nativeLocked: false,
    shared: false,
  },
  {
    name: 'a bodyless Request optional pipe remains conservatively private',
    called:
      "const source = new Request('https://example.test/').body; const done = source?.pipeTo(box.sink); const during = box.sink.locked; await done; return during;",
    nativeLocked: false,
    shared: false,
  },
];

describe('native pipe body and bound invocation writes', () => {
  const { apps, compile } = compilerApplications();
  const observations: unknown[] = [];

  afterAll(() => {
    const record = process.env['NATIVE_PIPE_FORM_OBSERVATIONS'];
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

    const reason =
      row.prototype === true
        ? /reads `Object\.prototype`/u
        : /writes between calls|a member of which code may change/u;

    expect(reason.test(board?.private ?? '')).toBe(!row.shared);
  });
});
