import path from 'node:path';

import { JsxEmit, ModuleKind, ModuleResolutionKind } from 'typescript/sync';
import { describe, expect, it } from 'vitest';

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

/** Iteration bindings retain written element origins while consuming only an explicit element await. */
const CASES: readonly Case[] = [
  {
    name: 'peer-rest-array-shell',
    body: 'let local!:{current:string}[];for([...local] of [[holder]]) local[0]={current:id};const result=holder;',
    changed: false,
    identity: true,
  },
  {
    // Known precision gap: main's reading of assignments does not follow order: the name keeps the
    // loop's element after the later overwrite.
    name: 'peer-overwritten-local',
    body: 'let local!:{current:string};for(local of [holder]){} local={current:""};local.current=id;const result=holder;',
    changed: false,
    identity: true,
    expectedPrivate: true,
  },
  {
    name: 'peer-decl-array-rest',
    body: 'for(const [...local] of [[holder]]) local[0].current=id;const result=holder;',
    changed: true,
    identity: true,
  },
  {
    name: 'peer-decl-object-rest',
    body: 'for(const {...local} of [{box:holder}]) local.box.current=id;const result=holder;',
    changed: true,
    identity: true,
  },
  {
    name: 'peer-decl-rest-shell',
    body: 'for(const [...local] of [[holder]] as {current:string}[][]) local[0]={current:id};const result=holder;',
    changed: false,
    identity: true,
  },
  {
    name: 'peer-rest-object-exclusion',
    body: 'let skip!:typeof holder;let local!:{safe:{current:string}};for({box:skip,...local} of [{box:holder,safe:{current:""}}]) local.safe.current=id;const result=holder;',
    changed: false,
    identity: true,
  },
  {
    name: 'peer-rest-nested-declaration',
    body: 'for(const {wrap:{...local}} of [{wrap:{box:holder}}]) local.box.current=id;const result=holder;',
    changed: true,
    identity: true,
  },
  {
    name: 'peer-rest-await-contained',
    body: 'let local!:(Promise<typeof holder>&{current?:string})[];for await([...local] of [[Promise.resolve(holder)]]) local[0].current=id;const result=holder;',
    changed: false,
    identity: true,
  },
  {
    name: 'peer-rest-readonly',
    body: 'let local!:(typeof holder)[];for([...local] of [[holder]]) void local[0].current;const result=holder;',
    changed: false,
    identity: true,
  },
  {
    name: 'peer-rest-decl-member-await',
    body: 'for(const [...local] of [[Promise.resolve(holder)]]) {const selected=await local[0];selected.current=id}const result=holder;',
    changed: true,
    identity: true,
  },
  {
    name: 'peer-rest-unknown-shell',
    body: 'let local!:{box:{current:string},other:{current:string}};for({...local} of [{box:holder,other:{current:""}}]) {const key=id.length?"box":"other";local[key]={current:id}}const result=holder;',
    changed: false,
    identity: true,
  },
  {
    name: 'peer-rest-default-fixed-sibling',
    body: 'for(const {nested:{...local}={box:{current:""},other:holder}} of [{nested:undefined as {box:{current:string},other:typeof holder}|undefined}]) local.box.current=id;const result=holder;',
    changed: false,
    identity: true,
  },
];

describe('iteration rest selections retain imported holders', () => {
  const { apps, compile } = compilerApplications();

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

    expect(compiled.refusals).toStrictEqual([]);
    expect({
      shared: board?.shared,
      writes: writesBetweenCalls(board?.private),
    }).toStrictEqual({ shared: !expectedPrivate, writes: expectedPrivate });
  });
});
