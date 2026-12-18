import { stripTypeScriptTypes } from 'node:module';
import path from 'node:path';

import { ScriptTarget } from 'typescript/ast';
import { JsxEmit, ModuleKind, ModuleResolutionKind } from 'typescript/sync';
import { describe, expect, it } from 'vitest';

import { openTypeScript } from '../src/compiler/index.ts';
import type { RouteRegistration } from '../src/routing.ts';
import { application, node } from './fixtures/application.ts';
import { compilerApplications } from './support/compiler-applications.ts';

interface Case {
  readonly name: string;
  readonly read: string;
  readonly changed: boolean;
  readonly write?: string;
  readonly expectedPrivate?: boolean;
}
const CASES: readonly Case[] = [
  {
    name: 'reported-indexof',
    read: '(new Uint8Array(1).indexOf(0) as any).PEER_FIXTURE_VIEWER',
    changed: true,
  },
  {
    name: 'not-found',
    read: '(new Uint16Array(1).indexOf(7) as any).PEER_FIXTURE_VIEWER',
    changed: true,
  },
  {
    name: 'last-indexof',
    read: '(new Int8Array(1).lastIndexOf(0) as any).PEER_FIXTURE_VIEWER',
    changed: true,
  },
  {
    name: 'find-index',
    read: '(new Uint8Array(1).findIndex(value=>value===0) as any).PEER_FIXTURE_VIEWER',
    changed: true,
  },
  {
    name: 'find-last-index',
    read: '(new Uint8Array(1).findLastIndex(value=>value===0) as any).PEER_FIXTURE_VIEWER',
    changed: true,
  },
  {
    name: 'bigint-indexof',
    read: '(new BigInt64Array(1).indexOf(0n) as any).PEER_FIXTURE_VIEWER',
    changed: true,
  },
  {
    name: 'biguint-find',
    read: '(new BigUint64Array(1).findIndex(value=>value===0n) as any).PEER_FIXTURE_VIEWER',
    changed: true,
  },
  {
    name: 'receiver-alias',
    read: '(()=>{const a=new Uint8Array(1);return (a.indexOf(0) as any).PEER_FIXTURE_VIEWER})()',
    changed: true,
  },
  {
    name: 'constructor-alias',
    read: '(()=>{const C=Uint8Array;return (new C(1).indexOf(0) as any).PEER_FIXTURE_VIEWER})()',
    changed: true,
  },
  {
    name: 'bracket',
    read: '(new Uint8Array(1)["indexOf"](0) as any).PEER_FIXTURE_VIEWER',
    changed: true,
  },
  {
    name: 'call',
    read: '(Uint8Array.prototype.indexOf.call(new Uint8Array(1),0) as any).PEER_FIXTURE_VIEWER',
    changed: true,
  },
  {
    name: 'apply',
    read: '(Uint8Array.prototype.indexOf.apply(new Uint8Array(1),[0]) as any).PEER_FIXTURE_VIEWER',
    changed: true,
  },
  {
    name: 'reflect',
    read: '(Reflect.apply(Uint8Array.prototype.indexOf,new Uint8Array(1),[0]) as any).PEER_FIXTURE_VIEWER',
    changed: true,
  },
  { name: 'fresh', read: '({PEER_FIXTURE_VIEWER:"fixed"}).PEER_FIXTURE_VIEWER', changed: false },
  {
    name: 'shadow',
    read: '(()=>{class Uint8Array{constructor(_n:number){} indexOf(_n:number){return {PEER_FIXTURE_VIEWER:"fixed"}}}return new Uint8Array(1).indexOf(0).PEER_FIXTURE_VIEWER})()',
    changed: false,
  },
  {
    name: 'native-replacement',
    read: '(()=>{Uint8Array.prototype.indexOf=(()=>({PEER_FIXTURE_VIEWER:"fixed"})) as unknown as typeof Uint8Array.prototype.indexOf;return (new Uint8Array(1).indexOf(0) as any).PEER_FIXTURE_VIEWER})()',
    changed: false,
    expectedPrivate: true,
  },
  {
    name: 'readonly',
    write: 'void Number.prototype;',
    read: '(new Uint8Array(1).indexOf(0) as any).PEER_FIXTURE_VIEWER',
    changed: false,
  },
];

describe('native typed array index Number prototype reads', () => {
  const { apps, compile } = compilerApplications();

  it.each(CASES)('$name', async (row) => {
    const app = await application({
      'lib/writer.ts': `export function write(viewer:string){${row.write ?? '(Number.prototype as any).PEER_FIXTURE_VIEWER=viewer;'}}`,
      'lib/reader.ts': `export function read(){return ${row.read}}`,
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
        `function useEffect(){};function write(viewer){${stripTypeScriptTypes(row.write ?? '(Number.prototype as any).PEER_FIXTURE_VIEWER=viewer;', { mode: 'strip' })}}`,
        `function read(){return ${stripTypeScriptTypes(row.read, { mode: 'strip' })}}`,
        "const owners=[Object.prototype,Array.prototype,String.prototype,Number.prototype,Boolean.prototype,BigInt.prototype,RegExp.prototype,Function.prototype,Object,Array];const previous=owners.map(owner=>Object.getOwnPropertyDescriptor(owner,'PEER_FIXTURE_VIEWER'));try{for(const owner of owners)delete owner.PEER_FIXTURE_VIEWER;write('viewer-a');const before=read();write('viewer-b');const after=read();console.log(JSON.stringify({before,after}));}finally{owners.forEach((owner,i)=>{const old=previous[i];if(old===undefined)delete owner.PEER_FIXTURE_VIEWER;else Object.defineProperty(owner,'PEER_FIXTURE_VIEWER',old)})}",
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

    expect(result.manifest?.components['components/capture']?.shareable).toBe(
      !(row.expectedPrivate ?? row.changed),
    );
  });
});
