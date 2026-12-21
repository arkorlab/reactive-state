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
    name: 'typed-buffer-reported',
    write: '(ArrayBuffer.prototype as any).PEER_FIXTURE_VIEWER=viewer;',
    read: '(new Uint8Array(1).buffer as any).PEER_FIXTURE_VIEWER',
    changed: true,
  },
  {
    name: 'typed-buffer-bigint',
    write: '(ArrayBuffer.prototype as any).PEER_FIXTURE_VIEWER=viewer;',
    read: '(new BigInt64Array(1).buffer as any).PEER_FIXTURE_VIEWER',
    changed: true,
  },
  {
    name: 'typed-buffer-alias',
    write: '(ArrayBuffer.prototype as any).PEER_FIXTURE_VIEWER=viewer;',
    read: '(()=>{const a=new Uint8Array(1);return (a.buffer as any).PEER_FIXTURE_VIEWER})()',
    changed: true,
  },
  {
    name: 'typed-buffer-reflect',
    write: '(ArrayBuffer.prototype as any).PEER_FIXTURE_VIEWER=viewer;',
    read: '(Reflect.get(new Uint8Array(1),"buffer") as any).PEER_FIXTURE_VIEWER',
    changed: true,
  },
  {
    name: 'typed-buffer-readonly',
    write: 'void ArrayBuffer.prototype;',
    read: '(new Uint8Array(1).buffer as any).PEER_FIXTURE_VIEWER',
    changed: false,
  },
  {
    name: 'symbol-reported',
    write: '(String.prototype as any).PEER_FIXTURE_VIEWER=viewer;',
    read: '(Symbol.iterator.description as any).PEER_FIXTURE_VIEWER',
    changed: true,
  },
  {
    name: 'symbol-match',
    write: '(String.prototype as any).PEER_FIXTURE_VIEWER=viewer;',
    read: '(Symbol.match.description as any).PEER_FIXTURE_VIEWER',
    changed: true,
  },
  {
    name: 'symbol-alias',
    write: '(String.prototype as any).PEER_FIXTURE_VIEWER=viewer;',
    read: '(()=>{const s=Symbol.iterator;return (s.description as any).PEER_FIXTURE_VIEWER})()',
    changed: true,
  },
  {
    name: 'symbol-reflect',
    write: '(String.prototype as any).PEER_FIXTURE_VIEWER=viewer;',
    read: '(Reflect.get(Object(Symbol.iterator),"description") as any).PEER_FIXTURE_VIEWER',
    changed: true,
  },
  {
    // Known precision gap: main's reading of writes to a native prototype refuses a read it cannot
    // tell apart from the written name's; the lineage's selected-holder reading, which proved this
    // row quiet, is not carried (main's mechanism answers every leak row of the suite).
    name: 'symbol-shadow',
    write: '(String.prototype as any).PEER_FIXTURE_VIEWER=viewer;',
    read: '(()=>{const Symbol={iterator:{description:{PEER_FIXTURE_VIEWER:"fixed"}}};return Symbol.iterator.description.PEER_FIXTURE_VIEWER})()',
    changed: false,
    expectedPrivate: true,
  },
  {
    // Known precision gap: main's reading of writes to a native prototype refuses a read it cannot
    // tell apart from the written name's; the lineage's selected-holder reading, which proved this
    // row quiet, is not carried (main's mechanism answers every leak row of the suite).
    name: 'symbol-fresh-object',
    write: '(String.prototype as any).PEER_FIXTURE_VIEWER=viewer;',
    read: '({description:{PEER_FIXTURE_VIEWER:"fixed"}}.description as any).PEER_FIXTURE_VIEWER',
    changed: false,
    expectedPrivate: true,
  },
  {
    name: 'symbol-readonly',
    write: 'void String.prototype;',
    read: '(Symbol.iterator.description as any).PEER_FIXTURE_VIEWER',
    changed: false,
  },
];

/**
 * Whether a route's private reason names a write between calls: one the compile reads (`writes`), or
 * one a global may take (`may write`), which is how a written prototype is said.
 */
function writesBetweenCalls(reason: string | undefined): boolean {
  return (
    reason !== undefined &&
    (reason.includes('writes between calls') || reason.includes('may write between calls'))
  );
}

describe('native typed array buffer and symbol description prototype reads', () => {
  const { apps, compile } = compilerApplications();

  it.each(CASES)('$name', async (row) => {
    const app = await application({
      'lib/writer.ts': `export function write(viewer:string){${row.write ?? '(Number.prototype as any).PEER_FIXTURE_VIEWER=viewer;'}}`,
      'lib/reader.ts': `export function read(){return ${row.read}}`,
      'app/boards/layout.tsx':
        "import {read} from '@/lib/reader';import type {ReactNode} from 'react';export default function Layout({children}:{children:ReactNode}){return <section data-viewer={read()}>{children}</section>}",
      'app/api/fixture/shared-child-counts/route.ts':
        "import {write} from '@/lib/writer';export function GET():Response{write('private');return new Response(null,{status:204})}",
    });
    apps.push(app);
    const files = [
      'lib/writer.ts',
      'lib/reader.ts',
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
