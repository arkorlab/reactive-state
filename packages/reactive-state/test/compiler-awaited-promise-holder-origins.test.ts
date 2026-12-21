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
  readonly body: string;
  /** Module-level code placed before `rememberViewer`. */
  readonly module?: string;
  readonly changed: boolean;
  readonly identity: boolean;
  readonly priorPrivate?: boolean;
  readonly expectedPrivate?: boolean;
  readonly conservativePrivate?: boolean;
}

/** Native fulfillment aliases are separate from each unawaited Promise wrapper and contained field. */
const CASES: readonly Case[] = [
  {
    name: 'reported-awaited-native-resolve-retains-holder',
    body: 'const result = await Promise.resolve(holder); result.current = id;',
    changed: true,
    identity: true,
  },
  {
    name: 'saved-native-promise-fulfillment-retains-holder',
    body: 'const envelope = Promise.resolve(holder); const result = await envelope; result.current = id;',
    changed: true,
    identity: true,
  },
  {
    name: 'nested-native-resolve-fulfillment-retains-holder',
    body: 'const result = await Promise.resolve(Promise.resolve(holder)); result.current = id;',
    changed: true,
    identity: true,
  },
  {
    name: 'fulfilled-literal-selected-member-retains-holder',
    body: 'const result = (await Promise.resolve({ value: holder })).value; result.current = id;',
    changed: true,
    identity: true,
  },
  {
    name: 'await-source-container-member-retains-holder',
    body: 'const input = { value: Promise.resolve(holder) }; const result = await input.value; result.current = id;',
    changed: true,
    identity: true,
  },
  {
    name: 'await-container-does-not-await-contained-promise',
    body: "const result = await { value: Promise.resolve(holder), current: '' }; result.current = id;",
    changed: false,
    identity: false,
  },
  {
    name: 'awaited-container-spread-of-fields',
    body: "const result = await { ...{ current: '' } }; result.current = id;",
    changed: false,
    identity: false,
  },
  {
    name: 'resolved-fresh-holder-keeps-import-quiet',
    body: "const result = await Promise.resolve({ current: '' }); result.current = id;",
    changed: false,
    identity: false,
  },
  {
    name: 'source-owned-promise-resolve-keeps-fresh-result',
    body: "const Promise = { resolve(_value: typeof holder) { return { current: '' }; } }; const result = await Promise.resolve(holder); result.current = id;",
    changed: false,
    identity: false,
  },
  {
    name: 'resolved-primitive-boxing-keeps-fresh-result',
    body: 'const result = Object(await Promise.resolve(holder.primitive)) as { current?: string }; result.current = id;',
    changed: false,
    identity: false,
  },
  {
    name: 'handed-on-resolver-retains-holder',
    body: 'const result = await new Promise<typeof holder>((resolve) => { setTimeout(resolve, 0, holder); }); result.current = id;',
    changed: true,
    identity: true,
  },
  {
    name: 'then-handed-resolver-retains-holder',
    body: 'const result = await new Promise<typeof holder>((resolve) => { void Promise.resolve(holder).then(resolve); }); result.current = id;',
    changed: true,
    identity: true,
  },
  {
    name: 'timer-nested-executor-fresh-keeps-quiet',
    body: "const result = await new Promise<{ current: string }>((resolve) => { setTimeout(() => resolve({ current: '' }), 0); }); result.current = id;",
    changed: false,
    identity: false,
  },
  {
    name: 'uninvoked-nested-executor-callback-keeps-quiet',
    body: "const result = await new Promise<{ current: string }>((resolve) => { function unused() { resolve(holder); } void unused; resolve({ current: '' }); }); result.current = id;",
    changed: false,
    identity: false,
  },
  {
    name: 'handed-on-resolver-fresh-keeps-quiet',
    body: "const result = await new Promise<{ current: string }>((resolve) => { setTimeout(resolve, 0, { current: '' }); }); result.current = id;",
    changed: false,
    identity: false,
  },
  {
    name: 'chained-resolver-alias-retains-holder',
    body: 'const result = await new Promise<typeof holder>((resolve) => { const first = resolve; const second = first; setTimeout(second, 0, holder); }); result.current = id;',
    changed: true,
    identity: true,
  },
  {
    name: 'chained-resolver-alias-keeps-quiet',
    body: "const result = await new Promise<{ current: string }>((resolve) => { void holder; const first = resolve; const second = first; const third = second; third({ current: '' }); }); result.current = id;",
    changed: false,
    identity: false,
  },
  {
    name: 'unresumed-nested-generator-keeps-quiet',
    body: "const result = await new Promise<{ current: string }>((resolve) => { function* ignored() { resolve(holder); } ignored(); resolve({ current: '' }); }); result.current = id;",
    changed: false,
    identity: false,
  },
  {
    name: 'unresumed-generator-alias-keeps-quiet',
    body: "const result = await new Promise<{ current: string }>((resolve) => { const ignored = function* () { resolve(holder); }; ignored(); resolve({ current: '' }); }); result.current = id;",
    changed: false,
    identity: false,
  },
  {
    name: 'transitive-uninvoked-helper-keeps-quiet',
    body: "const result = await new Promise<{ current: string }>((resolve) => { function settle() { resolve(holder); } function unused() { settle(); } void unused; resolve({ current: '' }); }); result.current = id;",
    changed: false,
    identity: false,
  },
  {
    name: 'mutually-recursive-dead-helpers-keep-quiet',
    body: "const result = await new Promise<{ current: string }>((resolve) => { function deadA() { deadB(); resolve(holder); } function deadB() { deadA(); } void deadA; void deadB; resolve({ current: '' }); }); result.current = id;",
    changed: false,
    identity: false,
  },
  {
    name: 'handed-on-bound-resolver-retains-holder',
    body: 'const result = await new Promise<typeof holder>((resolve) => { const give = resolve.bind(null); setTimeout(give, 0, holder); }); result.current = id;',
    changed: true,
    identity: true,
  },
  {
    name: 'handed-on-stored-resolver-retains-holder',
    body: 'const result = await new Promise<typeof holder>((resolve) => { const box = { settle: resolve }; setTimeout(box.settle, 0, holder); }); result.current = id;',
    changed: true,
    identity: true,
  },
  {
    name: 'helper-container-handed-on-resolver-retains-holder',
    body: 'const result = await new Promise<typeof holder>((resolve) => { function pass(box: { settle: (value: typeof holder) => void }) { setTimeout(box.settle, 0, holder); } pass({ settle: resolve }); }); result.current = id;',
    changed: true,
    identity: true,
  },
  {
    name: 'bound-resolver-called-keeps-quiet',
    body: "const result = await new Promise<{ current: string }>((resolve) => { void holder; const give = resolve.bind(null); give({ current: '' }); }); result.current = id;",
    changed: false,
    identity: false,
  },
  {
    name: 'stored-resolver-member-called-keeps-quiet',
    body: "const result = await new Promise<{ current: string }>((resolve) => { void holder; const box = { settle: resolve, other: () => {} }; box.other(); box.settle({ current: '' }); }); result.current = id;",
    changed: false,
    identity: false,
  },
  {
    name: 'assigned-resolver-member-called-keeps-quiet',
    body: "const result = await new Promise<{ current: string }>((resolve) => { void holder; const box = { settle: (_value: { current: string }) => {} }; box.settle = resolve; box.settle({ current: '' }); }); result.current = id;",
    changed: false,
    identity: false,
  },
  {
    name: 'helper-container-member-called-keeps-quiet',
    body: "const result = await new Promise<{ current: string }>((resolve) => { void holder; function pass(box: { settle: (value: { current: string }) => void }) { box.settle({ current: '' }); } pass({ settle: resolve }); }); result.current = id;",
    changed: false,
    identity: false,
  },
  {
    name: 'resolved-holder-readonly-keeps-import-quiet',
    body: 'const result = await Promise.resolve(holder); void result.current;',
    changed: false,
    identity: true,
  },
];

describe('awaited native Promise fulfillments retain imported holders', () => {
  const { apps, compile } = compilerApplications();
  const observations: unknown[] = [];

  afterAll(() => {
    const record = process.env['PROMISE_FULFILLMENT_ROUTE_OBSERVATIONS'];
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
          row.module ?? '',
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
      writes: board?.private?.includes('writes between calls') ?? false,
    }).toStrictEqual({ shared: !expectedPrivate, writes: expectedPrivate });
  });
});
