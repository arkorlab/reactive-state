import { describe, expect, it } from 'vitest';

import type { RouteRegistration } from '../src/routing.ts';
import { application, node } from './fixtures/application.ts';
import { compilerApplications } from './support/compiler-applications.ts';

const CASES = [
  {
    name: 'reported',
    write: '[process.env].forEach(env=>{env.PEER_FIXTURE_VIEWER=viewer});',
    read: 'process.env.PEER_FIXTURE_VIEWER',
    changed: true,
  },
  {
    name: 'map',
    write: '[process.env].map(env=>{env.PEER_FIXTURE_VIEWER=viewer});',
    read: 'process.env.PEER_FIXTURE_VIEWER',
    changed: true,
  },
  {
    name: 'array-alias',
    write: 'const list=[process.env];list.forEach(env=>{env.PEER_FIXTURE_VIEWER=viewer});',
    read: 'process.env.PEER_FIXTURE_VIEWER',
    changed: true,
  },
  {
    name: 'empty',
    write: '[].forEach(env=>{env.PEER_FIXTURE_VIEWER=viewer});',
    read: 'process.env.PEER_FIXTURE_VIEWER',
    changed: false,
  },
  {
    name: 'fresh',
    write: '[{}].forEach(env=>{env.PEER_FIXTURE_VIEWER=viewer});',
    read: 'process.env.PEER_FIXTURE_VIEWER',
    changed: false,
  },
  {
    name: 'readonly',
    write: '[process.env].forEach(env=>{void env.PEER_FIXTURE_VIEWER});',
    read: 'process.env.PEER_FIXTURE_VIEWER',
    changed: false,
  },
  {
    name: 'shadow',
    write: 'const process={env:{}};[process.env].forEach(env=>{env.PEER_FIXTURE_VIEWER=viewer});',
    read: 'process.env.PEER_FIXTURE_VIEWER',
    changed: false,
  },
] as const;

describe('shared child environmental mutation', () => {
  const { apps, compile } = compilerApplications();

  it.each(CASES)('$name', async (row) => {
    const app = await application({
      'components/capture.reactive.tsx': `export default function Capture(){return <span>{${row.read}}</span>}`,
      'app/boards/layout.tsx': [
        "import type {ReactNode} from 'react';import {cookies} from 'next/headers';import Capture from '@/components/capture.reactive';",
        "export default async function Layout({children}:{children:ReactNode}){const viewer=(await cookies()).get('viewer')?.value??'';",
        row.write,
        'return <section><Capture />{children}</section>}',
      ].join('\n'),
      'app/api/fixture/shared-child-counts/route.ts':
        'export function GET():Response{return new Response(null,{status:404})}',
    });
    apps.push(app);
    const native = node(
      [
        `function set(viewer){${row.write}}`,
        `function read(){return ${row.read}}`,
        "const prior=process.env.PEER_FIXTURE_VIEWER;try{delete process.env.PEER_FIXTURE_VIEWER;set('viewer-a');const before=read();set('viewer-b');const after=read();console.log(JSON.stringify({before,after}));}finally{if(prior===undefined)delete process.env.PEER_FIXTURE_VIEWER;else process.env.PEER_FIXTURE_VIEWER=prior;}",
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
    const child = result.manifest?.components['components/capture'];

    expect(board?.shared).toBe(false);
    expect(child?.shareable).toBe(!row.changed);
  });
});
