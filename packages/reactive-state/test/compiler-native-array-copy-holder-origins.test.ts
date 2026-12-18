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

/** Native array copies retain original selected elements while preserving their original copy point. */
const CASES: readonly Case[] = [
  {
    name: 'peer-mapper-nested-retained',
    body: 'const result = [{box: {value: holder}}].map(value => value.box.value)[0]!; result.current = id;',
    changed: true,
    identity: true,
  },
  {
    name: 'peer-flat-mapper-member-retained',
    body: 'const result = [{box: holder}].flatMap(value => [value.box])[0]!; result.current = id;',
    changed: true,
    identity: true,
  },

  {
    name: 'review-mapper-map-retained',
    body: 'const result = [0].map(() => holder)[0]!; result.current = id;',
    changed: true,
    identity: true,
  },
  {
    name: 'review-mapper-flat-map-retained',
    body: 'const result = [0].flatMap(() => [holder])[0]!; result.current = id;',
    changed: true,
    identity: true,
  },
  {
    name: 'review-mapper-formal-retained',
    body: 'const result = [holder].map(value => value)[0]!; result.current = id;',
    changed: true,
    identity: true,
  },
  {
    name: 'review-mapper-formal-member-retained',
    body: 'const result = [{box: holder}].map(value => value.box)[0]!; result.current = id;',
    changed: true,
    identity: true,
  },
  {
    name: 'review-mapper-fresh-quiet',
    body: "const result = [0].map(() => ({current: ''}))[0]!; result.current = id;",
    changed: false,
    identity: false,
  },
  {
    name: 'review-mapper-readonly-quiet',
    body: 'const result = [0].map(() => holder)[0]!; void result.current;',
    changed: false,
    identity: true,
  },
  {
    name: 'plain-formal-uninvoked-nested-setter-body-quiet',
    body: "const pair = new Map([['one', holder]]).entries().next().value!; function consume(value: readonly [unknown, typeof holder]) { const unused = { set slot(_v: string) { value[1].current = id; } }; void unused; } consume(pair); const result = pair[1];",
    changed: false,
    identity: true,
  },
  {
    name: 'plain-formal-readonly-entry-tuple-quiet',
    body: "const pair = new Map([['one', holder]]).entries().next().value!; function consume(value: readonly [unknown, typeof holder]) { void value[1].current; } consume(pair); const result = pair[1];",
    changed: false,
    identity: true,
  },
  {
    name: 'plain-formal-selected-fresh-entry-value-quiet',
    body: "const pair = new Map([['one', { current: '' }]]).entries().next().value!; function consume(value: readonly [unknown, { current: string }]) { value[1].current = id; } consume(pair); const result = pair[1];",
    changed: false,
    identity: false,
  },
  {
    name: 'plain-formal-uninvoked-body-quiet',
    body: "const pair = new Map([['one', holder]]).entries().next().value!; function consume(value: readonly [unknown, typeof holder]) { value[1].current = id; } void consume; const result = pair[1];",
    changed: false,
    identity: true,
  },
  {
    name: 'plain-formal-lexical-shadow-does-not-select-actual-quiet',
    body: "const pair = new Map([['one', holder]]).entries().next().value!; function consume(value: readonly [unknown, typeof holder]) { { const value = [{ current: '' }, { current: '' }]; value[1]!.current = id; } void value; } consume(pair); const result = pair[1];",
    changed: false,
    identity: true,
  },
  {
    name: 'plain-formal-rebound-fresh-tuple-quiet',
    body: "const pair = new Map([['one', holder]]).entries().next().value!; function consume(value: [unknown, { current: string }]) { value = ['fresh', { current: '' }]; value[1].current = id; } consume(pair); const result = pair[1];",
    changed: false,
    identity: true,
  },
  {
    name: 'group-by-outer-await-leaves-element-promise-unawaited-quiet',
    body: "const grouped = await Object.groupBy([Promise.resolve(holder)], () => 'one'); const result = grouped.one![0]! as Promise<typeof holder> & { current?: string }; result.current = id;",
    changed: false,
    identity: false,
  },
  {
    name: 'group-by-selected-fresh-data-excludes-unselected-holder-quiet',
    body: "const result = Object.groupBy([{ current: '' }, holder], () => 'one').one![0]!; result.current = id;",
    changed: false,
    identity: false,
  },
  {
    // Known limit: one entry tuple of a Map sorted with a comparator that writes both of its slots.
    // The lineage read the tuple's slots through the iterator's result; that reading is not carried
    // (it refused quiet rows that hand a tuple on), and the route is shared. Code written around
    // the checks (arkorlab/reactive-state#231).
    name: 'whole-native-map-entry-tuple-sort-writes-retained-key',
    body: "const pair = new Map([[holder, { current: '' }]]).entries().next().value!; pair.sort((left, right) => { left.current = id; right.current = id; return 0; }); const result = pair[0];",
    changed: true,
    identity: true,
    expectedPrivate: false,
  },
  {
    name: 'reported-native-array-from-selected-holder',
    body: 'const result = Array.from([holder])[0]!; result.current = id;',
    changed: true,
    identity: true,
  },
  {
    name: 'reported-native-slice-selected-holder',
    body: 'const result = [holder].slice()[0]!; result.current = id;',
    changed: true,
    identity: true,
  },
  {
    name: 'native-bounded-slice-selected-holder',
    body: "const result = [{current:''}, holder].slice(1)[0]!; result.current = id;",
    changed: true,
    identity: true,
  },
  {
    name: 'constant-array-alias-slice-selected-holder',
    body: 'const source = [holder]; const result = source.slice()[0]!; result.current = id;',
    changed: true,
    identity: true,
  },
  {
    name: 'native-concat-selected-holder',
    body: 'const source: (typeof holder)[] = []; const result = source.concat(holder)[0]!; result.current = id;',
    changed: true,
    identity: true,
  },
  {
    name: 'native-to-reversed-selected-holder',
    body: "const result = [{current:''}, holder].toReversed()[0]!; result.current = id;",
    changed: true,
    identity: true,
  },
  {
    name: 'native-filter-copy-selected-holder',
    body: 'const result = [holder].filter(() => true)[0]!; result.current = id;',
    changed: true,
    identity: true,
  },
  {
    name: 'explicitly-awaited-copy-element-retains-fulfillment',
    body: 'const result = (await [Promise.resolve(holder)].slice()[0])!; result.current = id;',
    changed: true,
    identity: true,
  },
  {
    name: 'copy-retains-slot-at-original-copy-time',
    body: "const source = [holder]; const copied = source.slice(); source[0] = Object.assign(() => {}, {current:'', primitive:'fixed'}); const result = copied[0]!; result.current = id;",
    changed: true,
    identity: true,
  },
  {
    name: 'existing-native-at-private-pin',
    body: 'const result = [holder].at(0)!; result.current = id;',
    changed: true,
    identity: true,
    priorPrivate: true,
  },
  {
    name: 'copy-fresh-selected-value-quiet',
    body: "const result = [{current:''}].slice()[0]!; result.current = id;",
    changed: false,
    identity: false,
  },
  {
    name: 'readonly-selected-copy-holder-quiet',
    body: 'const result = [holder].slice()[0]!; void result.current;',
    changed: false,
    identity: true,
  },
  {
    name: 'selected-primitive-copy-box-remains-fresh',
    body: 'const result = Object([holder.primitive].slice()[0]) as {current?:string}; result.current = id;',
    changed: false,
    identity: false,
  },
  {
    name: 'array-from-unknown-index-awaited-holder-candidate',
    body: 'function choose() { return 0; } const result = await Array.from([Promise.resolve(holder)])[choose()]!; result.current = id;',
    changed: true,
    identity: true,
  },
  {
    name: 'prefix-iterator-fresh',
    body: 'function quiet() {} quiet(); const result = [{ current: "" }].values().next().value!; result.current = id;',
    changed: false,
    identity: false,
  },
];

describe('native array copy results retain imported element holders', () => {
  const { apps, compile } = compilerApplications();
  const observations: unknown[] = [];

  afterAll(() => {
    const record = process.env['ARRAY_COPY_ROUTE_OBSERVATIONS'];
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
