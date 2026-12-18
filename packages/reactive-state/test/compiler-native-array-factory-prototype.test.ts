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
    name: 'keys',
    write: '(Array.prototype as any).PEER_FIXTURE_VIEWER=viewer;',
    read: '(Object.keys({}) as any).PEER_FIXTURE_VIEWER',
    changed: true,
    expectedPrivate: true,
  },
  {
    name: 'values',
    write: '(Array.prototype as any).PEER_FIXTURE_VIEWER=viewer;',
    read: '(Object.values({a:1}) as any).PEER_FIXTURE_VIEWER',
    changed: true,
    expectedPrivate: true,
  },
  {
    name: 'entries',
    write: '(Array.prototype as any).PEER_FIXTURE_VIEWER=viewer;',
    read: '(Object.entries({a:1}) as any).PEER_FIXTURE_VIEWER',
    changed: true,
    expectedPrivate: true,
  },
  {
    name: 'names',
    write: '(Array.prototype as any).PEER_FIXTURE_VIEWER=viewer;',
    read: '(Object.getOwnPropertyNames({}) as any).PEER_FIXTURE_VIEWER',
    changed: true,
    expectedPrivate: true,
  },
  {
    name: 'symbols',
    write: '(Array.prototype as any).PEER_FIXTURE_VIEWER=viewer;',
    read: '(Object.getOwnPropertySymbols({}) as any).PEER_FIXTURE_VIEWER',
    changed: true,
    expectedPrivate: true,
  },
  {
    name: 'own-keys',
    write: '(Array.prototype as any).PEER_FIXTURE_VIEWER=viewer;',
    read: '(Reflect.ownKeys({}) as any).PEER_FIXTURE_VIEWER',
    changed: true,
    expectedPrivate: true,
  },
  {
    name: 'array-call',
    write: '(Array.prototype as any).PEER_FIXTURE_VIEWER=viewer;',
    read: '(Array(0) as any).PEER_FIXTURE_VIEWER',
    changed: true,
    expectedPrivate: true,
  },
  {
    name: 'array-of',
    write: '(Array.prototype as any).PEER_FIXTURE_VIEWER=viewer;',
    read: '(Array.of(1) as any).PEER_FIXTURE_VIEWER',
    changed: true,
    expectedPrivate: true,
  },
  {
    name: 'array-from',
    write: '(Array.prototype as any).PEER_FIXTURE_VIEWER=viewer;',
    read: '(Array.from([1]) as any).PEER_FIXTURE_VIEWER',
    changed: true,
    expectedPrivate: true,
  },
  {
    name: 'method-alias',
    write: '(Array.prototype as any).PEER_FIXTURE_VIEWER=viewer;',
    read: '(()=>{const keys=Object.keys;return (keys({}) as any).PEER_FIXTURE_VIEWER})()',
    changed: true,
    expectedPrivate: true,
  },
  {
    name: 'borrowed',
    write: '(Array.prototype as any).PEER_FIXTURE_VIEWER=viewer;',
    read: '(Object.keys.call(null,{}) as any).PEER_FIXTURE_VIEWER',
    changed: true,
    expectedPrivate: true,
  },
  {
    name: 'reflect-apply',
    write: '(Array.prototype as any).PEER_FIXTURE_VIEWER=viewer;',
    read: '(Reflect.apply(Object.keys,null,[{}]) as any).PEER_FIXTURE_VIEWER',
    changed: true,
    expectedPrivate: true,
  },
  {
    name: 'bound',
    write: '(Array.prototype as any).PEER_FIXTURE_VIEWER=viewer;',
    read: '((Object.keys.bind(null))({}) as any).PEER_FIXTURE_VIEWER',
    changed: true,
    expectedPrivate: true,
  },
  {
    name: 'shadow',
    write: '(Array.prototype as any).PEER_FIXTURE_VIEWER=viewer;',
    read: '(()=>{const Object={keys:(_:unknown)=>({PEER_FIXTURE_VIEWER:"fixed"})};return Object.keys({}).PEER_FIXTURE_VIEWER})()',
    changed: false,
    expectedPrivate: false,
  },
  {
    name: 'generic-from-constructor',
    write: '(Array.prototype as any).PEER_FIXTURE_VIEWER=viewer;',
    read: '(()=>{class Box{};return ((Array.from as any).call(Box,[]) as any).PEER_FIXTURE_VIEWER})()',
    changed: false,
    expectedPrivate: true,
  },
  {
    name: 'generic-of-constructor',
    write: '(Array.prototype as any).PEER_FIXTURE_VIEWER=viewer;',
    read: '(()=>{class Box{};return ((Array.of as any).call(Box) as any).PEER_FIXTURE_VIEWER})()',
    changed: false,
    expectedPrivate: true,
  },
  {
    name: 'readonly',
    write: 'void Array.prototype;',
    read: '(Object.keys({}) as any).PEER_FIXTURE_VIEWER',
    changed: false,
    expectedPrivate: false,
  },
] as const;

describe('native global holder writes and shared children', () => {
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

    expect(result.manifest?.components['components/capture']?.shareable).toBe(!row.expectedPrivate);
  });
});
