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

/** Borrowed native stream cancellation disturbs its original Response or Request body. */
const CASES: readonly Case[] = [
  {
    name: 'reported-imported-native-stream-cancel-call',
    called: 'await cancel.call(box.stream);',
    changed: true,
  },
  {
    name: 'default-imported-native-stream-cancel-call',
    imports: "import cancel from '@/stream-method';",
    called: 'await cancel.call(box.stream);',
    changed: true,
  },
  {
    name: 'namespace-imported-native-stream-cancel-call',
    imports: "import * as methods from '@/stream-method';",
    called: 'await methods.cancel.call(box.stream);',
    changed: true,
  },
  {
    name: 'reexported-native-stream-cancel-call',
    imports: "import { stop as cancel } from '@/stream-method-barrel';",
    called: 'await cancel.call(box.stream);',
    changed: true,
  },
  {
    name: 'local-cancel-alias-native-apply-receiver',
    called: 'const stop = cancel; await stop.apply(box.stream, []);',
    changed: true,
  },
  {
    name: 'native-reflect-apply-stream-cancel-receiver',
    called: 'await Reflect.apply(cancel, box.stream, []);',
    changed: true,
  },
  {
    name: 'invoked-native-stream-cancel-bind-receiver',
    called: 'const stop = cancel.bind(box.stream); await stop();',
    changed: true,
  },
  {
    name: 'imported-native-stream-cancel-request-body',
    holder:
      "export function box() {} box.response = new Request('https://example.test/', { method: 'POST', body: 'x' }); box.stream = box.response.body!;",
    called: 'await cancel.call(box.stream);',
    changed: true,
  },
  {
    name: 'direct-stream-cancel-also-mutates-body-used',
    called: 'await box.stream.cancel();',
    changed: true,
    priorPrivate: false,
  },
];

describe('imported native stream cancel retains original body writes', () => {
  const { apps, compile } = compilerApplications();
  const observations: unknown[] = [];

  afterAll(() => {
    const record = process.env['IMPORTED_STREAM_CANCEL_CHILD_OBSERVATIONS'];
    if (record !== undefined) writeFileSync(record, JSON.stringify(observations, null, 2));
  });

  it.each(CASES)('$name', async (row) => {
    const expectedPrivate = row.changed;
    const holder =
      row.holder ??
      "export function box() {} box.response = new Response('x'); box.stream = box.response.body!;";
    const modules: readonly (readonly [string, string])[] = [
      ['viewer-box.ts', holder],
      [
        'stream-method.ts',
        row.helper ??
          'export const cancel = ReadableStream.prototype.cancel; export default cancel;',
      ],
      ['stream-method-barrel.ts', "export { cancel as stop } from '@/stream-method';"],
      [
        'viewer-store.ts',
        [
          "'use server';",
          "import { box } from '@/viewer-box';",
          row.imports ?? "import { cancel } from '@/stream-method';",
          `export async function consumeStream(): Promise<void> { ${row.called}; }`,
        ].join('\n'),
      ],
    ];
    const app = await application({
      ...Object.fromEntries(modules),
      'app/api/consume-stream/route.ts': [
        "import { consumeStream } from '@/viewer-store';",
        'export async function GET() { await consumeStream(); return new Response(); }',
      ].join('\n'),
      'app/boards/layout.tsx': [
        "import type { ReactNode } from 'react';",
        "import { box } from '@/viewer-box';",
        'export default function Layout({ children }: { children: ReactNode }) {',
        '  return <section data-used={String(box.response.bodyUsed)}>{children}</section>;',
        '}',
      ].join('\n'),
      'components/stream-used.reactive.tsx': [
        "import { box } from '@/viewer-box';",
        'export default function StreamUsed() { return <p>{String(box.response.bodyUsed)}</p>; }',
      ].join('\n'),
    });
    apps.push(app);
    const files = [
      ...modules.map(([name]) => name),
      'app/api/consume-stream/route.ts',
      'app/boards/layout.tsx',
      'components/stream-used.reactive.tsx',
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
        "const { consumeStream } = await import(urls.get('@/viewer-store'));",
        'const before = { used: box.response.bodyUsed, locked: box.stream.locked };',
        'const operation = consumeStream();',
        'const immediate = { used: box.response.bodyUsed, locked: box.stream.locked };',
        'await operation;',
        'const after = { used: box.response.bodyUsed, locked: box.stream.locked };',
        'console.log(JSON.stringify({ before, immediate, after }));',
      ].join('\n'),
      app.root,
    );

    expect({ error: native.error, status: native.status }).toStrictEqual({
      error: undefined,
      status: 0,
    });

    const witnessed: unknown = JSON.parse(native.stdout.trim());

    expect(witnessed).toStrictEqual({
      before: { used: false, locked: false },
      immediate: { used: row.changed, locked: false },
      after: { used: row.changed, locked: false },
    });

    const compiled = compile(app);
    const board = compiled.manifest?.routes.find(
      (route): route is RouteRegistration =>
        route.route === '/boards/[projectId]' && 'root' in route,
    );
    const child = compiled.manifest?.components['components/stream-used'];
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
