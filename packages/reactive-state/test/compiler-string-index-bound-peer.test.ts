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
    name: 'bound-alias',
    write: '(Number.prototype as any).PEER_FIXTURE_VIEWER=viewer;',
    read: '(()=>{const find=String.prototype.indexOf.bind("abc");return (find("b") as any).PEER_FIXTURE_VIEWER})()',
    changed: true,
  },
  {
    name: 'bound-partial',
    write: '(Number.prototype as any).PEER_FIXTURE_VIEWER=viewer;',
    read: '(()=>{const find=String.prototype.indexOf.bind("abc","b");return (find() as any).PEER_FIXTURE_VIEWER})()',
    changed: true,
  },
  {
    name: 'bound-inline-last',
    write: '(Number.prototype as any).PEER_FIXTURE_VIEWER=viewer;',
    read: '(String.prototype.lastIndexOf.bind("ababa")("a") as any).PEER_FIXTURE_VIEWER',
    changed: true,
  },
  {
    name: 'bound-own-bind',
    write: '(Number.prototype as any).PEER_FIXTURE_VIEWER=viewer;',
    read: '(()=>{const method=String.prototype.indexOf;const old=Object.getOwnPropertyDescriptor(method,"bind");Object.defineProperty(method,"bind",{configurable:true,value:()=>()=>({PEER_FIXTURE_VIEWER:"fixed"})});const find=method.bind("abc");const value=(find("b") as any).PEER_FIXTURE_VIEWER;if(old)Object.defineProperty(method,"bind",old);else delete (method as any).bind;return value})()',
    changed: false,
  },
  {
    name: 'bound-after-native-replace',
    write: '(Number.prototype as any).PEER_FIXTURE_VIEWER=viewer;',
    read: '(()=>{const find=String.prototype.indexOf.bind("abc");const old=String.prototype.indexOf;String.prototype.indexOf=(()=>({PEER_FIXTURE_VIEWER:"fixed"})) as unknown as typeof String.prototype.indexOf;const value=(find("b") as any).PEER_FIXTURE_VIEWER;String.prototype.indexOf=old;return value})()',
    changed: true,
  },
  {
    name: 'bound-shadow',
    write: '(Number.prototype as any).PEER_FIXTURE_VIEWER=viewer;',
    read: '(()=>{const String={prototype:{indexOf:{bind:(_s:string)=>()=>({PEER_FIXTURE_VIEWER:"fixed"})}}};const find=String.prototype.indexOf.bind("abc");return find().PEER_FIXTURE_VIEWER})()',
    changed: false,
  },
] as const;

describe('bound native string index Number prototype reads', () => {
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
      row.name !== 'bound-own-bind' && !row.changed,
    );
  });
});
