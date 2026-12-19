import { stripTypeScriptTypes } from 'node:module';
import path from 'node:path';

import { ScriptTarget } from 'typescript/ast';
import { JsxEmit, ModuleKind, ModuleResolutionKind } from 'typescript/sync';
import { describe, expect, it } from 'vitest';

import { openTypeScript } from '../src/compiler/index.ts';
import type { RouteRegistration } from '../src/routing.ts';
import { application, node } from './fixtures/application.ts';
import { compilerApplications } from './support/compiler-applications.ts';
import { writesBetweenCalls } from './support/write-reasons.ts';

interface Case {
  readonly name: string;
  readonly read: string;
  readonly changed: boolean;
  readonly write?: string;
  readonly expectedPrivate?: boolean;
  readonly startup?: boolean;
  readonly browser?: boolean;
}
const CASES: readonly Case[] = [
  {
    name: 'browser-only',
    browser: true,
    write: '(String.prototype as any).PEER_FIXTURE_VIEWER=viewer;',
    read: '(Symbol.iterator.description as any).PEER_FIXTURE_VIEWER',
    changed: true,
    expectedPrivate: false,
  },
  {
    name: 'writer-shadow',
    write:
      'const String={prototype:{PEER_FIXTURE_VIEWER:"fixed"}};String.prototype.PEER_FIXTURE_VIEWER=viewer;',
    read: '(Symbol.iterator.description as any).PEER_FIXTURE_VIEWER',
    changed: false,
  },
];

describe('native typed array buffer and symbol description prototype reads', () => {
  const { apps, compile } = compilerApplications();

  it.each(CASES)('$name', async (row) => {
    const app = await application({
      'lib/writer.ts':
        row.startup === true
          ? `${row.write ?? ''} export function write(_viewer:string){}`
          : `export function write(viewer:string){${row.write ?? ''}}`,
      'lib/reader.ts': `export function read(){return ${row.read}}`,
      'components/browser-prototype.tsx':
        "'use client'; export default function Browser({viewer}:{viewer:string}){return <button onClick={()=>{(String.prototype as any).PEER_FIXTURE_VIEWER=viewer;}}>change</button>}",
      'app/boards/layout.tsx':
        row.browser === true
          ? "import {read} from '@/lib/reader';import Browser from '@/components/browser-prototype';import type {ReactNode} from 'react';export default function Layout({children}:{children:ReactNode}){return <section data-viewer={read()}><Browser viewer='client'/>{children}</section>}"
          : "import {read} from '@/lib/reader';import type {ReactNode} from 'react';export default function Layout({children}:{children:ReactNode}){return <section data-viewer={read()}>{children}</section>}",
      'app/api/fixture/shared-child-counts/route.ts':
        row.browser === true
          ? 'export function GET():Response{return new Response(null,{status:204})}'
          : "import {write} from '@/lib/writer';export function GET():Response{write('private');return new Response(null,{status:204})}",
    });
    apps.push(app);
    const files = [
      'lib/writer.ts',
      'lib/reader.ts',
      'components/browser-prototype.tsx',
      'app/api/fixture/shared-child-counts/route.ts',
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
        "const owners=[Object.prototype,Array.prototype,String.prototype,Number.prototype,Boolean.prototype,BigInt.prototype,RegExp.prototype,Function.prototype,ArrayBuffer.prototype,Object,Array];const previous=owners.map(owner=>Object.getOwnPropertyDescriptor(owner,'PEER_FIXTURE_VIEWER'));try{for(const owner of owners)delete owner.PEER_FIXTURE_VIEWER;write('viewer-a');const before=read();write('viewer-b');const after=read();console.log(JSON.stringify({before,after}));}finally{owners.forEach((owner,i)=>{const old=previous[i];if(old===undefined)delete owner.PEER_FIXTURE_VIEWER;else Object.defineProperty(owner,'PEER_FIXTURE_VIEWER',old)})}",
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

    expect({
      shared: board?.shared,
      writes: writesBetweenCalls(board?.private),
    }).toStrictEqual({
      shared: !(row.expectedPrivate ?? row.changed),
      writes: row.expectedPrivate ?? row.changed,
    });
  });
});
