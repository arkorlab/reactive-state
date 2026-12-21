import { writeFileSync } from 'node:fs';
import path from 'node:path';

import { JsxEmit, ModuleKind, ModuleResolutionKind } from 'typescript/sync';
import { afterAll, describe, expect, it } from 'vitest';

import { openTypeScript } from '../src/compiler/index.ts';
import type { RouteRegistration } from '../src/routing.ts';
import { application, node, output } from './fixtures/application.ts';
import { compilerApplications } from './support/compiler-applications.ts';

/** Imported native pipe targets retain their destination without changing imported identity. */
interface Case {
  readonly name: string;
  readonly helper?: string;
  readonly imports?: string;
  readonly barrel?: string;
  readonly called: string;
  readonly nativeLocked: boolean;
  readonly shared: boolean;
}

const CASES: readonly Case[] = [
  {
    name: 'an imported pipe call retains its writable destination',
    called:
      'const done = pipe.call(source, box.sink); const during = box.sink.locked; await done; return during;',
    nativeLocked: true,
    shared: false,
  },
  {
    name: 'an imported pipe apply retains its writable destination',
    called:
      'const done = pipe.apply(source, [box.sink]); const during = box.sink.locked; await done; return during;',
    nativeLocked: true,
    shared: false,
  },
  {
    name: 'an imported Reflect applied pipe retains its writable destination',
    called:
      'const done = Reflect.apply(pipe, source, [box.sink]); const during = box.sink.locked; await done; return during;',
    nativeLocked: true,
    shared: false,
  },
  {
    name: 'an invoked imported pipe binding retains its captured destination',
    called:
      'const send = pipe.bind(source, box.sink); const done = send(); const during = box.sink.locked; await done; return during;',
    nativeLocked: true,
    shared: false,
  },
  {
    name: 'an invoked imported pipe binding retains its supplied destination',
    called:
      'const send = pipe.bind(source); const done = send(box.sink); const during = box.sink.locked; await done; return during;',
    nativeLocked: true,
    shared: false,
  },
  {
    name: 'a renamed imported pipe retains its writable destination',
    imports: "import { pipe as send } from '@/native-helper';",
    called:
      'const done = send.call(source, box.sink); const during = box.sink.locked; await done; return during;',
    nativeLocked: true,
    shared: false,
  },
  {
    name: 'a namespace imported pipe retains its writable destination',
    imports: "import * as streams from '@/native-helper';",
    called:
      'const done = streams.pipe.call(source, box.sink); const during = box.sink.locked; await done; return during;',
    nativeLocked: true,
    shared: false,
  },
  {
    name: 'a reexported pipe retains its writable destination',
    imports: "import { send } from '@/native-barrel';",
    barrel: "export { pipe as send } from '@/native-helper';",
    called:
      'const done = send.call(source, box.sink); const during = box.sink.locked; await done; return during;',
    nativeLocked: true,
    shared: false,
  },
  {
    name: 'an imported pipeThrough call retains its writable pair field',
    helper: 'export const pipe = ReadableStream.prototype.pipeThrough;',
    called:
      'const pair = { writable: box.sink, readable: new ReadableStream<unknown>({ start(controller) { controller.close(); } }) }; const output = pipe.call(source, pair); const during = box.sink.locked; await output.cancel(); return during;',
    nativeLocked: true,
    shared: false,
  },
  {
    name: 'an imported pipeThrough apply retains its writable pair field',
    helper: 'export const pipe = ReadableStream.prototype.pipeThrough;',
    called:
      'const pair = { writable: box.sink, readable: new ReadableStream<unknown>({ start(controller) { controller.close(); } }) }; const output = pipe.apply(source, [pair]); const during = box.sink.locked; await output.cancel(); return during;',
    nativeLocked: true,
    shared: false,
  },
  {
    name: 'a Reflect applied imported pipeThrough retains its writable pair field',
    helper: 'export const pipe = ReadableStream.prototype.pipeThrough;',
    called:
      'const pair = { writable: box.sink, readable: new ReadableStream<unknown>({ start(controller) { controller.close(); } }) }; const output = Reflect.apply(pipe, source, [pair]); const during = box.sink.locked; await output.cancel(); return during;',
    nativeLocked: true,
    shared: false,
  },
  {
    name: 'an invoked imported pipeThrough binding retains its writable pair field',
    helper: 'export const pipe = ReadableStream.prototype.pipeThrough;',
    called:
      'const pair = { writable: box.sink, readable: new ReadableStream<unknown>({ start(controller) { controller.close(); } }) }; const send = pipe.bind(source, pair); const output = send(); const during = box.sink.locked; await output.cancel(); return during;',
    nativeLocked: true,
    shared: false,
  },
  {
    name: 'an imported pipe retains the destination returned by its applied helper',
    called:
      'function args(): [WritableStream<unknown>] { return [box.sink]; } const done = pipe.apply(source, args()); const during = box.sink.locked; await done; return during;',
    nativeLocked: true,
    shared: false,
  },
  {
    name: 'an unread captured tail retains an imported invocation destination',
    called:
      'function tail(): [] { return []; } const send = pipe.bind(source, ...tail()); const done = send(box.sink); const during = box.sink.locked; await done; return during;',
    nativeLocked: true,
    shared: false,
  },
];

describe('imported native pipe destinations retain writes', () => {
  const { apps, compile } = compilerApplications();
  const observations: unknown[] = [];

  afterAll(() => {
    const record = process.env['IMPORTED_NATIVE_PIPE_OBSERVATIONS'];
    if (record !== undefined) writeFileSync(record, JSON.stringify(observations, null, 2));
  });

  it.each(CASES)('$name', async (row) => {
    const holder = 'export function box() {} box.sink = new WritableStream<unknown>();';
    const helper = row.helper ?? 'export const pipe = ReadableStream.prototype.pipeTo;';
    const modules: readonly (readonly [string, string])[] = [
      ['viewer-box.ts', holder],
      ['native-helper.ts', helper],
      ...(row.barrel === undefined ? [] : [['native-barrel.ts', row.barrel] as const]),
      [
        'viewer-store.ts',
        [
          "'use server';",
          "import { box } from '@/viewer-box';",
          row.imports ?? "import { pipe } from '@/native-helper';",
          'export async function rememberViewer(): Promise<boolean> {',
          'const source = new ReadableStream<unknown>({ start(controller) { controller.close(); } });',
          row.called,
          '}',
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
        '  return <section data-locked={String(box.sink.locked)}>{children}</section>;',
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

    // Actual isolated ESM modules keep the export's lexical scope and shared holder identity.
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
        'const before = box.sink.locked;',
        'const during = await rememberViewer();',
        'await new Promise((resolve) => setTimeout(resolve, 0));',
        'console.log(JSON.stringify({ before, during, after: box.sink.locked }));',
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
      expectedNativeLockedDuringPipe: row.nativeLocked,
      expectedShared: row.shared,
    });

    expect(done.refusals).toStrictEqual([]);
    expect(board).toBeDefined();
    expect(board?.shared).toBe(row.shared);
    expect(
      /writes between calls|a member of which code may change/u.test(board?.private ?? ''),
    ).toBe(!row.shared);
  });
});
