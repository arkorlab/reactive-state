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
    name: 'set',
    write: '(Boolean.prototype as any).PEER_FIXTURE_VIEWER=viewer;',
    read: '(new Set().has(1) as any).PEER_FIXTURE_VIEWER',
    changed: true,
  },
  {
    name: 'map',
    write: '(Boolean.prototype as any).PEER_FIXTURE_VIEWER=viewer;',
    read: '(new Map().has(1) as any).PEER_FIXTURE_VIEWER',
    changed: true,
  },
  {
    name: 'set-true',
    write: '(Boolean.prototype as any).PEER_FIXTURE_VIEWER=viewer;',
    read: '(new Set([1]).has(1) as any).PEER_FIXTURE_VIEWER',
    changed: true,
  },
  {
    name: 'map-true',
    write: '(Boolean.prototype as any).PEER_FIXTURE_VIEWER=viewer;',
    read: '(new Map([[1,2]]).has(1) as any).PEER_FIXTURE_VIEWER',
    changed: true,
  },
  {
    name: 'alias',
    write: '(Boolean.prototype as any).PEER_FIXTURE_VIEWER=viewer;',
    read: '(()=>{const s=new Set();return (s.has(1) as any).PEER_FIXTURE_VIEWER})()',
    changed: true,
  },
  {
    name: 'borrowed',
    write: '(Boolean.prototype as any).PEER_FIXTURE_VIEWER=viewer;',
    read: '(Set.prototype.has.call(new Set(),1) as any).PEER_FIXTURE_VIEWER',
    changed: true,
  },
  {
    name: 'reflect',
    write: '(Boolean.prototype as any).PEER_FIXTURE_VIEWER=viewer;',
    read: '(Reflect.apply(Map.prototype.has,new Map(),[1]) as any).PEER_FIXTURE_VIEWER',
    changed: true,
  },
  {
    name: 'shadow',
    write: '(Boolean.prototype as any).PEER_FIXTURE_VIEWER=viewer;',
    read: '(()=>{class Set{has(_key:number){return {PEER_FIXTURE_VIEWER:"fixed"}}}return new Set().has(1).PEER_FIXTURE_VIEWER})()',
    changed: false,
  },
  {
    name: 'readonly',
    write: 'void Boolean.prototype;',
    read: '(new Set().has(1) as any).PEER_FIXTURE_VIEWER',
    changed: false,
  },
  {
    name: 'prototype-replacement',
    write: '(Boolean.prototype as any).PEER_FIXTURE_VIEWER=viewer;',
    read: '(()=>{const old=Set.prototype.has;Set.prototype.has=(()=>({PEER_FIXTURE_VIEWER:"fixed"})) as unknown as typeof Set.prototype.has;const result=(new Set().has(1) as any).PEER_FIXTURE_VIEWER;Set.prototype.has=old;return result})()',
    changed: false,
    expectedPrivate: true,
  },
] as const;

describe('native Map and Set has Boolean prototype reads', () => {
  const { apps, compile } = compilerApplications();

  it.each(CASES)('$name', async (row) => {
    const app = await application({
      'lib/writer.ts': `export function write(viewer:string){${row.write}}`,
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
        `function useEffect(){};function write(viewer){${stripTypeScriptTypes(row.write, { mode: 'strip' })}}`,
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
      !('expectedPrivate' in row ? row.expectedPrivate : row.changed),
    );
  });
});
