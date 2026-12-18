import path from 'node:path';

import { JsxEmit, ModuleKind, ModuleResolutionKind } from 'typescript/sync';
import { describe, expect, it } from 'vitest';

import { openTypeScript } from '../src/compiler/index.ts';
import type { RouteRegistration } from '../src/routing.ts';
import { application, node } from './fixtures/application.ts';
import { compilerApplications } from './support/compiler-applications.ts';

interface Case {
  readonly name: string;
  readonly body: string;
  readonly changed: boolean;
  readonly identity: boolean;
  readonly expectedPrivate?: boolean;
}

/** Native Promise callbacks retain their original lexical holder sources. */
const CASES: readonly Case[] = [
  {
    name: 'reported-lexical',
    body: 'const result=await Promise.resolve(0).then(value=>value).then(()=>holder);result.current=id;',
    changed: true,
    identity: true,
  },
  {
    name: 'three-stage',
    body: 'const result=await Promise.resolve(0).then(value=>value).then(value=>value).then(()=>holder);result.current=id;',
    changed: true,
    identity: true,
  },
  {
    name: 'constant-alias',
    body: 'const box=holder;const result=await Promise.resolve(0).then(value=>value).then(()=>box);result.current=id;',
    changed: true,
    identity: true,
  },
  {
    name: 'selected-return',
    body: 'const result=(await Promise.resolve(0).then(value=>value).then(()=>({box:holder}))).box;result.current=id;',
    changed: true,
    identity: true,
  },
  {
    name: 'saved-chain',
    body: 'const first=Promise.resolve(0).then(value=>value);const result=await first.then(()=>holder);result.current=id;',
    changed: true,
    identity: true,
  },
  {
    name: 'async-callback',
    body: 'const result=await Promise.resolve(0).then(value=>value).then(async()=>holder);result.current=id;',
    changed: true,
    identity: true,
  },
  {
    name: 'awaited-contained',
    body: 'const result=await (await Promise.resolve(0).then(value=>value).then(()=>({box:Promise.resolve(holder)}))).box;result.current=id;',
    changed: true,
    identity: true,
  },
  {
    name: 'fresh',
    body: 'const fresh=Object.assign(()=>{}, {current:"fresh",primitive:"fixed"});const result=await Promise.resolve(0).then(value=>value).then(()=>fresh);result.current=id;',
    changed: false,
    identity: false,
  },
  {
    name: 'readonly',
    body: 'const result=await Promise.resolve(0).then(value=>value).then(()=>holder);void result.current;',
    changed: false,
    identity: true,
  },
  {
    name: 'reachable-catch',
    body: 'const result=await Promise.reject(0).then(value=>value).catch(()=>holder);result.current=id;',
    changed: true,
    identity: true,
  },
  {
    name: 'unreachable-reject',
    body: 'const fresh=Object.assign(()=>{}, {current:"fresh",primitive:"fixed"});const result=await Promise.resolve(0).then(value=>value).then(()=>fresh,()=>holder);result.current=id;',
    changed: false,
    identity: false,
    expectedPrivate: true,
  },
];

describe('native Promise continuation lexical return origins', () => {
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
      'components/capture.reactive.tsx':
        "import {holder} from '@/viewer-holder';export default function Capture(){return <span>{holder.current}</span>}",
      'app/boards/layout.tsx': [
        "import type { ReactNode } from 'react';",
        "import {cookies} from 'next/headers';import {rememberViewer} from '@/viewer-store';import Capture from '@/components/capture.reactive';",
        "export default async function Layout({children}:{children:ReactNode}){await rememberViewer((await cookies()).get('viewer')?.value??'');return <section><Capture />{children}</section>}",
      ].join('\n'),
    });
    apps.push(app);
    const files = [
      ...modules.map(([name]) => name),
      'app/api/remember/route.ts',
      'app/boards/layout.tsx',
      'components/capture.reactive.tsx',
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
    expect(board?.shared).toBe(false);
    expect(compiled.manifest?.components['components/capture']?.shareable).toBe(!expectedPrivate);
  });
});
