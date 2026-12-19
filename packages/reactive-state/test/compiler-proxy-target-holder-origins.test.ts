import { writeFileSync } from 'node:fs';
import path from 'node:path';

import { JsxEmit, ModuleKind, ModuleResolutionKind } from 'typescript/sync';
import { afterAll, describe, expect, it } from 'vitest';

import { openTypeScript } from '../src/compiler/index.ts';
import type { RouteRegistration } from '../src/routing.ts';
import { application, node } from './fixtures/application.ts';
import { compilerApplications } from './support/compiler-applications.ts';
import { writesBetweenCalls } from './support/write-reasons.ts';

interface Case {
  readonly name: string;
  readonly body: string;
  readonly changed: boolean;
  readonly identity: boolean;
  readonly priorPrivate?: boolean;
  readonly expectedPrivate?: boolean;
  readonly conservativePrivate?: boolean;
}

/** Native Proxy and revocable proxy targets retain their original holder origins. */
const CASES: readonly Case[] = [
  {
    name: 'reflected-proxy-outer-await-keeps-member-promise-unawaited',
    body: 'const wrapped = await Reflect.construct(Proxy, [{ kept: Promise.resolve(holder) }, {}]) as { kept: Promise<typeof holder> }; const result = wrapped.kept as Promise<typeof holder> & { current?: string }; result.current = id;',
    changed: false,
    identity: false,
  },
  {
    name: 'reflected-proxy-fresh-target-quiet',
    body: "const result = Reflect.construct(Proxy, [{ current: '' }, {}]) as { current: string }; result.current = id;",
    changed: false,
    identity: false,
  },
  {
    name: 'reflected-proxy-target-readonly-quiet',
    body: 'const result = Reflect.construct(Proxy, [holder, {}]) as typeof holder; void result.current;',
    changed: false,
    identity: false,
  },
  {
    name: 'reflected-proxy-lexical-constructor-shadow-quiet',
    body: "class Proxy { current = ''; constructor(_target: unknown, _handler: unknown) {} } const result = Reflect.construct(Proxy, [holder, {}]) as Proxy; result.current = id;",
    changed: false,
    identity: false,
  },
  {
    name: 'reflected-proxy-source-reflection-api-shadow-quiet',
    body: "const Reflect = { construct(_target: unknown, _args: unknown) { return { current: '' }; } }; const result = Reflect.construct(Proxy, [holder, {}]); result.current = id;",
    changed: false,
    identity: false,
  },
  {
    name: 'reflected-proxy-selected-primitive-box-quiet',
    body: 'const wrapped = Reflect.construct(Proxy, [holder, {}]) as typeof holder; const result = Object(wrapped.primitive) as { current: string }; result.current = id;',
    changed: false,
    identity: false,
  },
  {
    name: 'existing-direct-imported-holder-private-pin',
    body: 'const result = holder; result.current = id;',
    changed: true,
    identity: true,
    priorPrivate: true,
  },
  {
    name: 'native-proxy-fresh-target-quiet',
    body: "const result = new Proxy({ current: '' }, {}); result.current = id;",
    changed: false,
    identity: false,
  },
  {
    name: 'revocable-proxy-fresh-target-quiet',
    body: "const { proxy: result, revoke } = Proxy.revocable({ current: '' }, {}); result.current = id; revoke();",
    changed: false,
    identity: false,
  },
  {
    name: 'native-proxy-target-readonly-quiet',
    body: 'const result = new Proxy(holder, {}); void result.current;',
    changed: false,
    identity: false,
  },
  {
    name: 'lexical-proxy-constructor-shadow-keeps-fresh-target',
    body: "class Proxy { current = ''; constructor(_target: unknown, _handler: unknown) {} } const result = new Proxy(holder, {}); result.current = id;",
    changed: false,
    identity: false,
  },
  {
    name: 'source-owned-revocable-shadow-keeps-fresh-target',
    body: "const Proxy = { revocable(_target: unknown, _handler: unknown) { return { proxy: { current: '' }, revoke() {} }; } }; const { proxy: result } = Proxy.revocable(holder, {}); result.current = id;",
    changed: false,
    identity: false,
  },
  {
    name: 'known-revoke-field-own-slot-keeps-target-quiet',
    body: 'const made = Proxy.revocable(holder, {}); const result = made.revoke as typeof made.revoke & { current?: string }; result.current = id; made.revoke();',
    changed: false,
    identity: false,
  },
  {
    name: 'proxy-selected-primitive-box-is-independent',
    body: 'const result = Object(new Proxy(holder, {}).primitive) as { current: string }; result.current = id;',
    changed: false,
    identity: false,
  },
  {
    name: 'outer-revocable-await-keeps-target-promise-unawaited',
    body: 'const { proxy: wrapped } = await Proxy.revocable({ kept: Promise.resolve(holder) }, {}); const result = wrapped.kept as Promise<typeof holder> & { current?: string }; result.current = id;',
    changed: false,
    identity: false,
  },
];

