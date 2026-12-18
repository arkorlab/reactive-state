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
  readonly private?: boolean;
}

/** Native mapper receiver selections retain their original holder sources. */
const CASES: readonly Case[] = [
  {
    name: 'reported-object',
    body: 'const result=[0].map(function(this:{box:typeof holder}){return {value:this.box}},{box:holder})[0]!.value;result.current=id;',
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
    name: 'array-element',
    body: 'const result=[0].map(function(this:{box:typeof holder}){return [this.box]},{box:holder})[0]![0]!;result.current=id;',
    changed: true,
    identity: true,
  },
  {
    name: 'const-member',
    body: 'const result=[0].map(function(this:{box:typeof holder}){const value=this.box;return {value}},{box:holder})[0]!.value;result.current=id;',
    changed: true,
    identity: true,
  },
  {
    name: 'const-container',
    body: 'const result=[0].map(function(this:{box:typeof holder}){const item={value:this.box};return item},{box:holder})[0]!.value;result.current=id;',
    changed: true,
    identity: true,
  },
  {
    name: 'fresh',
    body: 'const fresh=Object.assign(()=>{}, {current:"fresh",primitive:"fixed"});const result=[0].map(function(this:{box:typeof holder}){return {value:this.box}},{box:fresh})[0]!.value;result.current=id;',
    changed: false,
    identity: false,
  },
  {
    name: 'awaited-selected',
    body: 'const result=await [0].map(function(this:{box:Promise<typeof holder>}){return {value:this.box}},{box:Promise.resolve(holder)})[0]!.value;result.current=id;',
    changed: true,
    identity: true,
  },
  {
    name: 'at-awaited',
    body: 'const result=await [0].map(function(this:{box:Promise<typeof holder>}){return {value:this.box}},{box:Promise.resolve(holder)}).at(0)!.value;result.current=id;',
    changed: true,
    identity: true,
  },
  {
    name: 'overwrite-after-map',
    body: 'const fresh=Object.assign(()=>{}, {current:"fresh",primitive:"fixed"});const item=[0].map(function(this:{box:typeof holder}){return {value:this.box}},{box:holder})[0]!;item.value=fresh;const result=item.value;result.current=id;',
    changed: false,
    private: true,
    identity: false,
  },
];

describe('mapper returned containers retain thisArg origins', () => {
  const { apps, compile } = compilerApplications();

  it.each(CASES)('$name', async (row) => {
    const expectedPrivate = row.private ?? row.changed;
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
        "await rememberViewer('viewer-a');",
        'const before = holder.current;',
        "const identity = await rememberViewer('viewer-b');",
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
      before: row.changed ? 'viewer-a' : '',
      after: row.changed ? 'viewer-b' : '',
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
