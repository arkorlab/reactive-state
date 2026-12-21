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

/** Native sort retains an original value; fresh elements and contained Promise wrappers stay separate. */
const CASES: readonly Case[] = [
  {
    name: 'sort-direct',
    body: 'const result=[holder].sort()[0]!;result.current=id;',
    changed: true,
    identity: true,
  },
  {
    name: 'sort-alias',
    body: 'const input=[holder];const result=input.sort()[0]!;result.current=id;',
    changed: true,
    identity: true,
  },
  {
    name: 'sort-at',
    body: 'const result=[holder].sort().at(0)!;result.current=id;',
    changed: true,
    identity: true,
  },
  {
    name: 'sort-await',
    body: 'const result=await [Promise.resolve(holder)].sort()[0]!;result.current=id;',
    changed: true,
    identity: true,
  },
  {
    name: 'sort-dynamic',
    body: 'const index=id.length?0:1;const result=[holder].sort()[index]!;result.current=id;',
    changed: true,
    identity: true,
  },
  {
    name: 'sort-fresh',
    body: 'const result=[{current:""}].sort()[0]!;result.current=id;',
    changed: false,
    identity: false,
  },
  {
    name: 'sort-shell',
    body: 'const result=[holder].sort() as {current:string}[];result[0]={current:id};',
    changed: false,
    identity: false,
  },
  {
    name: 'sort-readonly',
    body: 'const result=[holder].sort()[0]!;void result.current;',
    changed: false,
    identity: true,
  },
  {
    name: 'sort-empty',
    body: 'const result=([] as {current:string}[]).sort()[0];void result;',
    changed: false,
    identity: false,
  },
  {
    name: 'sort-fake',
    body: 'const input={sort(){return [{current:""}]}};const result=input.sort()[0]!;result.current=id;',
    changed: false,
    identity: false,
  },
  {
    name: 'sort-comparator',
    body: 'const result=[{current:"fresh"},holder].sort((a,b)=>a===holder?-1:b===holder?1:0)[0]!;result.current=id;',
    changed: true,
    identity: true,
  },
  {
    name: 'sort-own',
    body: 'const input=[holder] as {current:string}[];input.sort=()=>[{current:"fresh"}];const result=input.sort()[0]!;result.current=id;',
    changed: false,
    identity: false,
    expectedPrivate: true,
    priorPrivate: true,
  },
  {
    name: 'sort-shadow',
    body: 'const Array={prototype:{sort:{call(_receiver:{current:string}[]){return [{current:"fresh"}]}}}};const result=Array.prototype.sort.call([holder])[0]!;result.current=id;',
    changed: false,
    identity: false,
  },
  {
    name: 'sort-metadata',
    body: 'const result=[holder].sort().length;void result;',
    changed: false,
    identity: false,
  },
];

describe('native array sort results retain imported holders', () => {
  const { apps, compile } = compilerApplications();
  const observations: unknown[] = [];

  afterAll(() => {
    const record = process.env['ARRAY_AT_ROUTE_OBSERVATIONS'];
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
