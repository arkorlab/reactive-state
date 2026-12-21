import { writeFileSync } from 'node:fs';
import path from 'node:path';

import { JsxEmit, ModuleKind, ModuleResolutionKind } from 'typescript/sync';
import { afterAll, describe, expect, it } from 'vitest';

import { openTypeScript } from '../src/compiler/index.ts';
import type { RouteRegistration } from '../src/routing.ts';
import { application, node } from './fixtures/application.ts';
import { compilerApplications } from './support/compiler-applications.ts';

interface Case {
  readonly name: string;
  readonly called: string;
  readonly changed: boolean;
  readonly holder?: string;
  readonly helper?: string;
  readonly imports?: string;
  readonly priorPrivate?: boolean;
}

/** Imported BYOB methods consume the actual byte-stream reader; its destination view is fresh. */
const CASES: readonly Case[] = [
  {
    name: 'reported-imported-byob-read-call',
    called: 'await read.call(box.reader, destination);',
    changed: true,
  },
  {
    name: 'imported-byob-read-apply',
    called: 'await read.apply(box.reader, [destination]);',
    changed: true,
  },
  {
    name: 'imported-byob-reflect-apply',
    called: 'await Reflect.apply(read, box.reader, [destination]);',
    changed: true,
  },
  {
    name: 'imported-byob-invoked-bind',
    called: 'const consume = read.bind(box.reader, destination); await consume();',
    changed: true,
  },
  {
    name: 'namespace-imported-byob-read',
    imports: "import * as methods from '@/reader-method';",
    called: 'await methods.read.call(box.reader, destination);',
    changed: true,
  },
  {
    name: 'renamed-imported-byob-read',
    imports: "import { read as consume } from '@/reader-method';",
    called: 'await consume.call(box.reader, destination);',
    changed: true,
  },
  {
    name: 'imported-byob-cancel-receiver',
    helper: 'export const consume = ReadableStreamBYOBReader.prototype.cancel;',
    imports: "import { consume } from '@/reader-method';",
    called: 'await consume.call(box.reader);',
    changed: true,
  },
  {
    name: 'direct-byob-reader-private-pin',
    called: 'await box.reader.read(destination);',
    changed: true,
    priorPrivate: true,
  },
  {
    name: 'imported-default-reader-private-pin',
    holder:
      "export function box() {} box.response = new Response('x'); box.reader = box.response.body!.getReader();",
    helper: 'export const read = ReadableStreamDefaultReader.prototype.read;',
    called: 'await read.call(box.reader);',
    changed: true,
    priorPrivate: true,
  },
];

describe('imported native BYOB reader methods retain body writes and shared children', () => {
  const { apps, compile } = compilerApplications();
  const observations: unknown[] = [];

  afterAll(() => {
    const record = process.env['IMPORTED_BYOB_READER_CHILD_OBSERVATIONS'];
    if (record !== undefined) writeFileSync(record, JSON.stringify(observations, null, 2));
  });

  it.each(CASES)('$name', async (row) => {
    const expectedPrivate = row.changed;
    const holder =
      row.holder ??
      "export function box() {} box.response = new Response(new ReadableStream({ type: 'bytes', start(controller) { controller.enqueue(new Uint8Array([120])); controller.close(); } })); box.reader = box.response.body!.getReader({ mode: 'byob' });";
    const modules: readonly (readonly [string, string])[] = [
      ['viewer-box.ts', holder],
      [
        'reader-method.ts',
        row.helper ?? 'export const read = ReadableStreamBYOBReader.prototype.read;',
      ],
      [
        'viewer-store.ts',
        [
          "'use server';",
          "import { box } from '@/viewer-box';",
          row.imports ?? "import { read } from '@/reader-method';",
          `export async function consumeReader(): Promise<void> { const destination = new Uint8Array(8); ${row.called}; }`,
        ].join('\n'),
      ],
    ];
    const app = await application({
      ...Object.fromEntries(modules),
      'app/api/consume-reader/route.ts': [
        "import { consumeReader } from '@/viewer-store';",
        'export async function GET() { await consumeReader(); return new Response(); }',
      ].join('\n'),
      'app/boards/layout.tsx': [
        "import type { ReactNode } from 'react';",
        "import { box } from '@/viewer-box';",
        'export default function Layout({ children }: { children: ReactNode }) {',
        '  return <section data-used={String(box.response.bodyUsed)}>{children}</section>;',
        '}',
      ].join('\n'),
      'components/byob-used.reactive.tsx': [
        "import { box } from '@/viewer-box';",
        'export default function ByobUsed() { return <p>{String(box.response.bodyUsed)}</p>; }',
      ].join('\n'),
    });
    apps.push(app);
    const files = [
      ...modules.map(([name]) => name),
      'app/api/consume-reader/route.ts',
      'app/boards/layout.tsx',
      'components/byob-used.reactive.tsx',
    ].map((file) => path.join(app.src, file));
    using checker = openTypeScript(app.root);
    using program = checker.createProgram(files, {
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
    const diagnostics = files
      .flatMap((file) => {
        const syntactic = program.getSyntacticDiagnostics(file);
        return [...syntactic, ...program.getSemanticDiagnostics(file)];
      })
      .map(({ code, text }) => ({ code, text }));

    expect(diagnostics).toStrictEqual([]);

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
        "const { consumeReader } = await import(urls.get('@/viewer-store'));",
        'const state = () => ({ used: box.response.bodyUsed, locked: box.response.body?.locked ?? null });',
        'const before = state();',
        'const pending = consumeReader();',
        'const immediate = state();',
        'await pending;',
        'console.log(JSON.stringify({ before, immediate, after: state() }));',
      ].join('\n'),
      app.root,
    );

    expect({ error: native.error, status: native.status }).toStrictEqual({
      error: undefined,
      status: 0,
    });

    const witnessed: unknown = JSON.parse(native.stdout.trim());

    expect(witnessed).toStrictEqual({
      before: { used: false, locked: true },
      immediate: { used: row.changed, locked: true },
      after: { used: row.changed, locked: true },
    });

    const compiled = compile(app);
    const board = compiled.manifest?.routes.find(
      (route): route is RouteRegistration =>
        route.route === '/boards/[projectId]' && 'root' in route,
    );
    const child = compiled.manifest?.components['components/byob-used'];
    observations.push({
      name: row.name,
      diagnostics,
      native: witnessed,
      board,
      child,
      refusals: compiled.refusals,
      expectedPrivate,
      nativeChanged: row.changed,
      priorPrivate: row.priorPrivate ?? false,
    });

    expect(compiled.refusals).toStrictEqual([]);
    expect({
      shared: board?.shared,
      writes: /writes between calls|a member of which code may change/u.test(board?.private ?? ''),
    }).toStrictEqual({ shared: !expectedPrivate, writes: expectedPrivate });
    expect({
      shareable: child?.shareable,
      hasReason: typeof child?.unshared === 'string' && child.unshared.length > 0,
    }).toStrictEqual({ shareable: !expectedPrivate, hasReason: expectedPrivate });
  });
});
