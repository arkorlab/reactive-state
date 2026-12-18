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
  readonly imports?: string;
  readonly helper?: string;
  readonly sourceHelper?: string;
  readonly bodyless?: boolean;
  readonly priorPrivate?: boolean;
  readonly conservativePrivate?: boolean;
}

/** Reflected imported Request identities retain the original synchronous input body transfer. */
const CASES: readonly Case[] = [
  {
    name: 'reported-imported-reflected-request',
    called: 'void Reflect.construct(Copy, [box.request]);',
    changed: true,
  },
  {
    name: 'renamed-imported-reflected-request',
    imports: "import { Copy as NativeCopy } from '@/request-copy';",
    called: 'void Reflect.construct(NativeCopy, [box.request]);',
    changed: true,
  },
  {
    name: 'namespace-imported-reflected-request',
    imports: "import * as native from '@/request-copy';",
    called: 'void Reflect.construct(native.Copy, [box.request]);',
    changed: true,
  },
  {
    name: 'reexported-imported-reflected-request',
    sourceHelper: 'export const Copy = Request;',
    helper: "export { Copy } from '@/copy-source';",
    called: 'void Reflect.construct(Copy, [box.request]);',
    changed: true,
  },
  {
    name: 'tuple-imported-reflected-request',
    called: 'const input = [box.request] as const; void Reflect.construct(Copy, input);',
    changed: true,
  },
  {
    name: 'opaque-list-imported-reflected-request',
    holder:
      "export function box() {} box.request = new Request('https://example.test/', { method: 'POST', body: 'x' }); box.inputs = [box.request];",
    called: 'void Reflect.construct(Copy, box.inputs);',
    changed: true,
  },
  {
    name: 'global-reflect-imported-request',
    called: 'void globalThis.Reflect.construct(Copy, [box.request]);',
    changed: true,
  },
  {
    name: 'default-imported-reflected-request',
    imports: "import Copy from '@/request-copy';",
    helper: 'const Copy = Request; export default Copy;',
    called: 'void Reflect.construct(Copy, [box.request]);',
    changed: true,
  },
  {
    name: 'local-reflected-existing-private-pin',
    called: 'void Reflect.construct(Request, [box.request]);',
    changed: true,
    priorPrivate: true,
  },
  {
    name: 'reflected-literal-replacement-conservative',
    called: "void Reflect.construct(Copy, [box.request, { body: 'replacement' }]);",
    changed: false,
    conservativePrivate: true,
  },
];

/** Bodyless inputs have no lock; literal replacement wrappers retain the existing conservative policy. */
function expectedNative(row: Case): unknown {
  const before = { used: false, locked: row.bodyless === true ? null : false };
  const after = row.changed ? { used: true, locked: true } : before;
  return { before, immediate: after, after };
}

describe('reflected imported Request inputs retain native body writes and shared children', () => {
  const { apps, compile } = compilerApplications();
  const observations: unknown[] = [];

  afterAll(() => {
    const record = process.env['REFLECTED_IMPORTED_REQUEST_CHILD_OBSERVATIONS'];
    if (record !== undefined) writeFileSync(record, JSON.stringify(observations, null, 2));
  });

  it.each(CASES)('$name', async (row) => {
    const expectedPrivate = row.changed || row.conservativePrivate === true;
    const holder =
      row.holder ??
      "export function box() {} box.request = new Request('https://example.test/', { method: 'POST', body: 'x' });";
    const modules: readonly (readonly [string, string])[] = [
      ['viewer-box.ts', holder],
      ['copy-source.ts', row.sourceHelper ?? 'export const Original = Request;'],
      ['request-copy.ts', row.helper ?? 'export const Copy = Request;'],
      [
        'viewer-store.ts',
        [
          "'use server';",
          "import { box } from '@/viewer-box';",
          row.imports ?? "import { Copy } from '@/request-copy';",
          `export async function copyRequest(): Promise<void> { ${row.called}; }`,
        ].join('\n'),
      ],
    ];
    const app = await application({
      ...Object.fromEntries(modules),
      'app/api/copy-request/route.ts': [
        "import { copyRequest } from '@/viewer-store';",
        'export async function GET() { await copyRequest(); return new Response(); }',
      ].join('\n'),
      'app/boards/layout.tsx': [
        "import type { ReactNode } from 'react';",
        "import { box } from '@/viewer-box';",
        'export default function Layout({ children }: { children: ReactNode }) {',
        '  return <section data-used={String(box.request.bodyUsed)}>{children}</section>;',
        '}',
      ].join('\n'),
      'components/request-used.reactive.tsx': [
        "import { box } from '@/viewer-box';",
        'export default function RequestUsed() { return <p>{String(box.request.bodyUsed)}</p>; }',
      ].join('\n'),
    });
    apps.push(app);
    const files = [
      ...modules.map(([name]) => name),
      'app/api/copy-request/route.ts',
      'app/boards/layout.tsx',
      'components/request-used.reactive.tsx',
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
        "const { copyRequest } = await import(urls.get('@/viewer-store'));",
        'const state = () => ({ used: box.request.bodyUsed, locked: box.request.body?.locked ?? null });',
        'const before = state();',
        'const pending = copyRequest();',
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

    expect(witnessed).toStrictEqual(expectedNative(row));

    const compiled = compile(app);
    const board = compiled.manifest?.routes.find(
      (route): route is RouteRegistration =>
        route.route === '/boards/[projectId]' && 'root' in route,
    );
    const child = compiled.manifest?.components['components/request-used'];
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
      conservativePrivate: row.conservativePrivate ?? false,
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
