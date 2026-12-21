import { describe, expect, it } from 'vitest';

import type { RouteRegistration } from '../src/routing.ts';
import { application, node } from './fixtures/application.ts';
import { compilerApplications } from './support/compiler-applications.ts';

const CASES = [
  {
    name: 'formal-replaced',
    write:
      'function put(holder,value){holder={};holder.PEER_FIXTURE_VIEWER=value}put(Object,viewer);',
    read: 'Reflect.get(Object,"PEER_FIXTURE_VIEWER")',
    changed: false,
  },
  {
    name: 'readonly',
    write: 'function put(holder){void holder.PEER_FIXTURE_VIEWER}put(Object);',
    read: 'Reflect.get(Object,"PEER_FIXTURE_VIEWER")',
    changed: false,
  },
  {
    name: 'fresh',
    write: 'function put(holder,value){holder.PEER_FIXTURE_VIEWER=value}put({},viewer);',
    read: 'Reflect.get(Object,"PEER_FIXTURE_VIEWER")',
    changed: false,
  },
  {
    name: 'local-shadow',
    write:
      'const Object={};function put(holder,value){holder.PEER_FIXTURE_VIEWER=value}put(Object,viewer);',
    read: 'Reflect.get(Object,"PEER_FIXTURE_VIEWER")',
    changed: false,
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
    const native = node(
      [
        `function write(viewer){${row.write}}`,
        `function read(){return ${row.read}}`,
        "const previous=Object.getOwnPropertyDescriptor(Object,'PEER_FIXTURE_VIEWER');try{delete Object.PEER_FIXTURE_VIEWER;write('viewer-a');const before=read();write('viewer-b');const after=read();console.log(JSON.stringify({before,after}));}finally{if(previous===undefined)delete Object.PEER_FIXTURE_VIEWER;else Object.defineProperty(Object,'PEER_FIXTURE_VIEWER',previous);}",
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

  it('keeps a helper called only from a browser event quiet', async () => {
    const app = await application({
      'lib/reader.ts': 'export function read(){return Reflect.get(Object,"PEER_FIXTURE_VIEWER")}',
      'components/capture.reactive.tsx':
        "import {read} from '@/lib/reader';export default function Capture(){return <span>{read()}</span>}",
      'app/boards/layout.tsx':
        "import type {ReactNode} from 'react';import {cookies} from 'next/headers';import Capture from '@/components/capture.reactive';export default async function Layout({children}:{children:ReactNode}){const viewer=(await cookies()).get('viewer')?.value??'';function put(holder,value){holder.PEER_FIXTURE_VIEWER=value}return <section><button onClick={()=>put(Object,viewer)}>set</button><Capture />{children}</section>}",
      'app/api/fixture/shared-child-counts/route.ts':
        'export function GET():Response{return new Response(null,{status:404})}',
    });
    apps.push(app);
    const result = compile(app);

    expect(result.refusals).toStrictEqual([]);
    expect(result.manifest?.components['components/capture']?.shareable).toBe(true);
  });
});
