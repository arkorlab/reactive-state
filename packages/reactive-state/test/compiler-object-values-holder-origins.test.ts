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

/** Native value enumerations retain original selected holders separately from the result-array shell. */
const CASES: readonly Case[] = [
  {
    name: 'imported-values-fresh-quiet',
    body: "const result = values({ box: { current: '' } })[0]!; result.current = id;",
    changed: false,
    identity: false,
  },
  {
    name: 'imported-values-fake-quiet',
    body: 'const result = fakeValues({ box: holder })[0]!; result.current = id;',
    changed: false,
    identity: false,
  },
  {
    name: 'reported-object-values-selected-holder',
    body: 'const result = Object.values({ box: holder })[0]!; result.current = id;',
    changed: true,
    identity: true,
  },
  {
    name: 'saved-values-array-retains-element-holder',
    body: 'const values = Object.values({ box: holder }); const result = values[0]!; result.current = id;',
    changed: true,
    identity: true,
  },
  {
    name: 'saved-enumeration-source-retains-holder',
    body: 'const source = { box: holder }; const result = Object.values(source)[0]!; result.current = id;',
    changed: true,
    identity: true,
  },
  {
    name: 'numeric-own-key-order-retains-first-holder',
    body: "const result = Object.values({ 10: { current: '' }, 2: holder })[0]!; result.current = id;",
    changed: true,
    identity: true,
  },
  {
    name: 'nested-values-selected-member-retains-holder',
    body: 'const result = Object.values({ box: { inner: holder } })[0]!.inner; result.current = id;',
    changed: true,
    identity: true,
  },
  {
    name: 'awaited-values-promise-element-retains-holder',
    body: 'const result = await Object.values({ box: Promise.resolve(holder) })[0]!; result.current = id;',
    changed: true,
    identity: true,
  },
  {
    name: 'unknown-output-index-retains-possible-holder',
    body: 'function choose() { return 0; } const result = Object.values({ box: holder })[choose()]!; result.current = id;',
    changed: true,
    identity: true,
  },
  {
    name: 'existing-direct-array-element-private-pin',
    body: 'const result = [holder][0]!; result.current = id;',
    changed: true,
    identity: true,
    priorPrivate: true,
  },
  {
    // The four `conservative` rows here replace a slot of the fresh array (or tuple) the native
    // call answers, which writes no holder. They were pinned private as a policy; main's
    // fresh-shell guard reads such a result as a shell, and they follow main's
    // `projection-values-shell`.
    name: 'fresh-values-shell-slot-conservative-policy',
    body: 'const result = Object.values({ box: holder }) as { current: string }[]; result[0] = { current: id };',
    changed: false,
    identity: false,
  },
  {
    name: 'readonly-enumerated-holder-stays-quiet',
    body: 'const result = Object.values({ box: holder })[0]!; void result.current;',
    changed: false,
    identity: true,
  },
  {
    name: 'lexical-object-values-shadow-stays-fresh',
    body: "const Object = { values(_source: unknown) { return [{ current: '' }]; } }; const result = Object.values({ box: holder })[0]!; result.current = id;",
    changed: false,
    identity: false,
  },
  {
    name: 'uninvoked-values-binding-stays-quiet',
    body: "const values = Object.values.bind(undefined, { box: holder }); void values; const result = { current: '' }; result.current = id;",
    changed: false,
    identity: false,
  },
  {
    name: 'enumeration-excludes-inherited-holder',
    body: "const result = Object.values({ __proto__: { box: holder }, other: { current: '' } })[0] as { current: string }; result.current = id;",
    changed: false,
    identity: false,
  },
  {
    name: 'awaited-unknown-values-index-retains-holder',
    body: 'function choose() { return 0; } const result = await Object.values({ box: Promise.resolve(holder) })[choose()]!; result.current = id;',
    changed: true,
    identity: true,
  },
  {
    name: 'unknown-binding-values-await-retains-holder',
    body: 'function choose(): number { return 0; } const { [choose()]: pending } = Object.values({ box: Promise.resolve(holder) }); const result = await pending; result.current = id;',
    changed: true,
    identity: true,
  },
  {
    name: 'reported-object-entries-selected-value-holder',
    body: 'const result = Object.entries({ box: holder })[0]![1]; result.current = id;',
    changed: true,
    identity: true,
  },
  {
    name: 'awaited-entry-tuple-value-retains-original-holder',
    body: 'const result = await Object.entries({ box: Promise.resolve(holder) })[0]![1]; result.current = id;',
    changed: true,
    identity: true,
  },
  {
    name: 'unknown-entry-array-index-awaited-value-retains-holder',
    body: 'function choose(): number { return 0; } const result = await Object.entries({ box: Promise.resolve(holder) })[choose()]![1]; result.current = id;',
    changed: true,
    identity: true,
  },
  {
    name: 'unknown-entry-tuple-binding-awaited-value-retains-holder',
    body: 'function choose(): 1 { return 1; } const pair = Object.entries({ box: Promise.resolve(holder) })[0]!; const { [choose()]: pending } = pair; const result = await pending; result.current = id;',
    changed: true,
    identity: true,
  },
  {
    name: 'entry-key-slot-zero-box-is-independent',
    body: 'const result = Object(Object.entries({ box: holder })[0]![0]) as { current: string }; result.current = id;',
    changed: false,
    identity: false,
  },
  {
    name: 'fresh-selected-entry-value-stays-quiet',
    body: "const result = Object.entries({ box: { current: '' } })[0]![1]; result.current = id;",
    changed: false,
    identity: false,
  },
  {
    name: 'source-owned-object-entries-shadow-stays-fresh',
    body: "const Object = { entries(_source: unknown) { return [['box', { current: '' }]] as [string, { current: string }][]; } }; const result = Object.entries({ box: holder })[0]![1]; result.current = id;",
    changed: false,
    identity: false,
  },
  {
    name: 'readonly-selected-entry-holder-stays-quiet',
    body: 'const result = Object.entries({ box: holder })[0]![1]; void result.current;',
    changed: false,
    identity: true,
  },
  {
    name: 'existing-values-whole-shell-conservative-private-pin',
    body: 'const result = Object.values({ box: holder }) as { current: string }[]; result[0] = { current: id };',
    changed: false,
    identity: false,
    priorPrivate: true,
  },
  {
    name: 'entries-whole-array-shell-conservative-policy',
    body: "const result = Object.entries({ box: holder }) as [string, { current: string }][]; result[0] = ['box', { current: id }];",
    changed: false,
    identity: false,
  },
  {
    name: 'imported-values-nested-fresh-quiet',
    body: "const result = values(values({ box: { current: '' } }))[0]!; result.current = id;",
    changed: false,
    identity: false,
  },
];

describe('native values arrays retain original selected holders', () => {
  const { apps, compile } = compilerApplications();
  const observations: unknown[] = [];

  afterAll(() => {
    const record = process.env['OBJECT_VALUES_HOLDER_ROUTE_OBSERVATIONS'];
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
        'native-source.ts',
        "export const values=Object.values; export const entries=Object.entries; export function fakeValues(_source: unknown){return [{current:''}]};",
      ],
      [
        'viewer-store.ts',
        [
          "import { holder } from '@/viewer-holder';",
          "import { values, entries, fakeValues } from '@/native-source';",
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
