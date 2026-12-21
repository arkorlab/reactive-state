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

/** Imported methods invoke the actual retained reader; no native reader constructor is used. */
const CASES: readonly Case[] = [
  {
    name: 'reported-imported-reader-read-call',
    called: 'await read.call(box.reader);',
    changed: true,
  },
  {
    name: 'imported-reader-read-apply',
    called: 'await read.apply(box.reader, []);',
    changed: true,
  },
  {
    name: 'imported-reader-reflect-apply',
    called: 'await Reflect.apply(read, box.reader, []);',
    changed: true,
  },
  {
    name: 'imported-reader-invoked-bind',
    called: 'const consume = read.bind(box.reader); await consume();',
    changed: true,
  },
  {
    name: 'namespace-imported-reader-call',
    imports: "import * as readerMethods from '@/reader-method';",
    called: 'await readerMethods.read.call(box.reader);',
    changed: true,
  },
  {
    name: 'imported-reader-cancel-call',
    helper: 'export const consume = ReadableStreamDefaultReader.prototype.cancel;',
    imports: "import { consume } from '@/reader-method';",
    called: 'await consume.call(box.reader);',
    changed: true,
  },
  {
    name: 'imported-request-reader-cancel',
    holder:
      "export function box() {} box.response = new Request('https://example.test/', { method: 'POST', body: 'x' }); box.reader = box.response.body!.getReader();",
    helper: 'export const consume = ReadableStreamDefaultReader.prototype.cancel;',
    imports: "import { consume } from '@/reader-method';",
    called: 'await consume.call(box.reader);',
    changed: true,
  },
  {
    name: 'direct-reader-existing-private-pin',
    called: 'await box.reader.read();',
    changed: true,
    priorPrivate: true,
  },
];

describe('imported native reader methods retain body writes and shared children', () => {
  const { apps, compile } = compilerApplications();
  const observations: unknown[] = [];

  afterAll(() => {
    const record = process.env['IMPORTED_READER_ALIAS_CHILD_OBSERVATIONS'];
    if (record !== undefined) writeFileSync(record, JSON.stringify(observations, null, 2));
  });

  it.each(CASES)('$name', async (row) => {
    const expectedPrivate = row.changed;
    const holder =
      row.holder ??
      "export function box() {} box.response = new Response('x'); box.reader = box.response.body!.getReader();";
    const modules: readonly (readonly [string, string])[] = [
      ['viewer-box.ts', holder],
      [
        'reader-method.ts',
        row.helper ?? 'export const read = ReadableStreamDefaultReader.prototype.read;',
      ],
      [
        'viewer-store.ts',
        [
          "'use server';",
          "import { box } from '@/viewer-box';",
          row.imports ?? "import { read } from '@/reader-method';",
          `export async function consumeReader(): Promise<void> { ${row.called}; }`,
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
      'components/reader-used.reactive.tsx': [
        "import { box } from '@/viewer-box';",
        'export default function ReaderUsed() { return <p>{String(box.response.bodyUsed)}</p>; }',
      ].join('\n'),
    });
    apps.push(app);
    const files = [
      ...modules.map(([name]) => name),
      'app/api/consume-reader/route.ts',
      'app/boards/layout.tsx',
      'components/reader-used.reactive.tsx',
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
        'const before = box.response.bodyUsed;',
        'await consumeReader();',
        'console.log(JSON.stringify({ before, after: box.response.bodyUsed }));',
      ].join('\n'),
      app.root,
    );

    expect({ error: native.error, status: native.status }).toStrictEqual({
      error: undefined,
      status: 0,
    });

    const witnessed: unknown = JSON.parse(native.stdout.trim());

    expect(witnessed).toStrictEqual({ before: false, after: row.changed });

    const compiled = compile(app);
    const board = compiled.manifest?.routes.find(
      (route): route is RouteRegistration =>
        route.route === '/boards/[projectId]' && 'root' in route,
    );
    const child = compiled.manifest?.components['components/reader-used'];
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
