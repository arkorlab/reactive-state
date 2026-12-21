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
  readonly expectedPrivate?: boolean;
  readonly shared?: boolean;
}

/** Native mapper containers retain selected receiver holders. */
const CASES: readonly Case[] = [
  {
    name: 'reported',
    body: 'const result=[0].map(function(this:{box:typeof holder}){return {value:this.box}},{box:holder})[0]!.value;result.current=id;',
    changed: true,
    identity: true,
  },
  {
    name: 'array',
    body: 'const result=[0].map(function(this:{box:typeof holder}){return [this.box]},{box:holder})[0]![0]!;result.current=id;',
    changed: true,
    identity: true,
  },
  {
    name: 'nested-object',
    body: 'const result=[0].map(function(this:{box:typeof holder}){return {outer:{value:this.box}}},{box:holder})[0]!.outer.value;result.current=id;',
    changed: true,
    identity: true,
  },
  {
    name: 'value-alias',
    body: 'const result=[0].map(function(this:{box:typeof holder}){const value=this.box;return {value}},{box:holder})[0]!.value;result.current=id;',
    changed: true,
    identity: true,
  },
  {
    name: 'container-alias',
    body: 'const result=[0].map(function(this:{box:typeof holder}){const entry={value:this.box};return entry},{box:holder})[0]!.value;result.current=id;',
    changed: true,
    identity: true,
  },
  {
    name: 'receiver-alias',
    body: 'const result=[0].map(function(this:{box:typeof holder}){const self=this;return {value:self.box}},{box:holder})[0]!.value;result.current=id;',
    changed: true,
    identity: true,
  },
  {
    name: 'flat-map-array',
    body: 'const result=[0].flatMap(function(this:{box:typeof holder}){return [{value:this.box}]},{box:holder})[0]!.value;result.current=id;',
    changed: true,
    identity: true,
  },
  {
    // Known precision gap: an own `map` assigned to the array is no definite source function to the
    // readers of origins, which keep the native views; main's file-wide rule then refuses.
    name: 'own-map',
    body: 'const fresh=Object.assign(()=>{}, {current:"fresh",primitive:"fixed"});const a=[0];a.map=(()=>[{value:fresh}]) as unknown as typeof a.map;const result=a.map(function(this:{box:typeof holder}){return {value:this.box}},{box:holder})[0]!.value;result.current=id;',
    changed: false,
    identity: false,
    expectedPrivate: true,
  },
  {
    name: 'awaited-selected-value',
    body: 'const result=await [0].map(function(this:{box:Promise<typeof holder>}){return {value:this.box}},{box:Promise.resolve(holder)})[0]!.value;result.current=id;',
    changed: true,
    identity: true,
  },
  {
    name: 'at-awaited-selected-value',
    body: 'const result=await [0].map(function(this:{box:Promise<typeof holder>}){return {value:this.box}},{box:Promise.resolve(holder)}).at(0)!.value;result.current=id;',
    changed: true,
    identity: true,
  },
  {
    name: 'overwrite-after-map',
    body: 'const fresh=Object.assign(()=>{}, {current:"fresh",primitive:"fixed"});const item=[0].map(function(this:{box:typeof holder}){return {value:this.box}},{box:holder})[0]!;item.value=fresh;const result=item.value;result.current=id;',
    changed: false,
    identity: false,
    expectedPrivate: true,
  },
];

describe('native mapper data containers retain selected receiver origins', () => {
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
      lib: ['lib.es2025.d.ts', 'lib.dom.d.ts'],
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
    }).toStrictEqual({ shared: row.shared ?? !expectedPrivate, writes: expectedPrivate });
  });
});
