import { stripTypeScriptTypes } from 'node:module';
import path from 'node:path';

import { ScriptTarget } from 'typescript/ast';
import { JsxEmit, ModuleKind, ModuleResolutionKind } from 'typescript/sync';
import { describe, expect, it } from 'vitest';

import { openTypeScript } from '../src/compiler/index.ts';
import type { RouteRegistration } from '../src/routing.ts';
import { application, node } from './fixtures/application.ts';
import { compilerApplications } from './support/compiler-applications.ts';

const CASES = [
  {
    name: 'simple',
    write: '(Number.prototype as any).PEER_FIXTURE_VIEWER=viewer;',
    read: '((await simple()) as any).PEER_FIXTURE_VIEWER',
    changed: true,
  },
  {
    name: 'formal-value',
    write: '(Number.prototype as any).PEER_FIXTURE_VIEWER=viewer;',
    read: '((await echo(1)) as any).PEER_FIXTURE_VIEWER',
    changed: true,
  },
  {
    name: 'formal-field',
    write: '(Number.prototype as any).PEER_FIXTURE_VIEWER=viewer;',
    read: '((await pick({p:1})) as any).PEER_FIXTURE_VIEWER',
    changed: true,
  },
  {
    name: 'cycle',
    write: '(Number.prototype as any).PEER_FIXTURE_VIEWER=viewer;',
    read: '((await first(0)) as any).PEER_FIXTURE_VIEWER',
    changed: true,
  },
  {
    name: 'contained-awaited',
    write: '(Number.prototype as any).PEER_FIXTURE_VIEWER=viewer;',
    read: '((await (await wrapper()).p) as any).PEER_FIXTURE_VIEWER',
    changed: true,
  },
] as const;

describe('awaited native holder reads preserve fulfillment boundaries', () => {
  const { apps, compile } = compilerApplications();

  it.each(CASES)('$name', async (row) => {
    const app = await application({
      'lib/a.ts':
        "import {second} from '@/lib/b';export async function first(n:number):Promise<number>{return n?second(n-1):1}export async function simple():Promise<number>{return 1}export async function wrapper():Promise<{p:Promise<number>}>{return {p:Promise.resolve(1)}}export async function echo(value:number):Promise<number>{return value}export async function pick(value:{p:number}):Promise<number>{return value.p}",
      'lib/b.ts':
        "import {first} from '@/lib/a';export async function second(n:number):Promise<number>{return n?first(n-1):1}",
      'lib/writer.ts': `export function write(viewer:string){${row.write}}`,
      'lib/reader.ts': `import {first,simple,wrapper,echo,pick} from '@/lib/a';export async function read(){return ${row.read}}`,
      'components/capture.reactive.tsx':
        "import {read} from '@/lib/reader';export default function Capture(){const value=read();return <span>{value}</span>}",
      'app/boards/layout.tsx': [
        "import {write} from '@/lib/writer';import type {ReactNode} from 'react';import {cookies} from 'next/headers';import Capture from '@/components/capture.reactive';",
        "export default async function Layout({children}:{children:ReactNode}){const viewer=(await cookies()).get('viewer')?.value??'';write(viewer);return <section><Capture />{children}</section>}",
      ].join('\n'),
      'app/api/fixture/shared-child-counts/route.ts':
        'export function GET():Response{return new Response(null,{status:404})}',
    });
    apps.push(app);
    const files = [
      'lib/writer.ts',
      'lib/reader.ts',
      'lib/a.ts',
      'lib/b.ts',
      'components/capture.reactive.tsx',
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
      target: ScriptTarget.ESNext,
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
        `function useEffect(){};function write(viewer){${stripTypeScriptTypes(row.write, { mode: 'strip' })}}`,
        `async function first(n){return n?second(n-1):1};async function second(n){return n?first(n-1):1};async function simple(){return 1};async function wrapper(){return {p:Promise.resolve(1)}};async function echo(value){return value};async function pick(value){return value.p};async function read(){return ${stripTypeScriptTypes(row.read, { mode: 'strip' })}}`,
        "const owners=[Object.prototype,Array.prototype,String.prototype,Number.prototype,Boolean.prototype,BigInt.prototype,RegExp.prototype,Function.prototype,Object,Array];const previous=owners.map(owner=>Object.getOwnPropertyDescriptor(owner,'PEER_FIXTURE_VIEWER'));try{for(const owner of owners)delete owner.PEER_FIXTURE_VIEWER;write('viewer-a');const before=await read();write('viewer-b');const after=await read();console.log(JSON.stringify({before,after}));}finally{owners.forEach((owner,i)=>{const old=previous[i];if(old===undefined)delete owner.PEER_FIXTURE_VIEWER;else Object.defineProperty(owner,'PEER_FIXTURE_VIEWER',old)})}",
      ].join('\n'),
      app.root,
    );

    expect({ error: native.error, status: native.status }).toStrictEqual({
      error: undefined,
      status: 0,
    });

    const observed = JSON.parse(native.stdout.trim()) as { before?: string; after?: string };

    expect(observed.before !== observed.after).toBe(row.changed);

    const result = compile(app);

    expect(result.refusals).toStrictEqual([]);

    const board = result.manifest?.routes.find(
      (route): route is RouteRegistration =>
        route.route === '/boards/[projectId]' && 'root' in route,
    );

    expect(board?.shared).toBe(false);

    expect(result.manifest?.components['components/capture']?.shareable).toBe(!row.changed);
  });
});
