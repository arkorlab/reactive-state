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
    name: 'reported',
    module:
      'export class Holder {} export class Other {} Object.setPrototypeOf(Holder,{remember(viewer:string){(this as any).viewer=viewer}});',
    write: '(Holder as any).remember(viewer);',
    read: '(Holder as any).viewer as string | undefined',
    changed: true,
  },
  {
    name: 'reflect',
    module:
      'export class Holder {} export class Other {} Reflect.setPrototypeOf(Holder,{remember(viewer:string){(this as any).viewer=viewer}});',
    write: '(Holder as any).remember(viewer);',
    read: '(Holder as any).viewer as string | undefined',
    changed: true,
  },
  {
    name: 'prototype-alias',
    module:
      'export class Holder {} export class Other {} const methods={remember(viewer:string){(this as any).viewer=viewer}};Object.setPrototypeOf(Holder,methods);',
    write: '(Holder as any).remember(viewer);',
    read: '(Holder as any).viewer as string | undefined',
    changed: true,
  },
  {
    name: 'readonly',
    module:
      'export class Holder {} export class Other {} Object.setPrototypeOf(Holder,{remember(viewer:string){void viewer}});',
    write: '(Holder as any).remember(viewer);',
    read: '(Holder as any).viewer as string | undefined',
    changed: false,
  },
  {
    name: 'unrelated',
    module:
      'export class Holder {} export class Other {} Object.setPrototypeOf(Other,{remember(viewer:string){(this as any).viewer=viewer}});',
    write: '(Other as any).remember(viewer);',
    read: '(Holder as any).viewer as string | undefined',
    changed: false,
    expectedPrivate: true,
  },
  {
    name: 'fresh',
    module: 'export class Holder {} export class Other {} ',
    write:
      'class Local{};Object.setPrototypeOf(Local,{remember(viewer:string){(this as any).viewer=viewer}});(Local as any).remember(viewer);',
    read: '(Holder as any).viewer as string | undefined',
    changed: false,
  },
  {
    name: 'static-existing',
    module:
      'export class Holder {static remember(viewer:string){(this as any).viewer=viewer}} export class Other {}',
    write: 'Holder.remember(viewer);',
    read: '(Holder as any).viewer as string | undefined',
    changed: true,
  },
] as const;

describe('prototype-installed class method receiver writes', () => {
  const { apps, compile } = compilerApplications();

  it.each(CASES)('$name', async (row) => {
    const app = await application({
      'lib/holder.ts': row.module,
      'lib/writer.ts': `import {Holder,Other} from '@/lib/holder';export function write(viewer:string){${row.write}}`,
      'lib/reader.ts': `import {Holder} from '@/lib/holder';export function read(){return ${row.read}}`,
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
      'lib/holder.ts',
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
        stripTypeScriptTypes(row.module.replaceAll('export ', ''), { mode: 'strip' }),
        `function write(viewer){${stripTypeScriptTypes(row.write, { mode: 'strip' })}}`,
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
