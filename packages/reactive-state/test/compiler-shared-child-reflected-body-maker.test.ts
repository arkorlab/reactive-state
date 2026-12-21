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
  /** This quiet route keeps an independently pre-existing child admission refusal. */
  readonly priorChildPrivate?: boolean;
  readonly priorChildReason?: string;
  readonly conservativePrivate?: boolean;
}

/** Reflected native body makers retain the original synchronous Request input body transfer. */
const CASES: readonly Case[] = [
  {
    name: 'reported-reflected-request-maker',
    holder:
      "export function box() {} box.request = Reflect.construct(Request, ['https://example.test/', { method: 'POST', body: 'x' }]) as Request;",
    called: 'void new Request(box.request);',
    changed: true,
  },
  {
    name: 'target-alias-reflected-request-maker',
    holder:
      "const Make = Request; export function box() {} box.request = Reflect.construct(Make, ['https://example.test/', { method: 'POST', body: 'x' }]) as Request;",
    called: 'void new Request(box.request);',
    changed: true,
  },
  {
    name: 'api-alias-reflected-request-maker',
    holder:
      "const construct = Reflect.construct; export function box() {} box.request = construct(Request, ['https://example.test/', { method: 'POST', body: 'x' }]) as Request;",
    called: 'void new Request(box.request);',
    changed: true,
  },
  {
    name: 'imported-target-reflected-request-maker',
    holder:
      "import { Make } from '@/request-copy'; export function box() {} box.request = Reflect.construct(Make, ['https://example.test/', { method: 'POST', body: 'x' }]) as Request;",
    called: 'void new Request(box.request);',
    changed: true,
  },
  {
    name: 'namespace-target-reflected-request-maker',
    holder:
      "import * as native from '@/request-copy'; export function box() {} box.request = Reflect.construct(native.Make, ['https://example.test/', { method: 'POST', body: 'x' }]) as Request;",
    called: 'void new Request(box.request);',
    changed: true,
  },
  {
    name: 'call-api-reflected-request-maker',
    holder:
      "export function box() {} box.request = Reflect.construct.call(undefined, Request, ['https://example.test/', { method: 'POST', body: 'x' }]) as Request;",
    called: 'void new Request(box.request);',
    changed: true,
  },
  {
    name: 'apply-api-reflected-request-maker',
    holder:
      "export function box() {} box.request = Reflect.construct.apply(undefined, [Request, ['https://example.test/', { method: 'POST', body: 'x' }]]) as Request;",
    called: 'void new Request(box.request);',
    changed: true,
  },
  {
    name: 'reflected-apply-request-maker',
    holder:
      "export function box() {} box.request = Reflect.apply(Reflect.construct, undefined, [Request, ['https://example.test/', { method: 'POST', body: 'x' }]]) as Request;",
    called: 'void new Request(box.request);',
    changed: true,
  },
  {
    name: 'local-direct-request-maker-private-pin',
    holder:
      "export function box() {} box.request = new Request('https://example.test/', { method: 'POST', body: 'x' });",
    called: 'void new Request(box.request);',
    changed: true,
    priorPrivate: true,
  },
  {
    name: 'reflected-get-source-conservative',
    holder:
      "export function box() {} box.request = Reflect.construct(Request, ['https://example.test/']) as Request;",
    called: 'void new Request(box.request);',
    changed: false,
    bodyless: true,
    conservativePrivate: true,
  },
  {
    name: 'reflected-url-source-conservative',
    holder:
      "export function box() {} box.request = Reflect.construct(Request, ['https://example.test/', { method: 'POST', body: 'x' }]) as Request;",
    called: 'void new Request(box.request.url);',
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

/** The unchanged lexical reflection object keeps the child's original module-state refusal. */
function priorChildPolicy(row: Case, reason: string | undefined): boolean {
  return row.priorChildPrivate !== true || reason === row.priorChildReason;
}

describe('reflected body makers retain Request body writes and shared children', () => {
  const { apps, compile } = compilerApplications();
  const observations: unknown[] = [];

  afterAll(() => {
    const record = process.env['REFLECTED_BODY_MAKER_CHILD_OBSERVATIONS'];
    if (record !== undefined) writeFileSync(record, JSON.stringify(observations, null, 2));
  });

  it.each(CASES)('$name', async (row) => {
    const expectedPrivate = row.changed || row.conservativePrivate === true;
    const expectedChildPrivate = expectedPrivate || row.priorChildPrivate === true;
    const holder =
      row.holder ??
      "import { Make } from '@/request-copy'; export function box() {} box.request = new Make('https://example.test/', { method: 'POST', body: 'x' });";
    const modules: readonly (readonly [string, string])[] = [
      ['copy-source.ts', row.sourceHelper ?? 'export const Original = Request;'],
      ['request-copy.ts', row.helper ?? 'export const Make = Request;'],
      ['viewer-box.ts', holder],
      [
        'viewer-store.ts',
        [
          "'use server';",
          "import { box } from '@/viewer-box';",
          row.imports ?? '',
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
      priorChildPrivate: row.priorChildPrivate ?? false,
      priorChildReason: row.priorChildReason,
      expectedChildPrivate,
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
      priorPolicy: priorChildPolicy(row, child?.unshared),
    }).toStrictEqual({
      shareable: !expectedChildPrivate,
      hasReason: expectedChildPrivate,
      priorPolicy: true,
    });
  });
});
