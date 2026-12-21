import { stripTypeScriptTypes } from 'node:module';

import { describe, expect, it } from 'vitest';

import type { RouteRegistration } from '../src/routing.ts';
import { application, node } from './fixtures/application.ts';
import { compilerApplications } from './support/compiler-applications.ts';

const CASES = [
  {
    name: 'url-alias',
    write: '(Object.getPrototypeOf(Object) as any).PEER_FIXTURE_VIEWER=viewer;',
    read: '(()=>{const C=URL;return (C as any).PEER_FIXTURE_VIEWER})()',
    changed: true,
  },
  {
    name: 'url-instance',
    write: '(Object.prototype as any).PEER_FIXTURE_VIEWER=viewer;',
    read: '(new URL("https://example.com") as any).PEER_FIXTURE_VIEWER',
    changed: true,
  },
  {
    name: 'date-instance',
    write: '(Object.prototype as any).PEER_FIXTURE_VIEWER=viewer;',
    read: '(new Date(0) as any).PEER_FIXTURE_VIEWER',
    changed: true,
  },
  {
    name: 'map-instance',
    write: '(Object.prototype as any).PEER_FIXTURE_VIEWER=viewer;',
    read: '(new Map() as any).PEER_FIXTURE_VIEWER',
    changed: true,
  },
  {
    name: 'urlsearch-instance',
    write: '(Object.prototype as any).PEER_FIXTURE_VIEWER=viewer;',
    read: '(new URLSearchParams() as any).PEER_FIXTURE_VIEWER',
    changed: true,
  },
  {
    name: 'object-instance',
    write: '(Object.prototype as any).PEER_FIXTURE_VIEWER=viewer;',
    read: '(new Object() as any).PEER_FIXTURE_VIEWER',
    changed: true,
  },
  {
    name: 'proxy-instance',
    write: '(Object.prototype as any).PEER_FIXTURE_VIEWER=viewer;',
    read: '(new Proxy({}, {}) as any).PEER_FIXTURE_VIEWER',
    changed: true,
  },
  {
    name: 'object-nullproto',
    expectedPrivate: true,
    write: '(Object.prototype as any).PEER_FIXTURE_VIEWER=viewer;',
    read: '(new Object({__proto__:null}) as any).PEER_FIXTURE_VIEWER',
    changed: false,
  },
  {
    name: 'function-to-url-instance',
    write: '(Object.getPrototypeOf(Object) as any).PEER_FIXTURE_VIEWER=viewer;',
    read: '(new URL("https://example.com") as any).PEER_FIXTURE_VIEWER',
    changed: false,
  },
  {
    name: 'own-object-to-url',
    write: '(Object as any).PEER_FIXTURE_VIEWER=viewer;',
    read: '(new URL("https://example.com") as any).PEER_FIXTURE_VIEWER',
    changed: false,
  },
  {
    name: 'shadow-url',
    write: '(Object.getPrototypeOf(Object) as any).PEER_FIXTURE_VIEWER=viewer;',
    read: '(()=>{const URL={__proto__:null};return (URL as any).PEER_FIXTURE_VIEWER})()',
    changed: false,
  },
  {
    name: 'readonly',
    write: 'void Object.prototype;',
    read: '(new URL("https://example.com") as any).PEER_FIXTURE_VIEWER',
    changed: false,
  },
  {
    name: 'null-instance',
    write: '(Object.prototype as any).PEER_FIXTURE_VIEWER=viewer;',
    read: '({__proto__:null} as any).PEER_FIXTURE_VIEWER',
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
        `function useEffect(){};function write(viewer){${stripTypeScriptTypes(row.write, { mode: 'strip' })}}`,
        `function read(){return ${stripTypeScriptTypes(row.read, { mode: 'strip' })}}`,
        "const owners=[Object.prototype,Function.prototype,Object,URL,URLSearchParams,TextEncoder,AbortController,Date,Map];const previous=owners.map(owner=>Object.getOwnPropertyDescriptor(owner,'PEER_FIXTURE_VIEWER'));try{for(const owner of owners)delete owner.PEER_FIXTURE_VIEWER;write('viewer-a');const before=read();write('viewer-b');const after=read();console.log(JSON.stringify({before,after}));}finally{owners.forEach((owner,i)=>{const old=previous[i];if(old===undefined)delete owner.PEER_FIXTURE_VIEWER;else Object.defineProperty(owner,'PEER_FIXTURE_VIEWER',old)})}",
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

    const privateResult = 'expectedPrivate' in row ? row.expectedPrivate : row.changed;

    expect(result.manifest?.components['components/capture']?.shareable).toBe(!privateResult);
  });
});