describe('native Proxy targets retain original holders', () => {
  const { apps, compile } = compilerApplications();
  const observations: unknown[] = [];

  afterAll(() => {
    const record = process.env['PROXY_TARGET_HOLDER_ROUTE_OBSERVATIONS'];
    if (record !== undefined) writeFileSync(record, JSON.stringify(observations, null, 2));
  });

  it.each(CASES)('$name', async (row) => {
    const expectedPrivate = row.expectedPrivate ?? row.changed;
    const modules: readonly (readonly [string, string])[] = [
      [
        'viewer-holder.ts',
        "export function holder() {} holder.current = ''; holder.primitive = 'fixed';",
      ],
      [
        'viewer-store.ts',
        [
          "import { holder } from '@/viewer-holder';",
          `export async function rememberViewer(id: string) { ${row.body} return (result as unknown) === holder; }`,
        ].join('\n'),
      ],
    ];
    const app = await application({
      ...Object.fromEntries(modules),
      'app/api/remember/route.ts': [
        "import { rememberViewer } from '@/viewer-store';",
        "export async function GET() { await rememberViewer('private'); return new Response(); }",
      ].join('\n'),
      'app/boards/layout.tsx': [
        "import type { ReactNode } from 'react';",
        "import { holder } from '@/viewer-holder';",
        'export default function Layout({ children }: { children: ReactNode }) {',
        '  return <section data-viewer={holder.current}>{children}</section>;',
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
        "const { holder } = await import(urls.get('@/viewer-holder'));",
        "const { rememberViewer } = await import(urls.get('@/viewer-store'));",
        'const before = holder.current;',
        "const identity = await rememberViewer('private');",
        'console.log(JSON.stringify({ before, after: holder.current, identity }));',
      ].join('\n'),
      app.root,
    );

    expect({ error: native.error, status: native.status }).toStrictEqual({
      error: undefined,
      status: 0,
    });

    const witnessed: unknown = JSON.parse(native.stdout.trim());

    expect(witnessed).toStrictEqual({
      before: '',
      after: row.changed ? 'private' : '',
      identity: row.identity,
    });

    const compiled = compile(app);
    const board = compiled.manifest?.routes.find(
      (route): route is RouteRegistration =>
        route.route === '/boards/[projectId]' && 'root' in route,
    );

    observations.push({
      name: row.name,
      diagnostics,
      native: witnessed,
      board,
      refusals: compiled.refusals,
      expectedPrivate,
      nativeChanged: row.changed,
      conservativePrivate: row.conservativePrivate ?? false,
      priorPrivate: row.priorPrivate ?? false,
    });

    expect(compiled.refusals).toStrictEqual([]);
    expect({
      shared: board?.shared,
      writes: writesBetweenCalls(board?.private),
    }).toStrictEqual({ shared: !expectedPrivate, writes: expectedPrivate });
  });
});
