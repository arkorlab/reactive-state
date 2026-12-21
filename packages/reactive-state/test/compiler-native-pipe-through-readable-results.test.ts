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
    name: 'a native pipe through result retains its next pipe destination',
    called:
      'const controller = new AbortController(); const source = new ReadableStream<unknown>().pipeThrough(new TransformStream<unknown, unknown>(), { signal: controller.signal }); const done = source.pipeTo(box.sink, { signal: controller.signal }); const during = box.sink.locked; controller.abort(); await done.catch(() => undefined); return during;',
    nativeLocked: true,
    shared: false,
  },
  {
    name: 'whole readable and pipe through result aliases retain the destination',
    called:
      'const controller = new AbortController(); const original = new ReadableStream<unknown>(); const receiver = original; const result = receiver.pipeThrough(new TransformStream<unknown, unknown>(), { signal: controller.signal }); const source = result; const done = source.pipeTo(box.sink, { signal: controller.signal }); const during = box.sink.locked; controller.abort(); await done.catch(() => undefined); return during;',
    nativeLocked: true,
    shared: false,
  },
  {
    name: 'a nested native pipe through chain retains its final destination',
    called:
      'const controller = new AbortController(); const source = new ReadableStream<unknown>().pipeThrough(new TransformStream<unknown, unknown>(), { signal: controller.signal }).pipeThrough(new TransformStream<unknown, unknown>(), { signal: controller.signal }); const done = source.pipeTo(box.sink, { signal: controller.signal }); const during = box.sink.locked; controller.abort(); await done.catch(() => undefined); return during;',
    nativeLocked: true,
    shared: false,
  },
  {
    name: 'a transform readable pipe through result retains the next destination',
    called:
      'const controller = new AbortController(); const original = new TransformStream<unknown, unknown>(); const source = original.readable.pipeThrough(new TransformStream<unknown, unknown>(), { signal: controller.signal }); const done = source.pipeTo(box.sink, { signal: controller.signal }); const during = box.sink.locked; controller.abort(); await done.catch(() => undefined); return during;',
    nativeLocked: true,
    shared: false,
  },
  {
    name: 'a native compression pipe through result retains its next destination',
    called:
      "const controller = new AbortController(); const source = new ReadableStream<Uint8Array<ArrayBuffer>>().pipeThrough(new CompressionStream('gzip'), { signal: controller.signal }); const done = source.pipeTo(box.sink, { signal: controller.signal }); const during = box.sink.locked; controller.abort(); await done.catch(() => undefined); return during;",
    nativeLocked: true,
    shared: false,
  },
  {
    name: 'a native decompression pipe through result retains its next destination',
    called:
      "const controller = new AbortController(); const source = new ReadableStream<Uint8Array<ArrayBuffer>>().pipeThrough(new DecompressionStream('gzip'), { signal: controller.signal }); const done = source.pipeTo(box.sink, { signal: controller.signal }); const during = box.sink.locked; controller.abort(); await done.catch(() => undefined); return during;",
    nativeLocked: true,
    shared: false,
  },
  {
    // Known precision gap: the object a promise continuation answers is written as an ordinary
    // source value, not the language's stream; the compile does not resolve its method and refuses
    // the route (`writes between calls`).
    name: 'a promise continuation keeps its ordinary readonly pipe result quiet',
    called:
      'const source = await Promise.resolve().then(() => ({ pipeTo(_destination: WritableStream<unknown>) { return Promise.resolve(); } })); const done = source.pipeTo(box.sink); const during = box.sink.locked; await done; return during;',
    nativeLocked: false,
    shared: false,
  },
  {
    name: 'a quiet own pipe through replacement remains explicitly conservative private',
    called:
      'const original = new ReadableStream<unknown>({ start(controller) { controller.close(); } }); const quiet = { pipeTo(_destination: WritableStream<unknown>) { return Promise.resolve(); } }; Object.defineProperty(original, "pipeThrough", { value: () => quiet }); const source = original.pipeThrough(new TransformStream<unknown, unknown>()); const done = source.pipeTo(box.sink); const during = box.sink.locked; await done; return during;',
    nativeLocked: false,
    shared: false,
  },
];

describe('native pipe through readable results retain destinations', () => {
  const { apps, compile } = compilerApplications();
  const observations: unknown[] = [];

  afterAll(() => {
    const record = process.env['NATIVE_PIPE_THROUGH_RESULT_OBSERVATIONS'];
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
