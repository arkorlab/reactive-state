import { writeFileSync } from 'node:fs';
import path from 'node:path';

import { JsxEmit, ModuleKind, ModuleResolutionKind } from 'typescript/sync';
import { afterAll, describe, expect, it } from 'vitest';

import { openTypeScript } from '../src/compiler/index.ts';
import type { RouteRegistration } from '../src/routing.ts';
import { application, node, output } from './fixtures/application.ts';
import { compilerApplications } from './support/compiler-applications.ts';

/** Imported native writer methods can put a private viewer's chunk into a retained stream. */
interface Case {
  readonly name: string;
  readonly helper?: string;
  readonly imports?: string;
  readonly barrel?: string;
  readonly called: string;
  readonly changed: boolean;
}

const CASES: readonly Case[] = [
  {
    name: 'an imported writer call changes desired size rendered by a board layout',
    called: 'await write.call(box.writer, id)',
    changed: true,
  },
  {
    name: 'an imported writer apply retains its actual receiver',
    called: 'await write.apply(box.writer, [id])',
    changed: true,
  },
  {
    name: 'a renamed imported writer retains its reflected receiver',
    imports: "import { write as send } from '@/native-helper';",
    called: 'await Reflect.apply(send, box.writer, [id])',
    changed: true,
  },
  {
    name: 'a namespace writer binding retains its captured chunk',
    imports: "import * as native from '@/native-helper';",
    called: 'const send = native.write.bind(box.writer, id); await send()',
    changed: true,
  },
  {
    name: 'an explicit writer reexport retains its invoked receiver',
    barrel: "export { write } from '@/native-helper';",
    imports: "import { write } from '@/native-barrel';",
    called: 'const send = write.bind(box.writer); await send(id)',
    changed: true,
  },
  {
    name: 'a local writer alias retains the imported native receiver',
    called: 'const writer = box.writer; await write.call(writer, id)',
    changed: true,
  },
];

/** Native ESM witnesses keep the paired stream and its writer in the same producer module. */
describe('imported native writers retain direct-layout writer state', () => {
  const { apps, compile } = compilerApplications();
  const observations: unknown[] = [];

  afterAll(() => {
    const record = process.env['IMPORTED_NATIVE_WRITER_RECEIVER_DIRECT_LAYOUT_OBSERVATIONS'];
    if (record !== undefined) writeFileSync(record, JSON.stringify(observations, null, 2));
  });

  it.each(CASES)('$name', async (row) => {
    const holder =
      'export function box() {} box.stream = new TransformStream<string, string>(); box.writer = box.stream.writable.getWriter();';
    const helper =
      row.helper ?? 'export const write = WritableStreamDefaultWriter.prototype.write;';
    const modules: readonly (readonly [string, string])[] = [
      ['viewer-box.ts', holder],
      ['native-helper.ts', helper],
      ...(row.barrel === undefined ? [] : [['native-barrel.ts', row.barrel] as const]),
      [
        'viewer-store.ts',
        [
          "'use server';",
          "import { box } from '@/viewer-box';",
          row.imports ?? "import { write } from '@/native-helper';",
          `export async function rememberViewer(id: string): Promise<void> { ${row.called}; }`,
        ].join('\n'),
      ],
    ];
    const app = await application({
      ...Object.fromEntries(modules),
      'app/api/remember/route.ts': [
        "import { rememberViewer } from '@/viewer-store';",
        "export async function GET() { await rememberViewer('private'); return new Response(); }",
      ].join('\n'),
      'app/api/fixture/shared-child-counts/route.ts':
        'export function GET(): Response { return new Response(null, { status: 404 }); }',
      'app/boards/layout.tsx': [
        "import type { ReactNode } from 'react';",
        "import { box } from '@/viewer-box';",
        'export default function Layout({ children }: { children: ReactNode }) {',
        '  return <section data-size={String(box.writer.desiredSize)}>{children}</section>;',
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
      lib: ['lib.es2024.d.ts', 'lib.dom.d.ts'],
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
        'const before = box.writer.desiredSize;',
        "const pending = rememberViewer('alice-private');",
        'await Promise.resolve();',
        'const during = box.writer.desiredSize;',
        'let received = null;',
        `if (${String(row.changed)}) {`,
        '  const reader = box.stream.readable.getReader();',
        '  received = (await reader.read()).value ?? null;',
        '  reader.releaseLock();',
        '}',
        'await pending;',
        'console.log(JSON.stringify({ before, during, received, after: box.writer.desiredSize }));',
      ].join('\n'),
      app.root,
    );

    expect(native.status).toBe(0);

    const witnessed = JSON.parse(native.stdout.trim()) as {
      readonly before: number;
      readonly during: number;
      readonly received: string | null;
      readonly after: number;
    };

    expect(witnessed).toStrictEqual({
      before: 1,
      during: row.changed ? 0 : 1,
      received: row.changed ? 'alice-private' : null,
      after: 1,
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
      expectedNativeChange: row.changed,
      expectedShared: !row.changed,
    });

    expect(compiled.refusals).toStrictEqual([]);
    expect(board).toBeDefined();
    expect(board?.shared).toBe(!row.changed);
    expect(
      /writes between calls|a member of which code may change/u.test(board?.private ?? ''),
    ).toBe(row.changed);
  });
});
